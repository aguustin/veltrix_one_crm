import { Inject, Injectable } from '@nestjs/common';
import {
  ErrorCode,
  WHATSAPP_FEATURE,
  WHATSAPP_MAX_NUMBERS,
  WHATSAPP_WINDOW_HOURS,
  type CreateWhatsAppNumber,
  type SendWhatsApp,
  type StartWhatsApp,
  type UpdateWhatsAppConsent,
  type UpdateWhatsAppLinks,
  type UpdateWhatsAppNumber,
  type WhatsAppConversationDto,
  type WhatsAppConversationQuery,
  type WhatsAppConversationRow,
  type WhatsAppNumberDto,
  type WhatsAppSender,
  type WhatsAppSettings,
  type WhatsAppTemplateDto,
} from '@crm/contracts';
import { Prisma, type WhatsAppConversation, type WhatsAppNumber } from '@crm/db';
import { newId, normalizePhone, type Clock, type Page } from '@crm/shared';
import { CLOCK } from '../../../core/clock/clock';
import { ENV } from '../../../core/config/config.module';
import type { Env } from '../../../core/config/env';
import { keyset } from '../../../core/db/keyset';
import { currentOrganizationId, onCommit, type Tx } from '../../../core/db/prisma.service';
import { TenantDb } from '../../../core/db/tenant-db';
import { AppError } from '../../../core/errors/app-error';
import { QueueService } from '../../../core/queue/queue.service';
import { jobId, QueueName } from '../../../core/queue/queues';
import { AccessService, type AccessContext } from '../../access/access.service';
import { AuditService } from '../../audit/audit.service';
import { OBJECT_STORAGE, type ObjectStorage } from '../../collaboration/storage';
import { PartyAccess } from '../../customers/party-access';
import { SecretBox } from '../../integrations/secret-box';
import { LeadAccess } from '../../leads/lead-access';
import { OpportunityAccess } from '../../sales/opportunity-access';
import { EmailRecords, emptyLinks, fromInput, type LinkSet } from '../email-records';
import { WhatsAppApiError, WhatsAppCloudApi } from './cloud-api';

export const SEND_JOB = 'whatsapp.send';
const WINDOW_MS = WHATSAPP_WINDOW_HOURS * 3600_000;
const MESSAGES_SHOWN = 200;

const invalid = (path: string, code: string) =>
  new AppError(ErrorCode.validationFailed, undefined, [{ path, code }]);

/** Variantes con y sin `+` de un teléfono E.164, como pueden estar cargadas en el CRM. */
export const phoneKeys = (e164: string) => [e164, e164.replace(/^\+/, '')];

/**
 * WhatsApp Business (E16, D35): números de la organización, conversaciones y envío. La recepción
 * (webhooks de Meta) está en `WhatsAppInbound`.
 */
@Injectable()
export class WhatsAppService {
  readonly api: WhatsAppCloudApi;
  readonly box: SecretBox;

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly records: EmailRecords,
    private readonly parties: PartyAccess,
    private readonly leads: LeadAccess,
    private readonly opportunities: OpportunityAccess,
    private readonly audit: AuditService,
    private readonly queues: QueueService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(ENV) private readonly env: Env,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {
    this.api = new WhatsAppCloudApi(env.WHATSAPP_GRAPH_URL);
    this.box = new SecretBox(env.INTEGRATIONS_ENCRYPTION_KEY);
  }

  // ── Plan ─────────────────────────────────────────────────────
  async enabled(tx: Tx): Promise<boolean> {
    const org = await tx.organizationRef.findFirstOrThrow({ select: { entitlements: true } });
    return ((org.entitlements as { features?: string[] } | null)?.features ?? []).includes(
      WHATSAPP_FEATURE,
    );
  }

  private async assertPlan(tx: Tx): Promise<void> {
    if (!(await this.enabled(tx)))
      throw new AppError(ErrorCode.featureNotAvailable, WHATSAPP_FEATURE);
  }

  // ── Números (settings.communication.manage) ───────────────────
  settings(): Promise<WhatsAppSettings> {
    return this.tenantDb.run(async (tx) => {
      this.assertAdmin();
      const rows = await tx.whatsAppNumber.findMany({
        orderBy: { createdAt: 'asc' },
        include: { _count: { select: { templates: true } } },
      });
      return {
        webhookUrl: `${this.env.API_PUBLIC_URL.replace(/\/$/, '')}/api/v1/integrations/whatsapp/webhook`,
        numbers: rows.map(numberDto),
      };
    });
  }

