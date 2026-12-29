import { Inject, Injectable } from '@nestjs/common';
import {
  EMAIL_LIMITS,
  ErrorCode,
  richTextToPlain,
  type CommunicationSettings,
  type ComposeContext,
  type ComposeContextQuery,
  type ComposeEmail,
  type EmailThreadDto,
  type EmailThreadQuery,
  type EmailThreadRow,
  type MyMailSettings,
  type RichTextNode,
  type UpdateEmailLinks,
} from '@crm/contracts';
import { Prisma, type EmailThread } from '@crm/db';
import { newId, type Clock, type Page } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { ENV } from '../../core/config/config.module';
import type { Env } from '../../core/config/env';
import { keyset } from '../../core/db/keyset';
import { currentOrganizationId, onCommit, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { SENDER_IDENTITY, type SenderIdentity } from '../../core/mail/mail';
import type { AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { OBJECT_STORAGE, type ObjectStorage } from '../collaboration/storage';
import { PartyAccess } from '../customers/party-access';
import { LeadAccess } from '../leads/lead-access';
import { ProposalAccess } from '../proposals/proposal-access';
import { ProposalsService } from '../proposals/proposals.service';
import { OpportunityAccess } from '../sales/opportunity-access';
import { EmailAccess } from './email-access';
import { richTextToHtml } from './email-html';
import { EmailQueue } from './email-queue';
import { EmailReader } from './email-reader';
import { EmailRecords, emptyLinks, fromInput, mergeLinks, type LinkSet } from './email-records';
import { MailboxService } from './mailbox/mailbox.service';
import { newInboundToken } from './mail-tokens';

const DAY_MS = 86_400_000;
const invalid = (path: string, code: string) =>
  new AppError(ErrorCode.validationFailed, undefined, [{ path, code }]);
const conflict = (path: string, code: string) =>
  new AppError(ErrorCode.conflict, undefined, [{ path, code }]);

/** Comunicación (E10): hilos registrados, redactor, vínculos y configuración. */
@Injectable()
export class EmailsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: EmailAccess,
    private readonly reader: EmailReader,
    private readonly records: EmailRecords,
    private readonly queue: EmailQueue,
    private readonly parties: PartyAccess,
    private readonly leads: LeadAccess,
    private readonly opportunities: OpportunityAccess,
    private readonly proposalAccess: ProposalAccess,
    private readonly proposals: ProposalsService,
    private readonly audit: AuditService,
    private readonly mailbox: MailboxService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(SENDER_IDENTITY) private readonly sender: SenderIdentity,
    @Inject(ENV) private readonly env: Env,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  // ── Lectura ──────────────────────────────────────────────────
  list(query: EmailThreadQuery): Promise<Page<EmailThreadRow>> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const page = keyset(
        [{ field: 'lastMessageAt', dir: 'desc', date: true }],
        query.cursor,
        query.limit,
      );
      const filter: Prisma.EmailThreadWhereInput =
        query.filter === 'mine'
          ? { ownerId: ctx.memberId }
          : query.filter === 'sent'
            ? { hasOutbound: true }
            : query.filter === 'received'
              ? { hasInbound: true }
              : query.filter === 'unlinked'
                ? { linkCount: 0 }
                : {};
      const rows = await tx.emailThread.findMany({
        where: {
          AND: [
            this.access.where(ctx),
            filter,
            query.q ? { subject: { contains: query.q, mode: 'insensitive' } } : {},
            query.customerId ? { links: { some: { partyId: query.customerId } } } : {},
            query.leadId ? { links: { some: { leadId: query.leadId } } } : {},
            query.opportunityId ? { links: { some: { opportunityId: query.opportunityId } } } : {},
            page.where ?? {},
          ],
        },
        orderBy: page.orderBy as Prisma.EmailThreadOrderByWithRelationInput[],
        take: page.take,
      });
      const result = page.page(rows);
      return { ...result, items: await this.reader.rows(tx, ctx, result.items) };
    });
  }

  get(id: string): Promise<EmailThreadDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) =>
      this.reader.detail(tx, ctx, await this.access.load(tx, ctx, id)),
    );
  }

  /** Descarga de un adjunto: con acceso al hilo y ya analizado (D23). */
  async attachment(threadId: string, fileId: string): Promise<{ url: string }> {
    const ctx = this.access.current();
    const file = await this.tenantDb.run(async (tx) => {
      await this.access.load(tx, ctx, threadId);
      const link = await tx.emailAttachment.findFirst({
        where: { fileId, message: { threadId } },
      });
      const f = link ? await tx.file.findFirst({ where: { id: fileId, deletedAt: null } }) : null;
      if (!f) throw new AppError(ErrorCode.notFound);
      if (f.scanStatus !== 'clean') throw conflict('file', 'not_scanned');
      await this.audit.record(tx, {
        category: 'data',
        action: 'file.downloaded',
        entityType: 'file',
        entityId: f.id,
        context: { emailThreadId: threadId },
      });
      return f;
    });
    return { url: await this.storage.presignDownload(file.storageKey, file) };
  }

  // ── Redactor ─────────────────────────────────────────────────
  /** Lo que propone el redactor al abrirse desde una ficha o una propuesta. */
  context(query: ComposeContextQuery): Promise<ComposeContext> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      if (!this.access.has(ctx, 'communication.send')) throw new AppError(ErrorCode.forbidden);
      const links = emptyLinks();
      const people = new Set<string>();
      const leadIds = new Set<string>();
      let proposal: ComposeContext['proposal'] = null;

      if (query.proposalId) {
        const p = await this.proposalAccess.load(tx, ctx, query.proposalId, 'proposals.edit');
        const v = p.currentVersionId
          ? await tx.proposalVersion.findFirst({ where: { id: p.currentVersionId } })
          : null;
        proposal = {
          id: p.id,
          number: p.number,
          version: p.version,
          versionNumber: v?.versionNumber ?? 1,
        };
        links.partyIds.push(p.partyId);
        links.opportunityIds.push(p.opportunityId);
        if (p.contactPersonId) people.add(p.contactPersonId);
      }
      if (query.opportunityId) {
        const o = await this.opportunities.load(tx, ctx, query.opportunityId);
        links.opportunityIds.push(o.id);
        links.partyIds.push(o.partyId);
        if (o.primaryContactId) people.add(o.primaryContactId);
        const contacts = await tx.opportunityContact.findMany({
          where: { opportunityId: o.id },
          select: { personId: true },
        });
        for (const c of contacts) people.add(c.personId);
      }
      if (query.customerId) {
        const { party } = await this.parties.load(tx, ctx, query.customerId);
        links.partyIds.push(party.id);
        if (party.kind === 'person') people.add(party.id);
        else {
          const rel = await tx.partyRelationship.findMany({
            where: { companyId: party.id, status: 'current' },
            select: { personId: true },
            take: 30,
          });
          for (const r of rel) people.add(r.personId);
        }
      }
      if (query.leadId) {
        const lead = await this.leads.load(tx, ctx, query.leadId);
        links.leadIds.push(lead.id);
        leadIds.add(lead.id);
      }
      const all = mergeLinks(links);

      // Correos de las personas (si se ven), de las empresas vinculadas y del lead.
      const visiblePeople = (await this.parties.refs(tx, ctx, people)).values();
      const personIds = [...visiblePeople].filter((r) => !r.restricted).map((r) => r.id);
      const points = await tx.contactPoint.findMany({
        where: {
          type: 'email',
          OR: [
            { partyId: { in: [...personIds, ...all.partyIds] } },
            { leadId: { in: [...leadIds] } },
          ],
        },
        include: {
          party: { select: { displayName: true, kind: true } },
          lead: { select: { displayName: true } },
        },
        orderBy: [{ isPrimary: 'desc' }, { sort: 'asc' }],
        take: 60,
      });
      const seen = new Set<string>();
      const suggestions = points.flatMap((p) => {
        const address = p.normalizedValue;
        if (seen.has(address)) return [];
        seen.add(address);
        return [
          {
            address,
            name: p.party?.displayName ?? p.lead?.displayName ?? address,
            personId: p.party?.kind === 'person' ? p.partyId : null,
            primary: p.isPrimary,
          },
        ];
      });

      const files = await this.attachableFiles(tx, ctx, all);
      const refs = await this.refs(tx, ctx, all);
      const pref = await tx.userPreference.findFirst({ where: { memberId: ctx.memberId } });
      const settings = await tx.orgSettings.findFirstOrThrow({
        select: { emailTrackingEnabled: true },
      });
      return {
        suggestions: suggestions.slice(0, 30),
        files: files.map((f) => ({
          id: f.id,
          filename: f.filename,
          mimeType: f.mimeType,
          sizeBytes: f.sizeBytes,
          scanStatus: f.scanStatus,
        })),
        links: refs,
        proposal,
        signature: (pref?.emailSignature as RichTextNode | null) ?? null,
        trackingAvailable: settings.emailTrackingEnabled,
        ...(await this.from(tx, ctx.memberId).then(({ mailbox, ...sender }) => ({
          sender,
          senderVia: mailbox?.provider ?? ('crm' as const),
          mailboxReconnect: mailbox !== null && mailbox.status !== 'active',
        }))),
      };
    });
  }

  /** F: redactar y enviar (o programar). El envío lo hace el worker. */
  compose(input: ComposeEmail): Promise<EmailThreadDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(
      async (tx) => {
        const thread = await this.composeIn(tx, ctx, input);
        return this.reader.detail(tx, ctx, thread);
      },
      { timeoutMs: 20_000 },
    );
  }

  /**
   * Dentro de una transacción ajena. Quien envía es `ctx.memberId`: las automatizaciones (E11) pasan
   * el responsable del registro con un contexto de organización.
   */
  async composeIn(tx: Tx, ctx: AccessContext, input: ComposeEmail): Promise<EmailThread> {
    if (!this.access.has(ctx, 'communication.send')) throw new AppError(ErrorCode.forbidden);
    const now = this.clock.now();
    const settings = await tx.orgSettings.findFirstOrThrow({
      select: { emailTrackingEnabled: true },
    });
    if (input.tracking && !settings.emailTrackingEnabled) {
      throw invalid('tracking', 'not_enabled');
    }
    const scheduledAt = input.scheduledAt ? new Date(input.scheduledAt) : null;
    if (scheduledAt) {
      if (scheduledAt.getTime() < now.getTime() + 60_000) throw invalid('scheduledAt', 'past');
      if (scheduledAt.getTime() > now.getTime() + EMAIL_LIMITS.scheduleDays * DAY_MS) {
        throw invalid('scheduledAt', 'too_far');
      }
    }

    // Hilo: el de la respuesta o uno nuevo.
    let thread: EmailThread | null = input.threadId
      ? await this.access.load(tx, ctx, input.threadId, { lock: true })
      : null;
    const chosen = fromInput(input.links);
    await this.records.assertVisible(tx, ctx, chosen);

    let proposalLinks = emptyLinks();
    let proposalVersionId: string | null = null;
    if (input.proposal) {
      const p = await this.proposalAccess.load(tx, ctx, input.proposal.id, 'proposals.edit');
      const sent = await this.proposals.registerSent(
        tx,
        ctx,
        p.id,
        { version: input.proposal.version, followUpDays: null },
        { viaEmail: true },
      );
      proposalVersionId = sent.versionId;
      proposalLinks = {
        partyIds: [p.partyId],
        leadIds: [],
        opportunityIds: [p.opportunityId],
      };
    }

    const recipients = [...input.to, ...input.cc, ...input.bcc];
    const own = recipients.filter((a) => this.reader.isOwn(a));
    if (own.length) throw invalid('to', 'crm_address');
    const matched = await this.records.matchAddresses(tx, recipients);
    const existing = thread ? await this.records.linksOf(tx, thread.id) : emptyLinks();
    const links = await this.records.expand(
      tx,
      mergeLinks(existing, chosen, proposalLinks, matched),
    );

    const files = await this.checkAttachments(tx, ctx, input.attachmentFileIds, links);

    const organizationId = currentOrganizationId();
    if (!thread) {
      thread = await tx.emailThread.create({
        data: {
          id: newId(),
          organizationId,
          subject: input.subject,
          ownerId: ctx.memberId,
          teamId: await this.records.teamOf(tx, links),
          lastMessageAt: scheduledAt ?? now,
        },
      });
    }
    await this.replyToken(tx, thread.id);

    const previous = await tx.emailMessage.findMany({
      where: { threadId: thread.id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { messageIdHeader: true },
    });
    const id = newId();
    const sender = await this.from(tx, ctx.memberId);
    // E15: con el buzón conectado sale desde esa cuenta; si hay que reconectarlo, no se envía.
    if (sender.mailbox && sender.mailbox.status !== 'active') {
      throw new AppError(ErrorCode.mailboxReconnectRequired);
    }
    const at = scheduledAt ?? now;
    const message = await tx.emailMessage.create({
      data: {
        id,
        organizationId,
        threadId: thread.id,
        direction: 'outbound',
        messageIdHeader: `${id}@${this.env.MAIL_INBOUND_DOMAIN}`,
        inReplyTo: previous.at(-1)?.messageIdHeader ?? null,
        fromAddress: sender.address,
        fromName: sender.name,
        to: input.to.map((address) => ({ address })),
        cc: input.cc.map((address) => ({ address })),
        bcc: input.bcc.map((address) => ({ address })),
        subject: input.subject,
        bodyDoc: input.body as unknown as Prisma.InputJsonValue,
        bodyHtml: richTextToHtml(input.body as RichTextNode),
        bodyText: richTextToPlain(input.body as RichTextNode).trim(),
        status: scheduledAt ? 'scheduled' : 'queued',
        scheduledAt,
        sentBy: ctx.memberId,
        templateId: input.templateId ?? null,
        proposalId: input.proposal?.id ?? null,
        proposalVersionId,
        trackingEnabled: input.tracking,
        followUpAt: input.followUpDays
          ? new Date(at.getTime() + input.followUpDays * DAY_MS)
          : null,
        source: 'crm',
        mailboxConnectionId: sender.mailbox?.id ?? null,
      },
    });
    if (files.length) {
      await tx.emailAttachment.createMany({
        data: files.map((f) => ({
          id: newId(),
          organizationId,
          messageId: id,
          fileId: f.id,
        })),
      });
    }
    await tx.emailThread.update({
      where: { id: thread.id },
      data: {
        messageCount: { increment: 1 },
        hasOutbound: true,
        lastMessageAt: at > thread.lastMessageAt ? at : thread.lastMessageAt,
      },
    });
    await this.records.updateLinks(tx, thread, links);
    await this.audit.record(tx, {
      category: 'data',
      action: scheduledAt ? 'email.scheduled' : 'email.queued',
      entityType: 'email_thread',
      entityId: thread.id,
      context: {
        messageId: id,
        recipients: recipients.length,
        attachments: files.length + (proposalVersionId ? 1 : 0),
        tracking: input.tracking,
        ...(input.proposal ? { proposalId: input.proposal.id } : {}),
      },
    });
    const job = { organizationId, messageId: message.id };
    onCommit(() => {
      // Si la cola no responde, el rescate periódico lo retoma.
      this.queue
        .send(job, scheduledAt ? scheduledAt.getTime() - now.getTime() : 0)
        .catch(() => undefined);
    });
    return tx.emailThread.findUniqueOrThrow({ where: { id: thread.id } });
  }

  /** Cancela un envío programado propio: el mensaje se descarta. */
  cancel(threadId: string, messageId: string): Promise<EmailThreadDto | null> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const thread = await this.access.load(tx, ctx, threadId, { lock: true });
      const m = await tx.emailMessage.findFirst({ where: { id: messageId, threadId } });
      if (!m || m.sentBy !== ctx.memberId) throw new AppError(ErrorCode.notFound);
      if (m.status !== 'scheduled') throw conflict('status', m.status);
      await tx.emailMessage.delete({ where: { id: m.id } });
      await this.audit.record(tx, {
        category: 'data',
        action: 'email.cancelled',
        entityType: 'email_thread',
        entityId: threadId,
        context: { messageId },
      });
      const rest = await tx.emailMessage.findMany({
        where: { threadId },
        select: { direction: true, sentAt: true, receivedAt: true, createdAt: true },
      });
      if (rest.length === 0) {
        await tx.emailThread.delete({ where: { id: threadId } });
        return null;
      }
      const updated = await tx.emailThread.update({
        where: { id: threadId },
        data: {
          messageCount: rest.length,
          hasOutbound: rest.some((r) => r.direction === 'outbound'),
          lastMessageAt: new Date(
            Math.max(...rest.map((r) => (r.sentAt ?? r.receivedAt ?? r.createdAt).getTime())),
          ),
        },
      });
      return this.reader.detail(tx, ctx, { ...thread, ...updated });
    });
  }

  /** Vincular el hilo a otros registros, o quitar vínculos. */
  updateLinks(id: string, input: UpdateEmailLinks): Promise<EmailThreadDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      if (!this.access.has(ctx, 'communication.send')) throw new AppError(ErrorCode.forbidden);
      const thread = await this.access.load(tx, ctx, id, { lock: true });
      const add = fromInput(input.add);
      const remove = fromInput(input.remove);
      await this.records.assertVisible(tx, ctx, add);
      await this.records.updateLinks(tx, thread, add, remove);
      await this.audit.record(tx, {
        category: 'data',
        action: 'email.links_changed',
        entityType: 'email_thread',
        entityId: id,
        changes: { added: input.add, removed: input.remove } as Prisma.InputJsonObject,
      });
      return this.reader.detail(tx, ctx, await tx.emailThread.findUniqueOrThrow({ where: { id } }));
    });
  }

  // ── Configuración ────────────────────────────────────────────
  settings(): Promise<CommunicationSettings> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      if (!this.access.has(ctx, 'settings.communication.manage')) {
        throw new AppError(ErrorCode.forbidden);
      }
      const s = await tx.orgSettings.findFirstOrThrow();
      return {
        trackingEnabled: s.emailTrackingEnabled,
        senderAddress: this.env.MAIL_COMMERCIAL_FROM,
        version: s.version,
      };
    });
  }

  updateSettings(input: { trackingEnabled: boolean; version: number }) {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      if (!this.access.has(ctx, 'settings.communication.manage')) {
        throw new AppError(ErrorCode.forbidden);
      }
      const s = await tx.orgSettings.findFirstOrThrow();
      if (s.version !== input.version) throw new AppError(ErrorCode.versionConflict);
      const updated = await tx.orgSettings.update({
        where: { organizationId: s.organizationId },
        data: { emailTrackingEnabled: input.trackingEnabled, version: { increment: 1 } },
      });
      if (s.emailTrackingEnabled !== input.trackingEnabled) {
        await this.audit.record(tx, {
          category: 'administration',
          action: 'communication_settings.updated',
          entityType: 'settings',
          entityId: s.organizationId,
          changes: {
            trackingEnabled: { from: s.emailTrackingEnabled, to: input.trackingEnabled },
          },
        });
      }
      return {
        trackingEnabled: updated.emailTrackingEnabled,
        senderAddress: this.env.MAIL_COMMERCIAL_FROM,
        version: updated.version,
      };
    });
  }

  mySettings(): Promise<MyMailSettings> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      if (!this.access.has(ctx, 'communication.view')) throw new AppError(ErrorCode.forbidden);
      return this.myMail(tx, ctx.memberId);
    });
  }

  updateMySettings(input: { signature: RichTextNode | null }): Promise<MyMailSettings> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      if (!this.access.has(ctx, 'communication.view')) throw new AppError(ErrorCode.forbidden);
      const signature =
        input.signature && (input.signature.content?.length ?? 0) > 0
          ? (input.signature as unknown as Prisma.InputJsonValue)
          : null;
      await tx.userPreference.upsert({
        where: { memberId: ctx.memberId },
        create: {
          memberId: ctx.memberId,
          organizationId: currentOrganizationId(),
          ...(signature ? { emailSignature: signature } : {}),
        },
        update: {
          emailSignature: signature ?? Prisma.DbNull,
          version: { increment: 1 },
        },
      });
      return this.myMail(tx, ctx.memberId);
    });
  }

  private async myMail(tx: Tx, memberId: string): Promise<MyMailSettings> {
    const pref = await tx.userPreference.findFirst({ where: { memberId } });
    let bcc = await tx.inboundAddress.findFirst({ where: { memberId, purpose: 'bcc_dropbox' } });
    bcc ??= await tx.inboundAddress.create({
      data: {
        id: newId(),
        organizationId: currentOrganizationId(),
        token: newInboundToken(),
        purpose: 'bcc_dropbox',
        memberId,
      },
    });
    return {
      signature: (pref?.emailSignature as RichTextNode | null) ?? null,
      bccAddress: this.reader.tokens.bccAddress(bcc.token),
    };
  }

  // ── Apoyo ────────────────────────────────────────────────────
  /** Remitente del mensaje: el buzón conectado (E15) o el del CRM (D29). */
  async from(tx: Tx, memberId: string) {
    const member = await tx.member.findFirstOrThrow({
      where: { id: memberId },
      select: { displayName: true },
    });
    const mailbox = await this.mailbox.activeFor(tx, memberId);
    if (mailbox) {
      return { address: mailbox.address, name: member.displayName.slice(0, 200), mailbox };
    }
    const org = await tx.organizationRef.findFirst({ select: { name: true } });
    const a = this.sender.resolve({
      organizationName: org?.name ?? '',
      memberName: member.displayName,
    });
    return { address: a.address, name: a.name ?? null, mailbox: null };
  }

  /** Dirección de respuesta del hilo (D30); se crea con el primer envío. */
  async replyToken(tx: Tx, threadId: string): Promise<string> {
    const found = await tx.inboundAddress.findFirst({ where: { threadId } });
    if (found) return found.token;
    const token = newInboundToken();
    await tx.inboundAddress.create({
      data: {
        id: newId(),
        organizationId: currentOrganizationId(),
        token,
        purpose: 'reply_tracking',
        threadId,
      },
    });
    return token;
  }

  /** Documentos de los registros, analizados y visibles para quien escribe. */
  private attachableFiles(tx: Tx, ctx: AccessContext, links: LinkSet) {
    const or: Prisma.FileLinkWhereInput[] = [
      ...(links.partyIds.length ? [{ partyId: { in: links.partyIds } }] : []),
      ...(links.leadIds.length ? [{ leadId: { in: links.leadIds } }] : []),
      ...(links.opportunityIds.length ? [{ opportunityId: { in: links.opportunityIds } }] : []),
    ];
    if (or.length === 0) return Promise.resolve([]);
    return tx.file.findMany({
      where: {
        deletedAt: null,
        scanStatus: 'clean',
        // Los restringidos sólo si los subió quien escribe (docs/arquitectura.md §9.3).
        OR: [{ visibility: 'normal' }, { uploadedBy: ctx.memberId }],
        links: { some: { OR: or } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: 100,
    });
  }

  private async checkAttachments(tx: Tx, ctx: AccessContext, ids: string[], links: LinkSet) {
    if (ids.length === 0) return [];
    const files = await this.attachableFiles(tx, ctx, links);
    const chosen = files.filter((f) => ids.includes(f.id));
    if (chosen.length !== new Set(ids).size) throw invalid('attachmentFileIds', 'not_found');
    const total = chosen.reduce((n, f) => n + f.sizeBytes, 0);
    if (total > EMAIL_LIMITS.attachmentBytes) throw invalid('attachmentFileIds', 'too_large');
    return chosen;
  }

  private async refs(tx: Tx, ctx: AccessContext, links: LinkSet) {
    const customers = await this.parties.refs(tx, ctx, links.partyIds);
    const leads = await this.leads.refs(tx, ctx, links.leadIds);
    const opportunities = await this.opportunities.refs(tx, ctx, links.opportunityIds);
    return {
      customers: [...customers.values()],
      leads: [...leads.values()],
      opportunities: [...opportunities.values()],
    };
  }
}