  async createNumber(input: CreateWhatsAppNumber): Promise<WhatsAppNumberDto> {
    const ctx = this.assertAdmin();
    await this.tenantDb.run((tx) => this.assertPlan(tx));
    const info = await this.verify(input.accessToken, input.phoneNumberId);
    const created = await this.tenantDb.run(async (tx) => {
      if ((await tx.whatsAppNumber.count()) >= WHATSAPP_MAX_NUMBERS) {
        throw new AppError(ErrorCode.conflict, 'too_many_numbers');
      }
      try {
        const row = await tx.whatsAppNumber.create({
          data: {
            id: newId(),
            organizationId: currentOrganizationId(),
            phoneNumberId: input.phoneNumberId,
            wabaId: input.wabaId,
            displayPhone: info.displayPhone,
            name: input.name,
            tokenCiphertext: this.box.seal(input.accessToken),
            createdBy: ctx.memberId,
          },
        });
        await this.audit.record(tx, {
          category: 'administration',
          action: 'whatsapp_number.created',
          entityType: 'whatsapp_number',
          entityId: row.id,
          changes: { displayPhone: { from: null, to: row.displayPhone } },
        });
        return row;
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw invalid('phoneNumberId', 'duplicate');
        }
        throw error;
      }
    });
    // Las plantillas se traen enseguida; si falla, se reintenta a mano.
    await this.syncTemplates(created.id).catch(() => undefined);
    return this.tenantDb.run(async (tx) =>
      numberDto(
        await tx.whatsAppNumber.findUniqueOrThrow({
          where: { id: created.id },
          include: { _count: { select: { templates: true } } },
        }),
      ),
    );
  }

  async updateNumber(id: string, input: UpdateWhatsAppNumber): Promise<WhatsAppNumberDto> {
    this.assertAdmin();
    const current = await this.tenantDb.run((tx) => this.number(tx, id));
    if (input.accessToken) await this.verify(input.accessToken, current.phoneNumberId);
    return this.tenantDb.run(async (tx) => {
      const before = await this.number(tx, id);
      if (before.version !== input.version) throw new AppError(ErrorCode.versionConflict);
      const row = await tx.whatsAppNumber.update({
        where: { id },
        data: {
          ...(input.name ? { name: input.name } : {}),
          ...(input.status ? { status: input.status } : {}),
          ...(input.accessToken ? { tokenCiphertext: this.box.seal(input.accessToken) } : {}),
          version: { increment: 1 },
        },
        include: { _count: { select: { templates: true } } },
      });
      await this.audit.record(tx, {
        category: 'administration',
        action: 'whatsapp_number.updated',
        entityType: 'whatsapp_number',
        entityId: id,
        changes: {
          ...(input.name && input.name !== before.name
            ? { name: { from: before.name, to: input.name } }
            : {}),
          ...(input.status && input.status !== before.status
            ? { status: { from: before.status, to: input.status } }
            : {}),
          ...(input.accessToken ? { accessToken: { from: '…', to: '…' } } : {}),
        },
      });
      return numberDto(row);
    });
  }

  /** Copia las plantillas de la cuenta de Meta del número. Las que ya no están se borran. */
  async syncTemplates(id: string): Promise<{ count: number }> {
    this.assertAdmin();
    const n = await this.tenantDb.run((tx) => this.number(tx, id));
    let list;
    try {
      list = await this.api.templates(this.box.open(n.tokenCiphertext), n.wabaId);
    } catch (error) {
      if (error instanceof WhatsAppApiError) throw new AppError(ErrorCode.whatsappNumberInvalid);
      throw error;
    }
    const now = this.clock.now();
    return this.tenantDb.run(async (tx) => {
      for (const t of list) {
        const data = {
          category: t.category,
          status: t.status,
          bodyText: t.bodyText,
          paramCount: t.paramCount,
          syncedAt: now,
        };
        await tx.whatsAppTemplate.upsert({
          where: { numberId_name_language: { numberId: id, name: t.name, language: t.language } },
          create: {
            id: newId(),
            organizationId: currentOrganizationId(),
            numberId: id,
            name: t.name,
            language: t.language,
            ...data,
          },
          update: data,
        });
      }
      await tx.whatsAppTemplate.deleteMany({ where: { numberId: id, syncedAt: { lt: now } } });
      await tx.whatsAppNumber.update({ where: { id }, data: { templatesSyncedAt: now } });
      return { count: list.length };
    });
  }

  private async verify(token: string, phoneNumberId: string) {
    try {
      const info = await this.api.number(token, phoneNumberId);
      return { displayPhone: info.display_phone_number ?? phoneNumberId };
    } catch (error) {
      if (error instanceof WhatsAppApiError) throw new AppError(ErrorCode.whatsappNumberInvalid);
      throw error;
    }
  }

  private async number(tx: Tx, id: string): Promise<WhatsAppNumber> {
    const n = await tx.whatsAppNumber.findFirst({ where: { id } });
    if (!n) throw new AppError(ErrorCode.notFound);
    return n;
  }

  private assertAdmin(): AccessContext {
    const ctx = this.access.current();
    if (!this.access.has(ctx, 'settings.communication.manage')) {
      throw new AppError(ErrorCode.forbidden);
    }
    return ctx;
  }

  // ── Conversaciones (communication.view) ──────────────────────
  private where(ctx: AccessContext): Prisma.WhatsAppConversationWhereInput {
    return this.access.predicate(
      ctx,
      'communication.view',
    ) as Prisma.WhatsAppConversationWhereInput;
  }

  private async load(tx: Tx, ctx: AccessContext, id: string): Promise<WhatsAppConversation> {
    const c = await tx.whatsAppConversation.findFirst({ where: { id } });
    if (!c || !this.access.allows(ctx, 'communication.view', c)) {
      throw new AppError(ErrorCode.notFound);
    }
    return c;
  }

  sender(): Promise<WhatsAppSender> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      if (!this.access.has(ctx, 'communication.send') || !(await this.enabled(tx))) {
        return { numbers: [] };
      }
      const numbers = await tx.whatsAppNumber.findMany({
        where: { status: 'active' },
        select: { id: true, name: true, displayPhone: true },
        orderBy: { createdAt: 'asc' },
      });
      return { numbers };
    });
  }

  templates(numberId: string): Promise<{ items: WhatsAppTemplateDto[] }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      if (!this.access.has(ctx, 'communication.send')) throw new AppError(ErrorCode.forbidden);
      const rows = await tx.whatsAppTemplate.findMany({
        where: { numberId, status: 'APPROVED' },
        orderBy: [{ name: 'asc' }, { language: 'asc' }],
      });
      const items = rows.map((t) => ({
        id: t.id,
        numberId: t.numberId,
        name: t.name,
        language: t.language,
        category: t.category,
        status: t.status,
        bodyText: t.bodyText,
        paramCount: t.paramCount,
      }));
      return { items };
    });
  }

  list(query: WhatsAppConversationQuery): Promise<Page<WhatsAppConversationRow>> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const page = keyset(
        [{ field: 'lastMessageAt', dir: 'desc', date: true }],
        query.cursor,
        query.limit,
      );
      const q = query.q?.trim();
      const rows = await tx.whatsAppConversation.findMany({
        where: {
          AND: [
            this.where(ctx),
            query.filter === 'mine' ? { ownerId: ctx.memberId } : {},
            query.filter === 'unlinked' ? { linkCount: 0 } : {},
            q
              ? {
                  OR: [
                    { contactName: { contains: q, mode: 'insensitive' } },
                    { contactPhone: { contains: q.replace(/[^\d+]/g, '') || q } },
                  ],
                }
              : {},
            query.customerId ? { links: { some: { partyId: query.customerId } } } : {},
            query.leadId ? { links: { some: { leadId: query.leadId } } } : {},
            query.opportunityId ? { links: { some: { opportunityId: query.opportunityId } } } : {},
            page.where ?? {},
          ],
        },
        orderBy: page.orderBy as Prisma.WhatsAppConversationOrderByWithRelationInput[],
        take: page.take,
        include: { number: { select: { id: true, name: true, displayPhone: true } } },
      });
      const result = page.page(rows);
      const owners = await this.memberNames(
        tx,
        result.items.flatMap((r) => (r.ownerId ? [r.ownerId] : [])),
      );
      return { ...result, items: result.items.map((r) => rowDto(r, owners)) };
    });
  }

  get(id: string): Promise<WhatsAppConversationDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const c = await this.load(tx, ctx, id);
      if (c.unreadCount > 0) {
        await tx.whatsAppConversation.update({ where: { id }, data: { unreadCount: 0 } });
      }
      return this.detail(tx, ctx, { ...c, unreadCount: 0 });
    });
  }

  /** Abre (o retoma) la conversación de un número de la organización con un teléfono. */
  start(input: StartWhatsApp): Promise<WhatsAppConversationDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      this.assertSend(ctx);
      await this.assertPlan(tx);
      const n = await this.number(tx, input.numberId);
      if (n.status !== 'active') throw invalid('numberId', 'inactive');
      const chosen: LinkSet = {
        partyIds: input.customerId ? [input.customerId] : [],
        leadIds: input.leadId ? [input.leadId] : [],
        opportunityIds: input.opportunityId ? [input.opportunityId] : [],
      };
      await this.records.assertVisible(tx, ctx, chosen);
      const existing = await tx.whatsAppConversation.findFirst({
        where: { numberId: n.id, contactPhone: input.phone },
      });
      if (existing) {
        if (!this.access.allows(ctx, 'communication.view', existing)) {
          // Ya existe y es de otra persona: no se revela su contenido ni se duplica.
          throw new AppError(ErrorCode.forbidden);
        }
        await this.link(tx, existing, chosen);
        return this.detail(
          tx,
          ctx,
          await tx.whatsAppConversation.findUniqueOrThrow({ where: { id: existing.id } }),
        );
      }
      const links = await this.records.expand(
        tx,
        merge(chosen, await this.matchPhone(tx, input.phone)),
      );
      const owner = (await this.ownerOf(tx, chosen)) ?? ctx.memberId;
      const c = await tx.whatsAppConversation.create({
        data: {
          id: newId(),
          organizationId: currentOrganizationId(),
          numberId: n.id,
          contactPhone: input.phone,
          ownerId: owner,
          teamId: await this.records.teamOf(tx, links),
          lastMessageAt: this.clock.now(),
        },
      });
      await this.link(tx, c, links);
      return this.detail(
        tx,
        ctx,
        await tx.whatsAppConversation.findUniqueOrThrow({ where: { id: c.id } }),
      );
    });
  }

  send(id: string, input: SendWhatsApp): Promise<WhatsAppConversationDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      this.assertSend(ctx);
      await this.assertPlan(tx);
      await tx.$queryRaw`SELECT id FROM whatsapp_conversation WHERE id = ${id}::uuid FOR UPDATE`;
      const c = await this.load(tx, ctx, id);
      const n = await this.number(tx, c.numberId);
      if (n.status !== 'active') throw invalid('numberId', 'inactive');
      const now = this.clock.now();
      const consent = await tx.whatsAppConsent.findFirst({ where: { phone: c.contactPhone } });
      const open = windowEnd(c, now) !== null;
      // Dado de baja: sólo se le puede contestar si volvió a escribir después de la baja.
      const optedOut =
        consent?.status === 'revoked' &&
        !(c.lastInboundAt && consent.revokedAt && c.lastInboundAt > consent.revokedAt);
      if (optedOut) throw new AppError(ErrorCode.whatsappOptedOut);

      let data: Prisma.WhatsAppMessageUncheckedCreateInput;
      const base = {
        id: newId(),
        organizationId: currentOrganizationId(),
        conversationId: c.id,
        direction: 'outbound',
        status: 'queued',
        sentBy: ctx.memberId,
      };
      if (input.type === 'text') {
        if (!open) throw new AppError(ErrorCode.whatsappWindowClosed);
        data = { ...base, type: 'text', body: input.text };
      } else {
        if (!open && consent?.status !== 'granted') {
          throw new AppError(ErrorCode.whatsappConsentRequired);
        }
        const t = await tx.whatsAppTemplate.findFirst({
          where: { id: input.templateId, numberId: n.id, status: 'APPROVED' },
        });
        if (!t) throw invalid('templateId', 'not_found');
        if (input.params.length !== t.paramCount) throw invalid('params', 'count');
        data = {
          ...base,
          type: 'template',
          body: t.bodyText.replace(
            /\{\{(\d+)\}\}/g,
            (m, i: string) => input.params[Number(i) - 1] ?? m,
          ),
          templateName: t.name,
          templateLanguage: t.language,
          templateParams: input.params,
        };
      }
      const m = await tx.whatsAppMessage.create({ data });
      const updated = await tx.whatsAppConversation.update({
        where: { id: c.id },
        data: {
          lastMessageAt: now,
          lastMessagePreview: m.body.slice(0, 200),
          // Quien escribe a una conversación sin responsable se hace cargo.
          ...(c.ownerId ? {} : { ownerId: ctx.memberId }),
        },
      });
      const organizationId = currentOrganizationId();
      onCommit(() => {
        void this.queues
          .get(QueueName.whatsapp)
          .add(
            SEND_JOB,
            { organizationId, messageId: m.id },
            {
              jobId: jobId('whatsapp', m.id),
              attempts: 3,
              backoff: { type: 'exponential', delay: 10_000 },
              removeOnComplete: true,
              removeOnFail: 100,
            },
          )
          .catch(() => undefined);
      });
      return this.detail(tx, ctx, updated);
    });
  }

  updateLinks(id: string, input: UpdateWhatsAppLinks): Promise<WhatsAppConversationDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      this.assertSend(ctx);
      const c = await this.load(tx, ctx, id);
      const chosen = fromInput(input.add);
      const removed = fromInput(input.remove);
      await this.records.assertVisible(tx, ctx, chosen);
      const add = await this.records.expand(tx, chosen);
      await this.link(tx, c, add);
      const drop = [
        ...removed.partyIds.map((partyId) => ({ partyId })),
        ...removed.leadIds.map((leadId) => ({ leadId })),
        ...removed.opportunityIds.map((opportunityId) => ({ opportunityId })),
      ];
      if (drop.length) {
        await tx.whatsAppConversationLink.deleteMany({ where: { conversationId: id, OR: drop } });
      }
      const count = await tx.whatsAppConversationLink.count({ where: { conversationId: id } });
      // Una conversación "Sin vincular" pasa a cargo del responsable del registro elegido.
      const owner = c.ownerId ?? (await this.ownerOf(tx, add)) ?? ctx.memberId;
      const updated = await tx.whatsAppConversation.update({
        where: { id },
        data: {
          linkCount: count,
          ownerId: owner,
          teamId: c.teamId ?? (await this.records.teamOf(tx, add)),
        },
      });
      await this.audit.record(tx, {
        category: 'data',
        action: 'whatsapp_conversation.links_updated',
        entityType: 'whatsapp_conversation',
        entityId: id,
        changes: { added: input.add, removed: input.remove } as Prisma.InputJsonObject,
      });
      return this.detail(tx, ctx, updated);
    });
  }

  /** Consentimiento del teléfono para recibir WhatsApp de la organización (auditado). */
  updateConsent(id: string, input: UpdateWhatsAppConsent): Promise<WhatsAppConversationDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      this.assertSend(ctx);
      const c = await this.load(tx, ctx, id);
      const before = await tx.whatsAppConsent.findFirst({ where: { phone: c.contactPhone } });
      if ((before?.version ?? null) !== input.version) {
        throw new AppError(ErrorCode.versionConflict);
      }
      const now = this.clock.now();
      const data =
        input.status === 'granted'
          ? {
              status: 'granted',
              source: input.source,
              note: input.note ?? null,
              grantedAt: now,
              grantedBy: ctx.memberId,
              revokedAt: null,
              revokedBy: null,
              revokeReason: null,
            }
          : { status: 'revoked', revokedAt: now, revokedBy: ctx.memberId, revokeReason: 'manual' };
      const row = before
        ? await tx.whatsAppConsent.update({
            where: { id: before.id },
            data: { ...data, version: { increment: 1 } },
          })
        : await tx.whatsAppConsent.create({
            data: {
              id: newId(),
              organizationId: currentOrganizationId(),
              phone: c.contactPhone,
              ...data,
            },
          });
      await this.audit.record(tx, {
        category: 'data',
        action:
          input.status === 'granted' ? 'whatsapp_consent.granted' : 'whatsapp_consent.revoked',
        entityType: 'whatsapp_consent',
        entityId: row.id,
        changes: {
          status: { from: before?.status ?? null, to: row.status },
          ...(input.status === 'granted'
            ? { source: { from: before?.source ?? null, to: input.source } }
            : {}),
        },
      });
      return this.detail(tx, ctx, c);
    });
  }

  /** Descarga de un archivo recibido: con acceso a la conversación y ya analizado (D23). */
  async file(conversationId: string, fileId: string): Promise<{ url: string }> {
    const ctx = this.access.current();
    const file = await this.tenantDb.run(async (tx) => {
      await this.load(tx, ctx, conversationId);
      const m = await tx.whatsAppMessage.findFirst({ where: { conversationId, fileId } });
      const f = m ? await tx.file.findFirst({ where: { id: fileId, deletedAt: null } }) : null;
      if (!f) throw new AppError(ErrorCode.notFound);
      if (f.scanStatus !== 'clean') {
        throw new AppError(ErrorCode.conflict, undefined, [{ path: 'file', code: 'not_scanned' }]);
      }
      await this.audit.record(tx, {
        category: 'data',
        action: 'file.downloaded',
        entityType: 'file',
        entityId: f.id,
        context: { whatsappConversationId: conversationId },
      });
      return f;
    });
    return { url: await this.storage.presignDownload(file.storageKey, file) };
  }

  // ── Apoyo ────────────────────────────────────────────────────
  private assertSend(ctx: AccessContext): void {
    if (!this.access.has(ctx, 'communication.send')) throw new AppError(ErrorCode.forbidden);
  }

  /** Clientes y leads con ese teléfono. Coincidencia exacta: un parecido no alcanza. */
  async matchPhone(tx: Tx, e164: string): Promise<LinkSet> {
    const keys = phoneKeys(normalizePhone(e164));
    const points = await tx.contactPoint.findMany({
      where: {
        type: { in: ['phone', 'mobile', 'whatsapp'] },
        normalizedValue: { in: keys },
        OR: [
          { party: { deletedAt: null, mergedIntoId: null } },
          { lead: { deletedAt: null, convertedAt: null } },
        ],
      },
      select: { partyId: true, leadId: true },
      take: 50,
    });
    return {
      partyIds: [...new Set(points.flatMap((p) => (p.partyId ? [p.partyId] : [])))],
      leadIds: [...new Set(points.flatMap((p) => (p.leadId ? [p.leadId] : [])))],
      opportunityIds: [],
    };
  }

  /** Responsable del primer registro: oportunidad, cliente o lead. */
  async ownerOf(tx: Tx, links: LinkSet): Promise<string | null> {
    const opp = links.opportunityIds[0];
    if (opp) {
      const o = await tx.opportunity.findFirst({ where: { id: opp }, select: { ownerId: true } });
      if (o?.ownerId) return o.ownerId;
    }
    const party = links.partyIds[0];
    if (party) {
      const p = await tx.party.findFirst({ where: { id: party }, select: { ownerId: true } });
      if (p?.ownerId) return p.ownerId;
    }
    const lead = links.leadIds[0];
    if (lead) {
      const l = await tx.lead.findFirst({ where: { id: lead }, select: { ownerId: true } });
      if (l?.ownerId) return l.ownerId;
    }
    return null;
  }

  async link(tx: Tx, c: WhatsAppConversation, links: LinkSet): Promise<void> {
    const data = [
      ...links.partyIds.map((partyId) => ({ partyId })),
      ...links.leadIds.map((leadId) => ({ leadId })),
      ...links.opportunityIds.map((opportunityId) => ({ opportunityId })),
    ].map((x) => ({ id: newId(), organizationId: c.organizationId, conversationId: c.id, ...x }));
    if (data.length === 0) return;
    await tx.whatsAppConversationLink.createMany({ data, skipDuplicates: true });
    const count = await tx.whatsAppConversationLink.count({ where: { conversationId: c.id } });
    await tx.whatsAppConversation.update({ where: { id: c.id }, data: { linkCount: count } });
  }

  private async memberNames(tx: Tx, ids: string[]) {
    if (ids.length === 0) return new Map<string, string>();
    const rows = await tx.member.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: { id: true, displayName: true },
    });
    return new Map(rows.map((m) => [m.id, m.displayName]));
  }

  private async detail(
    tx: Tx,
    ctx: AccessContext,
    c: WhatsAppConversation,
  ): Promise<WhatsAppConversationDto> {
    const number = await tx.whatsAppNumber.findUniqueOrThrow({
      where: { id: c.numberId },
      select: { id: true, name: true, displayPhone: true, status: true },
    });
    const links = await tx.whatsAppConversationLink.findMany({ where: { conversationId: c.id } });
    const set: LinkSet = {
      partyIds: links.flatMap((l) => (l.partyId ? [l.partyId] : [])),
      leadIds: links.flatMap((l) => (l.leadId ? [l.leadId] : [])),
      opportunityIds: links.flatMap((l) => (l.opportunityId ? [l.opportunityId] : [])),
    };
    const messages = (
      await tx.whatsAppMessage.findMany({
        where: { conversationId: c.id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: MESSAGES_SHOWN,
      })
    ).reverse();
    const fileIds = messages.flatMap((m) => (m.fileId ? [m.fileId] : []));
    const files = new Map(
      (fileIds.length
        ? await tx.file.findMany({
            where: { id: { in: fileIds }, deletedAt: null },
            select: { id: true, filename: true, mimeType: true, scanStatus: true },
          })
        : []
      ).map((f) => [f.id, f]),
    );
    const names = await this.memberNames(tx, [
      ...(c.ownerId ? [c.ownerId] : []),
      ...messages.flatMap((m) => (m.sentBy ? [m.sentBy] : [])),
    ]);
    const consent = await tx.whatsAppConsent.findFirst({ where: { phone: c.contactPhone } });
    const end = windowEnd(c, this.clock.now());
    return {
      ...rowDto({ ...c, number }, names),
      links: {
        customers: [...(await this.parties.refs(tx, ctx, set.partyIds)).values()],
        leads: [...(await this.leads.refs(tx, ctx, set.leadIds)).values()],
        opportunities: [...(await this.opportunities.refs(tx, ctx, set.opportunityIds)).values()],
      },
      windowEndsAt: end?.toISOString() ?? null,
      consent: {
        status: (consent?.status as 'granted' | 'revoked' | undefined) ?? 'none',
        source: consent?.source ?? null,
        at:
          (consent?.status === 'granted' ? consent.grantedAt : consent?.revokedAt)?.toISOString() ??
          null,
        version: consent?.version ?? null,
      },
      messages: messages.map((m) => {
        const f = m.fileId ? files.get(m.fileId) : undefined;
        return {
          id: m.id,
          direction: m.direction as 'outbound' | 'inbound',
          type: m.type,
          body: m.body,
          templateName: m.templateName,
          status: m.status as WhatsAppConversationDto['messages'][number]['status'],
          errorDetail: m.errorDetail,
          file: f ?? null,
          sentBy: m.sentBy ? { id: m.sentBy, name: names.get(m.sentBy) ?? '' } : null,
          at: (m.receivedAt ?? m.sentAt ?? m.createdAt).toISOString(),
        };
      }),
      canSend: this.access.has(ctx, 'communication.send') && number.status === 'active',
    };
  }
}

export const merge = (a: LinkSet, b: LinkSet): LinkSet => ({
  partyIds: [...new Set([...a.partyIds, ...b.partyIds])],
  leadIds: [...new Set([...a.leadIds, ...b.leadIds])],
  opportunityIds: [...new Set([...a.opportunityIds, ...b.opportunityIds])],
});
export { emptyLinks };

/** Fin de la ventana de 24 h para escribir sin plantilla, o null si está cerrada. */
export function windowEnd(c: Pick<WhatsAppConversation, 'lastInboundAt'>, now: Date): Date | null {
  if (!c.lastInboundAt) return null;
  const end = new Date(c.lastInboundAt.getTime() + WINDOW_MS);
  return end > now ? end : null;
}

function numberDto(n: WhatsAppNumber & { _count: { templates: number } }): WhatsAppNumberDto {
  return {
    id: n.id,
    name: n.name,
    displayPhone: n.displayPhone,
    phoneNumberId: n.phoneNumberId,
    wabaId: n.wabaId,
    status: n.status as 'active' | 'disabled',
    templatesSyncedAt: n.templatesSyncedAt?.toISOString() ?? null,
    templateCount: n._count.templates,
    version: n.version,
  };
}

function rowDto(
  c: WhatsAppConversation & { number: { id: string; name: string; displayPhone: string } },
  names: Map<string, string>,
): WhatsAppConversationRow {
  return {
    id: c.id,
    number: { id: c.number.id, name: c.number.name, displayPhone: c.number.displayPhone },
    contactPhone: c.contactPhone,
    contactName: c.contactName,
    owner: c.ownerId ? { id: c.ownerId, name: names.get(c.ownerId) ?? '' } : null,
    lastMessageAt: c.lastMessageAt.toISOString(),
    lastMessagePreview: c.lastMessagePreview,
    unreadCount: c.unreadCount,
    linked: c.linkCount > 0,
  };
}
