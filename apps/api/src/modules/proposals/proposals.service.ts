import { Inject, Injectable } from '@nestjs/common';
import {
  DomainEventType,
  ErrorCode,
  type AcceptProposal,
  type ApprovalDecision,
  type CreateProposal,
  type DeclineProposal,
  type HistoryEntry,
  type ProposalCounts,
  type ProposalDto,
  type ProposalPage,
  type ProposalQuery,
  type ProposalVersionDto,
  type Quote,
  type QuoteRequest,
  type RejectApproval,
  type RenewProposal,
  type SaveProposal,
  type SendProposal,
  type SubmitProposal,
  type WithdrawProposal,
} from '@crm/contracts';
import { Prisma, type Proposal, type ProposalLine, type ProposalVersion } from '@crm/db';
import { localDate, newId, zonedTime, type Clock } from '@crm/shared';
import {
  componentQuantity,
  currencyDecimals,
  proposalTotals,
  toBase,
  type LineInput,
} from '@crm/shared/commerce';
import { CLOCK } from '../../core/clock/clock';
import { keyset } from '../../core/db/keyset';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { Outbox } from '../../core/outbox/outbox';
import type { AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { dayOf, isoDay, Pricing } from '../catalog/pricing';
import { OBJECT_STORAGE, type ObjectStorage } from '../collaboration/storage';
import { TimelineRecorder } from '../collaboration/timeline-recorder';
import { LookupsService } from '../customization/lookups.service';
import { invalid } from '../customers/party-writer';
import { Notifier } from '../notifications/notifier';
import { SearchService } from '../search/search.service';
import { rateTable } from '../sales/money';
import { OpportunitiesService } from '../sales/opportunities.service';
import { OpportunityAccess } from '../sales/opportunity-access';
import { Approvals } from './approvals';
import { ProposalAccess } from './proposal-access';
import { renderProposal } from './proposal-render';
import { currentStep, EDITABLE_VERSION, OPEN_STATUSES, ProposalReader } from './proposal-reader';

export const PDF_JOB = 'proposals.pdf';
export interface PdfJob {
  organizationId: string;
  versionId: string;
  requestedAt: string;
}

const conflict = (path: string, code: string) =>
  new AppError(ErrorCode.conflict, undefined, [{ path, code }]);
const COUNT_KEY = 'proposal_number';
type Fields = Record<string, unknown>;
type VersionContent = ProposalVersion & {
  sections: { id: string; title: string; sort: number }[];
  lines: ProposalLine[];
};

/** Propuestas (M05, F04). */
@Injectable()
export class ProposalsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: ProposalAccess,
    private readonly reader: ProposalReader,
    private readonly approvals: Approvals,
    private readonly pricing: Pricing,
    private readonly opportunityAccess: OpportunityAccess,
    private readonly opportunities: OpportunitiesService,
    private readonly lookups: LookupsService,
    private readonly notifier: Notifier,
    private readonly search: SearchService,
    private readonly timeline: TimelineRecorder,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  // ── Lectura ──────────────────────────────────────────────────
  query(query: ProposalQuery): Promise<ProposalPage> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const today = await this.reader.today(tx);
      const inAWeek = new Date(dayOf(today).getTime() + 7 * 86_400_000);
      const tab: Record<ProposalQuery['tab'], Prisma.ProposalWhereInput> = {
        all: {},
        draft: { status: 'draft' },
        pending_approval:
          query.mine === 'true'
            ? {
                status: 'pending_approval',
                versions: {
                  some: {
                    approvals: { some: { approverMemberId: ctx.memberId, status: 'pending' } },
                  },
                },
              }
            : { status: 'pending_approval' },
        sent: { status: 'sent' },
        expiring: { status: 'sent', validUntil: { gte: dayOf(today), lte: inAWeek } },
        accepted: { status: 'accepted' },
        closed: { status: { in: ['declined', 'expired', 'withdrawn', 'superseded'] } },
      };
      const where: Prisma.ProposalWhereInput = {
        AND: [
          this.access.where(ctx),
          { deletedAt: null },
          tab[query.tab],
          query.opportunityId ? { opportunityId: query.opportunityId } : {},
          query.partyId ? { partyId: query.partyId } : {},
          query.q
            ? {
                OR: [
                  { number: { contains: query.q, mode: 'insensitive' } },
                  { title: { contains: query.q, mode: 'insensitive' } },
                ],
              }
            : {},
        ],
      };
      const field = query.sort === 'total' ? 'totalBase' : query.sort;
      const page = keyset(
        [
          {
            field,
            dir: query.dir,
            nullable: field === 'sentAt' || field === 'totalBase',
            date: field === 'sentAt' || field === 'updatedAt' || field === 'validUntil',
          },
        ],
        query.cursor,
        query.limit,
      );
      const rows = await tx.proposal.findMany({
        where: page.where ? { AND: [where, page.where as Prisma.ProposalWhereInput] } : where,
        orderBy: page.orderBy as Prisma.ProposalOrderByWithRelationInput[],
        take: page.take,
      });
      const result = page.page(rows);
      return { ...result, items: await this.reader.rows(tx, ctx, result.items) };
    });
  }

  counts(): Promise<ProposalCounts> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => ({
      pendingMine: await tx.proposal.count({
        where: {
          deletedAt: null,
          status: 'pending_approval',
          versions: {
            some: { approvals: { some: { approverMemberId: ctx.memberId, status: 'pending' } } },
          },
        },
      }),
    }));
  }

  get(id: string): Promise<ProposalDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await this.access.load(tx, ctx, id);
      return this.reader.detail(tx, ctx, id);
    });
  }

  version(id: string, versionId: string): Promise<ProposalVersionDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const p = await this.access.load(tx, ctx, id);
      return this.reader.version(tx, ctx, p, versionId);
    });
  }

  /** Vista previa: el mismo HTML que imprime el worker, para que el PDF se vea igual. */
  preview(id: string, versionId: string): Promise<string> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const p = await this.access.load(tx, ctx, id);
      const v = await tx.proposalVersion.findFirst({ where: { id: versionId, proposalId: p.id } });
      if (!v) throw new AppError(ErrorCode.notFound);
      return renderProposal(await this.reader.renderModel(tx, p, v.id));
    });
  }

  history(id: string, cursor: string | undefined, limit: number) {
    const ctx = this.access.current();
    if (!this.access.has(ctx, 'audit.view')) throw new AppError(ErrorCode.forbidden);
    return this.tenantDb.run(async (tx) => {
      await this.access.load(tx, ctx, id);
      const page = keyset([{ field: 'occurredAt', dir: 'desc', date: true }], cursor, limit);
      const rows = await tx.auditLog.findMany({
        where: {
          AND: [
            { entityType: 'proposal', entityId: id },
            (page.where ?? {}) as Prisma.AuditLogWhereInput,
          ],
        },
        orderBy: page.orderBy as Prisma.AuditLogOrderByWithRelationInput[],
        take: page.take,
      });
      const { items, nextCursor } = page.page(rows);
      const members = await this.lookups.memberRefs(
        tx,
        items.filter((r) => r.actorType === 'member').map((r) => r.actorId),
      );
      return {
        items: items.map((r): HistoryEntry => ({
          id: r.id,
          occurredAt: r.occurredAt.toISOString(),
          action: r.action,
          actorType: r.actorType,
          actor: members.get(r.actorId ?? '') ?? null,
          changes: (r.changes ?? {}) as Record<string, unknown>,
        })),
        nextCursor,
      };
    });
  }

  quote(id: string, input: QuoteRequest): Promise<Quote> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const p = await this.access.load(tx, ctx, id);
      const v = await tx.proposalVersion.findFirstOrThrow({
        where: { id: p.currentVersionId as string },
      });
      const party = await tx.party.findFirstOrThrow({
        where: { id: p.partyId },
        select: { segmentId: true },
      });
      const snapshot = await this.pricing.snapshot(tx, await this.reader.today(tx));
      if (input.priceListId) await this.assertPriceList(tx, input.priceListId, p.currency);
      return this.pricing.quote(
        tx,
        snapshot,
        input,
        { partyId: p.partyId, segmentId: party.segmentId },
        currencyDecimals(p.currency),
        v.locale,
      );
    });
  }

  // ── Creación ─────────────────────────────────────────────────
  create(input: CreateProposal): Promise<ProposalDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const o = await this.opportunityAccess.load(tx, ctx, input.opportunityId);
      if (o.status !== 'open') throw conflict('opportunityId', 'closed');
      const settings = await tx.orgSettings.findFirstOrThrow();
      const today = localDate(this.clock.now(), settings.timezone);
      const currency = input.currency ?? o.currency ?? settings.baseCurrency;
      if (!currency) throw invalid('currency', 'required');
      await this.assertCurrency(tx, currency, settings.baseCurrency);
      const validUntil =
        input.validUntil ??
        isoDay(new Date(dayOf(today).getTime() + settings.proposalValidityDays * 86_400_000));
      if ((validUntil as string) < today) throw invalid('validUntil', 'past');
      const party = await tx.party.findFirstOrThrow({ where: { id: o.partyId } });
      const contactPersonId =
        input.contactPersonId === undefined ? o.primaryContactId : input.contactPersonId;
      if (contactPersonId) await this.assertPerson(tx, contactPersonId);
      const template = input.templateId
        ? await tx.proposalTemplate.findFirst({ where: { id: input.templateId, archivedAt: null } })
        : await tx.proposalTemplate.findFirst({ where: { isDefault: true } });
      if (input.templateId && !template) throw invalid('templateId', 'not_found');
      const locale = (party.preferredLocale ?? settings.defaultLocale).startsWith('en')
        ? 'en'
        : 'es';
      const terms = await this.termsText(tx, template?.defaultTermsTemplateId ?? null, locale);
      const snapshot = await this.pricing.snapshot(tx, today);
      const priceListId = this.pricing.listFor(
        snapshot,
        { partyId: party.id, segmentId: party.segmentId },
        currency,
      );

      let source: VersionContent | null = null;
      if (input.copyFromProposalId) {
        const from = await this.access.load(tx, ctx, input.copyFromProposalId);
        if (from.currency !== currency) throw invalid('copyFromProposalId', 'currency_mismatch');
        source = await this.content(tx, from.currentVersionId as string);
      }

      const id = newId();
      const versionId = newId();
      const number = await this.nextNumber(tx, settings.proposalNumberPrefix, today);
      await tx.proposal.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          number,
          title: input.title ?? o.name,
          opportunityId: o.id,
          partyId: o.partyId,
          contactPersonId: contactPersonId ?? null,
          currentVersionId: versionId,
          currency,
          validUntil: dayOf(validUntil as string),
          ownerId: ctx.memberId,
          teamId: o.teamId,
          createdBy: ctx.memberId,
          updatedBy: ctx.memberId,
        },
      });
      await tx.proposalVersion.create({
        data: {
          id: versionId,
          organizationId: currentOrganizationId(),
          proposalId: id,
          versionNumber: 1,
          currency,
          priceListId,
          validUntil: dayOf(validUntil as string),
          templateId: template?.id ?? null,
          locale,
          pricingDate: dayOf(today),
          intro: source?.intro ?? null,
          terms: source?.terms ?? terms,
          notesToCustomer: source?.notesToCustomer ?? null,
          globalDiscountType: source?.globalDiscountType ?? null,
          globalDiscountValue: source?.globalDiscountValue ?? null,
          createdBy: ctx.memberId,
        },
      });
      if (source) await this.copyContent(tx, source, versionId);
      await this.refreshTotals(tx, id, versionId, today);
      await this.record(tx, 'created', id, {
        number,
        opportunityId: o.id,
        copiedFrom: input.copyFromProposalId ?? null,
      });
      await this.timeline.add(tx, {
        type: 'proposal_created',
        partyIds: [o.partyId],
        opportunityIds: [o.id],
        payload: { number, title: input.title ?? o.name },
        source: { type: 'proposal', id },
      });
      await this.emit(tx, DomainEventType.proposalCreated, id, { opportunityId: o.id });
      await this.index(tx, id);
      return this.reader.detail(tx, ctx, id);
    });
  }

  duplicate(id: string): Promise<ProposalDto> {
    return this.tenantDb
      .run(async (tx) => {
        const ctx = this.access.current();
        const p = await this.access.load(tx, ctx, id);
        return p;
      })
      .then((p) =>
        this.create({
          opportunityId: p.opportunityId,
          title: p.title,
          copyFromProposalId: p.id,
          currency: p.currency,
        }),
      );
  }

  // ── Edición ──────────────────────────────────────────────────
  save(id: string, input: SaveProposal): Promise<ProposalDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(
      async (tx) => {
        const p = await this.access.load(tx, ctx, id, 'proposals.edit', { lock: true });
        if (p.version !== input.version) throw new AppError(ErrorCode.versionConflict);
        const v = await this.editableVersion(tx, p);
        const today = await this.reader.today(tx);
        if (input.validUntil < today) throw invalid('validUntil', 'past');
        if (input.contactPersonId) await this.assertPerson(tx, input.contactPersonId);
        if (input.priceListId) await this.assertPriceList(tx, input.priceListId, p.currency);
        if (input.templateId) {
          const t = await tx.proposalTemplate.count({ where: { id: input.templateId } });
          if (t === 0) throw invalid('templateId', 'not_found');
        }
        const before = await this.content(tx, v.id);
        await this.writeLines(tx, ctx, p, v, before, input, today);
        await tx.proposalVersion.update({
          where: { id: v.id },
          data: {
            status: 'draft',
            priceListId: input.priceListId,
            validUntil: dayOf(input.validUntil),
            templateId: input.templateId,
            locale: input.locale,
            pricingDate: dayOf(today),
            intro: input.intro ?? null,
            terms: input.terms ?? null,
            notesToCustomer: input.notesToCustomer ?? null,
            globalDiscountType: input.globalDiscount?.type ?? null,
            globalDiscountValue: input.globalDiscount
              ? new Prisma.Decimal(input.globalDiscount.value)
              : null,
            pdfFileId: null,
            pdfRequestedAt: null,
          },
        });
        // Cambiar una versión aprobada anula la aprobación.
        await tx.proposalApproval.updateMany({
          where: { versionId: v.id, status: { in: ['pending', 'approved'] } },
          data: { status: 'cancelled' },
        });
        await tx.proposal.update({
          where: { id },
          data: {
            title: input.title,
            contactPersonId: input.contactPersonId,
            status: 'draft',
            updatedBy: ctx.memberId,
            version: { increment: 1 },
          },
        });
        const totals = await this.refreshTotals(tx, id, v.id, today);
        await this.audit.record(tx, {
          category: 'data',
          action: 'proposal.updated',
          entityType: 'proposal',
          entityId: id,
          changes: {
            ...(p.title !== input.title ? { title: { from: p.title, to: input.title } } : {}),
            ...(p.total.toFixed(2) !== totals.total
              ? { total: { from: p.total.toFixed(2), to: totals.total } }
              : {}),
          } as Prisma.InputJsonObject,
          context: { versionNumber: v.versionNumber, lines: input.lines.length },
        });
        await this.emit(tx, DomainEventType.proposalUpdated, id, {});
        await this.index(tx, id);
        return this.reader.detail(tx, ctx, id);
      },
      { timeoutMs: 30_000 },
    );
  }

  /** "Editar" una enviada o "Renovar validez" de una vencida: versión nueva en borrador. */
  newVersion(id: string, version: number, renew?: RenewProposal): Promise<ProposalDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const p = await this.access.load(tx, ctx, id, 'proposals.edit', { lock: true });
      if (p.version !== version) throw new AppError(ErrorCode.versionConflict);
      if (renew ? p.status !== 'expired' : p.status !== 'sent' && p.status !== 'expired') {
        throw conflict('status', p.status);
      }
      const today = await this.reader.today(tx);
      if (renew && renew.validUntil < today) throw invalid('validUntil', 'past');
      const source = await this.content(tx, p.currentVersionId as string);
      const versionId = newId();
      await tx.proposalVersion.create({
        data: {
          id: versionId,
          organizationId: currentOrganizationId(),
          proposalId: id,
          versionNumber: source.versionNumber + 1,
          currency: source.currency,
          priceListId: source.priceListId,
          validUntil: renew
            ? dayOf(renew.validUntil)
            : source.validUntil < dayOf(today)
              ? dayOf(today)
              : source.validUntil,
          templateId: source.templateId,
          locale: source.locale,
          pricingDate: dayOf(today),
          intro: source.intro,
          terms: source.terms,
          notesToCustomer: source.notesToCustomer,
          globalDiscountType: source.globalDiscountType,
          globalDiscountValue: source.globalDiscountValue,
          createdBy: ctx.memberId,
        },
      });
      await this.copyContent(tx, source, versionId);
      await tx.proposal.update({
        where: { id },
        data: {
          currentVersionId: versionId,
          status: 'draft',
          sentAt: null,
          updatedBy: ctx.memberId,
          version: { increment: 1 },
        },
      });
      await this.refreshTotals(tx, id, versionId, today);
      await this.record(tx, renew ? 'renewed' : 'version_created', id, {
        versionNumber: source.versionNumber + 1,
        ...(renew ? { validUntil: renew.validUntil } : {}),
      });
      await this.emit(tx, DomainEventType.proposalUpdated, id, {});
      return this.reader.detail(tx, ctx, id);
    });
  }

  // ── Aprobación (F04 paso 3) ──────────────────────────────────
  submit(id: string, input: SubmitProposal): Promise<ProposalDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const p = await this.access.load(tx, ctx, id, 'proposals.edit', { lock: true });
      if (p.version !== input.version) throw new AppError(ErrorCode.versionConflict);
      const v = await this.editableVersion(tx, p);
      if (v.status === 'approved') throw conflict('status', 'approved');
      const content = await this.content(tx, v.id);
      if (content.lines.length === 0) throw invalid('lines', 'required');
      const { required } = await this.reader.evaluate(tx, ctx, p, content);
      if (required.length === 0) throw conflict('status', 'approval_not_required');
      const now = this.clock.now();
      const rows: Prisma.ProposalApprovalCreateManyInput[] = [];
      for (const [i, r] of required.entries()) {
        for (const approver of await this.approvals.approvers(tx, r.rule, p, ctx.memberId)) {
          rows.push({
            id: newId(),
            organizationId: currentOrganizationId(),
            versionId: v.id,
            approvalRuleId: r.rule.id,
            ruleName: r.rule.name,
            approverMemberId: approver,
            step: i + 1,
            requestComment: input.comment ?? null,
            requestedBy: ctx.memberId,
            requestedAt: now,
          });
        }
      }
      await tx.proposalApproval.createMany({ data: rows });
      await tx.proposalVersion.update({
        where: { id: v.id },
        data: { status: 'pending_approval' },
      });
      await tx.proposal.update({
        where: { id },
        data: { status: 'pending_approval', updatedBy: ctx.memberId, version: { increment: 1 } },
      });
      await this.notifyStep(tx, p, v.id, 1, ctx.memberId);
      await this.record(tx, 'approval_requested', id, {
        versionNumber: v.versionNumber,
        rules: required.map((r) => r.rule.name),
      });
      await this.emit(tx, DomainEventType.proposalApprovalRequested, id, { versionId: v.id });
      return this.reader.detail(tx, ctx, id);
    });
  }

  approve(id: string, input: ApprovalDecision): Promise<ProposalDto> {
    return this.decide(id, input, 'approved');
  }

  reject(id: string, input: RejectApproval): Promise<ProposalDto> {
    return this.decide(id, input, 'rejected');
  }

  // ── PDF y envío (F04 paso 4) ─────────────────────────────────
  /** Pide el PDF de la versión actual; lo genera el worker. */
  requestPdf(id: string): Promise<{ status: 'pending' | 'ready' }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const p = await this.access.load(tx, ctx, id, 'proposals.view', { lock: true });
      const content = await this.content(tx, p.currentVersionId as string);
      if (content.pdfFileId) return { status: 'ready' };
      if (!content.lockedAt) {
        if (!this.access.allows(ctx, 'proposals.edit', p)) throw new AppError(ErrorCode.forbidden);
        if (content.status === 'pending_approval') throw conflict('status', 'pending_approval');
        if (content.status !== 'approved') {
          const { required } = await this.reader.evaluate(tx, ctx, p, content);
          if (required.length > 0) throw conflict('status', 'approval_required');
        }
      }
      await this.enqueuePdf(tx, content.id);
      return { status: 'pending' };
    });
  }

  /** Quien ve la propuesta puede bajar su PDF aunque no vea la oportunidad (p. ej. un aprobador). */
  async pdfDownload(id: string, versionId: string): Promise<{ url: string }> {
    const ctx = this.access.current();
    const file = await this.tenantDb.run(async (tx) => {
      const p = await this.access.load(tx, ctx, id);
      const v = await tx.proposalVersion.findFirst({ where: { id: versionId, proposalId: p.id } });
      if (!v) throw new AppError(ErrorCode.notFound);
      if (!v.pdfFileId) throw conflict('pdf', 'not_ready');
      await this.record(tx, 'pdf_downloaded', id, { versionNumber: v.versionNumber });
      return tx.file.findFirstOrThrow({ where: { id: v.pdfFileId } });
    });
    return { url: await this.storage.presignDownload(file.storageKey, file) };
  }

  send(id: string, input: SendProposal): Promise<ProposalDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await this.registerSent(tx, ctx, id, input);
      return this.reader.detail(tx, ctx, id);
    });
  }

  /**
   * Registra el envío dentro de la transacción de quien llama. E10 lo usa al mandar la propuesta por
   * correo: `viaEmail` evita la actividad "Propuesta enviada", porque el correo ya es esa actividad.
   * Devuelve la versión enviada: su PDF se genera de nuevo y el correo lo espera.
   */
  async registerSent(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    input: SendProposal,
    options: { viaEmail?: boolean } = {},
  ): Promise<{ versionId: string; number: string; versionNumber: number }> {
    {
      const p = await this.access.load(tx, ctx, id, 'proposals.edit', { lock: true });
      if (p.version !== input.version) throw new AppError(ErrorCode.versionConflict);
      const v = await this.editableVersion(tx, p);
      const content = await this.content(tx, v.id);
      if (content.lines.length === 0) throw invalid('lines', 'required');
      if (v.status !== 'approved') {
        const { required } = await this.reader.evaluate(tx, ctx, p, content);
        if (required.length > 0) throw conflict('status', 'approval_required');
      }
      const { timezone } = await tx.orgSettings.findFirstOrThrow({ select: { timezone: true } });
      const now = this.clock.now();
      const today = localDate(now, timezone);
      const sentOn = input.sentOn ?? today;
      if (sentOn > today) throw invalid('sentOn', 'future');
      if ((isoDay(v.validUntil) as string) < sentOn) throw invalid('validUntil', 'past');
      const sentAt = sentOn === today ? now : zonedTime(sentOn, '12:00', timezone);
      await tx.proposalVersion.updateMany({
        where: { proposalId: id, status: 'sent' },
        data: { status: 'superseded' },
      });
      await tx.proposalVersion.update({
        where: { id: v.id },
        // El PDF del borrador lleva la marca "Borrador": el enviado se genera de nuevo.
        data: {
          status: 'sent',
          sentAt,
          sentBy: ctx.memberId,
          lockedAt: now,
          pdfFileId: null,
          pdfRequestedAt: null,
        },
      });
      await tx.proposal.update({
        where: { id },
        data: {
          status: 'sent',
          sentAt,
          firstSentAt: p.firstSentAt ?? sentAt,
          updatedBy: ctx.memberId,
          version: { increment: 1 },
        },
      });
      await this.enqueuePdf(tx, v.id);
      const followUpOn =
        input.followUpDays === null
          ? null
          : isoDay(new Date(dayOf(today).getTime() + input.followUpDays * 86_400_000));
      await this.record(tx, 'sent', id, { versionNumber: v.versionNumber, sentOn });
      await this.timeline.add(tx, {
        type: 'proposal_sent',
        partyIds: [p.partyId],
        opportunityIds: [p.opportunityId],
        payload: {
          number: p.number,
          version: v.versionNumber,
          total: v.total.toFixed(2),
          currency: v.currency,
        },
        source: { type: 'proposal', id },
        occurredAt: sentAt,
      });
      await this.emit(tx, DomainEventType.proposalSent, id, {
        number: p.number,
        versionNumber: v.versionNumber,
        partyId: p.partyId,
        opportunityId: p.opportunityId,
        contactPersonId: p.contactPersonId,
        ownerId: p.ownerId,
        teamId: p.teamId,
        sentAt: sentAt.toISOString(),
        followUpOn,
        viaEmail: options.viaEmail === true,
      });
      return { versionId: v.id, number: p.number, versionNumber: v.versionNumber };
    }
  }

  // ── Decisión del cliente ─────────────────────────────────────
  accept(id: string, input: AcceptProposal): Promise<ProposalDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(
      async (tx) => {
        const p = await this.access.load(tx, ctx, id, 'proposals.edit', { lock: true });
        if (p.version !== input.version) throw new AppError(ErrorCode.versionConflict);
        if (p.status !== 'sent') throw conflict('status', p.status);
        const other = await tx.proposal.count({
          where: { opportunityId: p.opportunityId, status: 'accepted' },
        });
        if (other > 0) throw conflict('opportunityId', 'already_accepted');
        const decidedOn = await this.decisionDay(tx, input.decidedOn);
        if (input.personId) await this.assertPerson(tx, input.personId);
        if (input.evidenceFileId)
          await this.assertEvidence(tx, input.evidenceFileId, p.opportunityId);
        const v = await tx.proposalVersion.findFirstOrThrow({
          where: { id: p.currentVersionId as string },
        });
        await tx.proposalDecision.create({
          data: {
            id: newId(),
            organizationId: currentOrganizationId(),
            proposalId: id,
            versionId: v.id,
            decision: 'accepted',
            decidedByPersonId: input.personId ?? null,
            decidedByName: input.personName ?? null,
            decidedAt: dayOf(decidedOn),
            evidenceFileId: input.evidenceFileId ?? null,
            recordedBy: ctx.memberId,
          },
        });
        await tx.proposal.update({
          where: { id },
          data: {
            status: 'accepted',
            acceptedVersionId: v.id,
            decidedAt: this.clock.now(),
            updatedBy: ctx.memberId,
            version: { increment: 1 },
          },
        });
        const superseded = input.supersedeOthers ? await this.supersedeOthers(tx, ctx, p) : [];
        await this.record(tx, 'accepted', id, {
          versionNumber: v.versionNumber,
          decidedOn,
          markWon: input.markWon,
          superseded,
        });
        await this.timeline.add(tx, {
          type: 'proposal_accepted',
          partyIds: [p.partyId],
          opportunityIds: [p.opportunityId],
          payload: {
            number: p.number,
            version: v.versionNumber,
            total: v.total.toFixed(2),
            currency: v.currency,
          },
          source: { type: 'proposal', id },
        });
        await this.emit(tx, DomainEventType.proposalAccepted, id, {
          opportunityId: p.opportunityId,
          markWon: input.markWon,
        });
        // F07: el cierre ganado ocurre en la misma transacción.
        if (input.markWon) {
          const o = await tx.opportunity.findFirstOrThrow({ where: { id: p.opportunityId } });
          if (o.status !== 'open') throw conflict('markWon', 'opportunity_closed');
          await this.opportunities.winIn(
            tx,
            ctx,
            o.id,
            {
              closedOn: decidedOn,
              amount: v.total.toFixed(2),
              currency: v.currency,
              markCustomer: input.markCustomer,
              openActivities: input.openActivities,
              version: o.version,
            },
            { proposal: p.number },
          );
        }
        return this.reader.detail(tx, ctx, id);
      },
      { timeoutMs: 30_000 },
    );
  }

  decline(id: string, input: DeclineProposal): Promise<ProposalDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const p = await this.access.load(tx, ctx, id, 'proposals.edit', { lock: true });
      if (p.version !== input.version) throw new AppError(ErrorCode.versionConflict);
      if (p.status !== 'sent' && p.status !== 'expired') throw conflict('status', p.status);
      const reason = await tx.listValue.count({
        where: { id: input.reasonId, listKey: 'proposal_decline_reason', isActive: true },
      });
      if (reason === 0) throw invalid('reasonId', 'not_found');
      const decidedOn = await this.decisionDay(tx, input.decidedOn);
      const v = await tx.proposalVersion.findFirstOrThrow({
        where: { id: p.currentVersionId as string },
      });
      await tx.proposalDecision.create({
        data: {
          id: newId(),
          organizationId: currentOrganizationId(),
          proposalId: id,
          versionId: v.id,
          decision: 'declined',
          decidedAt: dayOf(decidedOn),
          reasonId: input.reasonId,
          comment: input.comment ?? null,
          recordedBy: ctx.memberId,
        },
      });
      await tx.proposal.update({
        where: { id },
        data: {
          status: 'declined',
          declineReasonId: input.reasonId,
          decidedAt: this.clock.now(),
          updatedBy: ctx.memberId,
          version: { increment: 1 },
        },
      });
      await this.record(tx, 'declined', id, {
        versionNumber: v.versionNumber,
        decidedOn,
        opportunity: input.opportunity,
      });
      await this.timeline.add(tx, {
        type: 'proposal_declined',
        partyIds: [p.partyId],
        opportunityIds: [p.opportunityId],
        payload: { number: p.number, version: v.versionNumber },
        source: { type: 'proposal', id },
      });
      await this.emit(tx, DomainEventType.proposalDeclined, id, { opportunityId: p.opportunityId });
      if (input.opportunity === 'mark_lost') {
        const o = await tx.opportunity.findFirstOrThrow({ where: { id: p.opportunityId } });
        if (o.status !== 'open') throw conflict('opportunity', 'opportunity_closed');
        await this.opportunities.loseIn(tx, ctx, o.id, {
          reasonId: input.lostReasonId as string,
          comment: input.comment ?? null,
          closedOn: decidedOn,
          recontactOn: null,
          openActivities: 'keep',
          version: o.version,
        });
      }
      return this.reader.detail(tx, ctx, id);
    });
  }

  withdraw(id: string, input: WithdrawProposal): Promise<ProposalDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const p = await this.access.load(tx, ctx, id, 'proposals.edit', { lock: true });
      if (p.version !== input.version) throw new AppError(ErrorCode.versionConflict);
      if (!(OPEN_STATUSES as readonly string[]).includes(p.status))
        throw conflict('status', p.status);
      await this.closeOpen(tx, p, 'withdrawn', ctx.memberId);
      await this.record(tx, 'withdrawn', id, { comment: input.comment ?? null });
      await this.timeline.add(tx, {
        type: 'proposal_withdrawn',
        partyIds: [p.partyId],
        opportunityIds: [p.opportunityId],
        payload: { number: p.number },
        source: { type: 'proposal', id },
      });
      await this.emit(tx, DomainEventType.proposalWithdrawn, id, {});
      return this.reader.detail(tx, ctx, id);
    });
  }

  /** Sólo las nunca enviadas van a la papelera; las enviadas se retiran. */
  delete(id: string): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const p = await this.access.load(tx, ctx, id, 'proposals.delete', { lock: true });
      if (p.firstSentAt) throw conflict('status', 'sent');
      await tx.proposalApproval.updateMany({
        where: { proposalVersion: { proposalId: id }, status: 'pending' },
        data: { status: 'cancelled' },
      });
      await tx.proposal.update({
        where: { id },
        data: { deletedAt: this.clock.now(), deletedBy: ctx.memberId, version: { increment: 1 } },
      });
      await this.search.remove(tx, 'proposal', [id]);
      await this.record(tx, 'deleted', id, { number: p.number });
      await this.emit(tx, DomainEventType.proposalDeleted, id, {});
    });
  }

  restore(id: string): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const p = await this.access.load(tx, ctx, id, 'proposals.delete', {
        lock: true,
        deleted: true,
      });
      const o = await tx.opportunity.count({ where: { id: p.opportunityId, deletedAt: null } });
      if (o === 0) throw conflict('opportunityId', 'deleted');
      await tx.proposal.update({
        where: { id },
        data: { deletedAt: null, deletedBy: null, version: { increment: 1 } },
      });
      // La aprobación pendiente se canceló al eliminarla: vuelve como borrador.
      if (p.status === 'pending_approval') {
        await tx.proposal.update({ where: { id }, data: { status: 'draft' } });
        await tx.proposalVersion.update({
          where: { id: p.currentVersionId as string },
          data: { status: 'draft' },
        });
      }
      await this.index(tx, id);
      await this.record(tx, 'restored', id, { number: p.number });
      await this.emit(tx, DomainEventType.proposalRestored, id, {});
    });
  }

  // ── Compartido con las tareas ────────────────────────────────
  async index(tx: Tx, id: string): Promise<void> {
    const p = await tx.proposal.findFirstOrThrow({
      where: { id },
      include: { party: { select: { displayName: true } } },
    });
    await this.search.index(tx, {
      entityType: 'proposal',
      entityId: id,
      title: `${p.number} · ${p.title}`,
      subtitle: p.party.displayName,
      text: [p.number, p.party.displayName],
      ownerId: p.ownerId,
      teamId: p.teamId,
      updatedAt: p.updatedAt,
    });
  }

  /** Cierra una propuesta abierta (retirada, sustituida o vencida) y cancela su aprobación. */
  async closeOpen(
    tx: Tx,
    p: Proposal,
    status: 'withdrawn' | 'superseded' | 'expired',
    actor: string | null,
  ) {
    await tx.proposalApproval.updateMany({
      where: { proposalVersion: { proposalId: p.id }, status: 'pending' },
      data: { status: 'cancelled' },
    });
    if (p.status === 'pending_approval') {
      await tx.proposalVersion.update({
        where: { id: p.currentVersionId as string },
        data: { status: 'draft' },
      });
    }
    await tx.proposal.update({
      where: { id: p.id },
      data: { status, updatedBy: actor, version: { increment: 1 } },
    });
  }

  // ── Internos ─────────────────────────────────────────────────
  private async decide(
    id: string,
    input: { comment?: string | null; version: number },
    outcome: 'approved' | 'rejected',
  ): Promise<ProposalDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const p = await this.access.load(tx, ctx, id, 'proposals.view', { lock: true });
      if (p.version !== input.version) throw new AppError(ErrorCode.versionConflict);
      if (p.status !== 'pending_approval') throw conflict('status', p.status);
      const versionId = p.currentVersionId as string;
      const rows = await tx.proposalApproval.findMany({ where: { versionId } });
      const step = currentStep(rows);
      const mine = rows.filter(
        (r) => r.step === step && r.status === 'pending' && r.approverMemberId === ctx.memberId,
      );
      if (mine.length === 0) throw new AppError(ErrorCode.forbidden);
      const now = this.clock.now();
      const ruleIds = new Set(mine.map((r) => r.approvalRuleId ?? r.ruleName));
      await tx.proposalApproval.updateMany({
        where: { id: { in: mine.map((r) => r.id) } },
        data: { status: outcome, comment: input.comment ?? null, decidedAt: now },
      });
      const v = await tx.proposalVersion.findFirstOrThrow({ where: { id: versionId } });
      if (outcome === 'rejected') {
        await tx.proposalApproval.updateMany({
          where: { versionId, status: 'pending' },
          data: { status: 'cancelled' },
        });
        await tx.proposalVersion.update({
          where: { id: versionId },
          data: { status: 'changes_requested' },
        });
        await tx.proposal.update({
          where: { id },
          data: { status: 'draft', version: { increment: 1 } },
        });
        await this.notifyOwner(tx, p, versionId, 'changes_requested', ctx.memberId);
        await this.emit(tx, DomainEventType.proposalChangesRequested, id, { versionId });
      } else {
        // Basta un aprobador por regla: los demás de la misma regla y paso ya no hacen falta.
        await tx.proposalApproval.updateMany({
          where: {
            versionId,
            step: step as number,
            status: 'pending',
            OR: [...ruleIds].map((r) => ({ OR: [{ approvalRuleId: r }, { ruleName: r }] })),
          },
          data: { status: 'cancelled' },
        });
        const remaining = await tx.proposalApproval.findMany({
          where: { versionId, status: 'pending' },
        });
        if (remaining.length === 0) {
          await tx.proposalVersion.update({
            where: { id: versionId },
            data: { status: 'approved' },
          });
          await tx.proposal.update({
            where: { id },
            data: { status: 'approved', version: { increment: 1 } },
          });
          await this.notifyOwner(tx, p, versionId, 'approved', ctx.memberId);
          await this.emit(tx, DomainEventType.proposalApproved, id, { versionId });
        } else {
          await tx.proposal.update({ where: { id }, data: { version: { increment: 1 } } });
          const next = currentStep(remaining) as number;
          if (next !== step) await this.notifyStep(tx, p, versionId, next, ctx.memberId);
        }
      }
      await this.record(
        tx,
        outcome === 'approved' ? 'approval_approved' : 'approval_rejected',
        id,
        {
          versionNumber: v.versionNumber,
          step,
          comment: input.comment ?? null,
        },
      );
      return this.reader.detail(tx, ctx, id);
    });
  }

  private async notifyStep(tx: Tx, p: Proposal, versionId: string, step: number, actor: string) {
    const rows = await tx.proposalApproval.findMany({
      where: { versionId, step, status: 'pending' },
    });
    const actorName = (await this.lookups.memberRefs(tx, [actor])).get(actor)?.name ?? null;
    for (const r of rows) {
      await this.notifier.notify(tx, {
        type: 'proposal_approval_requested',
        titleKey: 'proposal_approval_requested',
        recipientId: r.approverMemberId,
        proposalId: p.id,
        params: { actor: actorName },
        dedupeKey: `proposal-approval:${r.id}`,
      });
    }
  }

  private async notifyOwner(
    tx: Tx,
    p: Proposal,
    versionId: string,
    outcome: string,
    actor: string,
  ) {
    if (p.ownerId === actor) return;
    const actorName = (await this.lookups.memberRefs(tx, [actor])).get(actor)?.name ?? null;
    await this.notifier.notify(tx, {
      type: 'proposal_approval_decided',
      titleKey: `proposal_${outcome}`,
      recipientId: p.ownerId,
      proposalId: p.id,
      params: { actor: actorName },
      dedupeKey: `proposal-decided:${versionId}:${outcome}:${this.clock.now().getTime()}`,
    });
  }

  private async supersedeOthers(tx: Tx, ctx: AccessContext, p: Proposal): Promise<string[]> {
    const others = await tx.proposal.findMany({
      where: {
        opportunityId: p.opportunityId,
        id: { not: p.id },
        deletedAt: null,
        status: { in: [...OPEN_STATUSES] },
      },
    });
    for (const o of others) {
      await this.closeOpen(tx, o, 'superseded', ctx.memberId);
      await this.record(tx, 'superseded', o.id, { by: p.number });
      await this.emit(tx, DomainEventType.proposalSuperseded, o.id, { by: p.id });
    }
    return others.map((o) => o.number);
  }

  /** Versión actual editable: borrador, con cambios pedidos o aprobada (y sin enviar). */
  private async editableVersion(tx: Tx, p: Proposal): Promise<ProposalVersion> {
    if (!(OPEN_STATUSES as readonly string[]).includes(p.status))
      throw conflict('status', p.status);
    const v = await tx.proposalVersion.findFirstOrThrow({
      where: { id: p.currentVersionId as string },
    });
    if (v.lockedAt) throw conflict('version', 'locked');
    if (v.status === 'pending_approval') throw conflict('status', 'pending_approval');
    if (!(EDITABLE_VERSION as readonly string[]).includes(v.status))
      throw conflict('status', v.status);
    return v;
  }

  private content(tx: Tx, versionId: string): Promise<VersionContent> {
    return tx.proposalVersion.findFirstOrThrow({
      where: { id: versionId },
      include: {
        sections: { orderBy: [{ sort: 'asc' }, { id: 'asc' }] },
        lines: { orderBy: [{ sort: 'asc' }, { id: 'asc' }] },
      },
    });
  }

  /** Copia secciones y líneas con ids nuevos (los precios quedan como estaban). */
  private async copyContent(tx: Tx, source: VersionContent, versionId: string): Promise<void> {
    const organizationId = currentOrganizationId();
    const sections = new Map(source.sections.map((s) => [s.id, newId()]));
    const lines = new Map(source.lines.map((l) => [l.id, newId()]));
    if (sections.size) {
      await tx.proposalSection.createMany({
        data: source.sections.map((s) => ({
          id: sections.get(s.id) as string,
          organizationId,
          versionId,
          title: s.title,
          sort: s.sort,
        })),
      });
    }
    const row = (l: ProposalLine) => ({
      id: lines.get(l.id) as string,
      organizationId,
      versionId,
      sectionId: l.sectionId ? (sections.get(l.sectionId) ?? null) : null,
      sort: l.sort,
      lineType: l.lineType,
      productId: l.productId,
      parentLineId: l.parentLineId ? (lines.get(l.parentLineId) ?? null) : null,
      name: l.name,
      description: l.description,
      quantity: l.quantity,
      unitLabel: l.unitLabel,
      listUnitPrice: l.listUnitPrice,
      unitPrice: l.unitPrice,
      discountType: l.discountType,
      discountValue: l.discountValue,
      discountRuleId: l.discountRuleId,
      lineSubtotal: l.lineSubtotal,
      lineTotal: l.lineTotal,
      recurrence: l.recurrence,
    });
    // Primero los padres: los componentes los referencian.
    const parents = source.lines.filter((l) => !l.parentLineId);
    const children = source.lines.filter((l) => l.parentLineId);
    if (parents.length) await tx.proposalLine.createMany({ data: parents.map(row) });
    if (children.length) await tx.proposalLine.createMany({ data: children.map(row) });
  }

  /**
   * Reemplaza secciones y líneas del borrador. Precios de lista, recurrencia y componentes salen
   * del catálogo; sin `proposals.edit_prices` el precio debe ser el de lista.
   */
  private async writeLines(
    tx: Tx,
    ctx: AccessContext,
    p: Proposal,
    v: ProposalVersion,
    before: VersionContent,
    input: SaveProposal,
    today: string,
  ): Promise<void> {
    const organizationId = currentOrganizationId();
    const sectionIds = new Map(input.sections.map((s) => [s.key, newId()]));
    for (const l of input.lines) {
      if (l.sectionKey !== null && !sectionIds.has(l.sectionKey))
        throw invalid(`lines.${l.key}.sectionKey`, 'not_found');
    }
    const productIds = [...new Set(input.lines.flatMap((l) => (l.productId ? [l.productId] : [])))];
    const products = productIds.length
      ? await tx.product.findMany({
          where: { id: { in: productIds } },
          include: {
            items: { orderBy: { sort: 'asc' }, include: { product: true } },
            unit: { select: { label: true } },
          },
        })
      : [];
    const already = new Set(before.lines.flatMap((l) => (l.productId ? [l.productId] : [])));
    const canEditPrices = this.access.allows(ctx, 'proposals.edit_prices', p);
    const rules = input.lines.flatMap((l) => (l.discountRuleId ? [l.discountRuleId] : []));
    const knownRules = new Set(
      rules.length
        ? (
            await tx.discountRule.findMany({ where: { id: { in: rules } }, select: { id: true } })
          ).map((r) => r.id)
        : [],
    );

    type Row = Prisma.ProposalLineCreateManyInput & { lineInput: LineInput };
    const rows: Row[] = [];
    let sort = 0;
    for (const [i, l] of input.lines.entries()) {
      const path = `lines.${i}`;
      const base = {
        organizationId,
        versionId: v.id,
        sectionId: l.sectionKey ? (sectionIds.get(l.sectionKey) as string) : null,
        name: l.name,
        description: l.description ?? null,
        quantity: new Prisma.Decimal(l.quantity),
        discountType: l.discount?.type ?? null,
        discountValue: l.discount ? new Prisma.Decimal(l.discount.value) : null,
        discountRuleId:
          l.discountRuleId && knownRules.has(l.discountRuleId) ? l.discountRuleId : null,
      };
      if (l.lineType === 'custom') {
        if (l.productId) throw invalid(`${path}.productId`, 'custom');
        const id = newId();
        rows.push({
          ...base,
          id,
          sort: sort++,
          lineType: 'custom',
          productId: null,
          unitLabel: l.unitLabel ?? null,
          listUnitPrice: null,
          unitPrice: new Prisma.Decimal(l.unitPrice),
          lineSubtotal: 0,
          lineTotal: 0,
          recurrence: null,
          lineInput: {
            lineType: 'custom',
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            discount: l.discount,
          },
        });
        continue;
      }
      const product = products.find((x) => x.id === l.productId);
      if (!product) throw invalid(`${path}.productId`, 'not_found');
      if ((product.kind === 'bundle') !== (l.lineType === 'bundle'))
        throw invalid(`${path}.lineType`, 'kind');
      if (!product.isActive && !already.has(product.id))
        throw invalid(`${path}.productId`, 'inactive');
      const list = await this.pricing.listPrice(tx, product, input.priceListId, today);
      if (!canEditPrices) {
        if (list.unitPrice === null) throw invalid(`${path}.unitPrice`, 'no_price');
        if (!new Prisma.Decimal(list.unitPrice).eq(new Prisma.Decimal(l.unitPrice))) {
          throw invalid(`${path}.unitPrice`, 'edit_prices');
        }
      }
      const id = newId();
      const unitLabel =
        l.unitLabel ?? (product.unit ? labelText(product.unit.label, input.locale) : null);
      rows.push({
        ...base,
        id,
        sort: sort++,
        lineType: l.lineType,
        productId: product.id,
        unitLabel,
        listUnitPrice: list.unitPrice === null ? null : new Prisma.Decimal(list.unitPrice),
        unitPrice: new Prisma.Decimal(l.unitPrice),
        lineSubtotal: 0,
        lineTotal: 0,
        recurrence: product.recurrence,
        lineInput: {
          lineType: l.lineType,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          discount: l.discount,
        },
      });
      if (product.kind === 'bundle') {
        for (const item of product.items) {
          const qty = componentQuantity(l.quantity, item.quantity.toFixed(4));
          const price = list.components.get(item.productId) ?? '0';
          rows.push({
            organizationId,
            versionId: v.id,
            sectionId: base.sectionId,
            id: newId(),
            sort: sort++,
            lineType: 'bundle_component',
            productId: item.productId,
            parentLineId: id,
            name: item.product.name,
            description: null,
            quantity: new Prisma.Decimal(qty),
            unitLabel: null,
            listUnitPrice: price === null ? null : new Prisma.Decimal(price),
            unitPrice: new Prisma.Decimal(price ?? '0'),
            discountType: null,
            discountValue: null,
            discountRuleId: null,
            lineSubtotal: 0,
            lineTotal: 0,
            recurrence: item.product.recurrence,
            lineInput: { lineType: 'bundle_component', quantity: qty, unitPrice: price ?? '0' },
          });
        }
      }
    }
    const totals = proposalTotals(
      rows.map((r) => r.lineInput),
      input.globalDiscount,
      p.currency,
    );
    rows.forEach((r, i) => {
      const t = totals.lines[i];
      r.lineSubtotal = new Prisma.Decimal(t?.subtotal ?? '0');
      r.lineTotal = new Prisma.Decimal(t?.total ?? '0');
    });
    await tx.proposalLine.deleteMany({ where: { versionId: v.id, parentLineId: { not: null } } });
    await tx.proposalLine.deleteMany({ where: { versionId: v.id } });
    await tx.proposalSection.deleteMany({ where: { versionId: v.id } });
    if (input.sections.length) {
      await tx.proposalSection.createMany({
        data: input.sections.map((s, sortIndex) => ({
          id: sectionIds.get(s.key) as string,
          organizationId,
          versionId: v.id,
          title: s.title,
          sort: sortIndex,
        })),
      });
    }
    const data = rows.map(({ lineInput: _ignored, ...r }) => r);
    const parents = data.filter((r) => !r.parentLineId);
    const children = data.filter((r) => r.parentLineId);
    if (parents.length) await tx.proposalLine.createMany({ data: parents });
    if (children.length) await tx.proposalLine.createMany({ data: children });
  }

  /** Recalcula y guarda los totales de la versión y los desnormalizados de la propuesta. */
  private async refreshTotals(tx: Tx, proposalId: string, versionId: string, today: string) {
    const v = await this.content(tx, versionId);
    const global =
      v.globalDiscountType && v.globalDiscountValue
        ? { type: v.globalDiscountType, value: v.globalDiscountValue.toFixed(4) }
        : null;
    const totals = proposalTotals(
      v.lines.map((l) => ({
        lineType: l.lineType,
        quantity: l.quantity.toFixed(4),
        unitPrice: l.unitPrice.toFixed(4),
        discount:
          l.discountType && l.discountValue
            ? { type: l.discountType, value: l.discountValue.toFixed(4) }
            : null,
      })),
      global,
      v.currency,
    );
    const rate = (await rateTable(tx, today)).value('1', v.currency).rate;
    const fx = rate ? rate.toFixed(10) : null;
    const totalBase = toBase(totals.total, fx);
    await tx.proposalVersion.update({
      where: { id: versionId },
      data: {
        subtotal: new Prisma.Decimal(totals.subtotal),
        discountTotal: new Prisma.Decimal(totals.discountTotal),
        total: new Prisma.Decimal(totals.total),
        fxRateToBase: fx === null ? null : new Prisma.Decimal(fx),
        totalBase: totalBase === null ? null : new Prisma.Decimal(totalBase),
        // Un PDF anterior ya no refleja el contenido.
        pdfFileId: null,
        pdfRequestedAt: null,
      },
    });
    await tx.proposal.update({
      where: { id: proposalId },
      data: {
        total: new Prisma.Decimal(totals.total),
        totalBase: totalBase === null ? null : new Prisma.Decimal(totalBase),
        validUntil: v.validUntil,
      },
    });
    return totals;
  }

  /** D08: prefijo + año + contador anual, en la transacción de creación. */
  private async nextNumber(tx: Tx, prefix: string, today: string): Promise<string> {
    const year = Number(today.slice(0, 4));
    const [row] = await tx.$queryRaw<{ value: number }[]>`
      INSERT INTO org_sequence (organization_id, key, period, next_value)
      VALUES (${currentOrganizationId()}::uuid, ${COUNT_KEY}, ${year}, 2)
      ON CONFLICT (organization_id, key, period)
      DO UPDATE SET next_value = org_sequence.next_value + 1
      RETURNING next_value - 1 AS value`;
    return `${prefix}-${year}-${String(row?.value ?? 1).padStart(4, '0')}`;
  }

  /** El job se encola desde el outbox: así sólo corre si la transacción se confirmó. */
  private async enqueuePdf(tx: Tx, versionId: string): Promise<void> {
    const requestedAt = this.clock.now();
    await tx.proposalVersion.update({
      where: { id: versionId },
      data: { pdfRequestedAt: requestedAt },
    });
    await this.outbox.record(tx, {
      eventType: DomainEventType.proposalPdfRequested,
      entityType: 'proposal_version',
      entityId: versionId,
      payload: { requestedAt: requestedAt.toISOString() },
    });
  }

  private async termsText(tx: Tx, termsId: string | null, locale: string): Promise<string | null> {
    const t = termsId
      ? await tx.termsTemplate.findFirst({ where: { id: termsId } })
      : await tx.termsTemplate.findFirst({ where: { isDefault: true, archivedAt: null } });
    if (!t) return null;
    const body = t.body as { es?: string; en?: string };
    return (locale === 'en' ? (body.en ?? body.es) : body.es) ?? null;
  }

  private async decisionDay(tx: Tx, day: string | undefined): Promise<string> {
    const today = await this.reader.today(tx);
    if (day && day > today) throw invalid('decidedOn', 'future');
    return day ?? today;
  }

  private async assertPerson(tx: Tx, id: string): Promise<void> {
    const n = await tx.party.count({ where: { id, kind: 'person', deletedAt: null } });
    if (n === 0) throw invalid('contactPersonId', 'not_found');
  }

  private async assertPriceList(tx: Tx, id: string, currency: string): Promise<void> {
    const l = await tx.priceList.findFirst({ where: { id } });
    if (!l || !l.isActive) throw invalid('priceListId', 'not_found');
    if (l.currency !== currency) throw invalid('priceListId', 'currency_mismatch');
  }

  private async assertCurrency(tx: Tx, currency: string, base: string | null): Promise<void> {
    if (currency === base) return;
    const enabled = await tx.currencySetting.count({ where: { currency, isEnabled: true } });
    if (enabled === 0) throw invalid('currency', 'not_enabled');
  }

  /** La evidencia es un archivo ya subido a la oportunidad. */
  private async assertEvidence(tx: Tx, fileId: string, opportunityId: string): Promise<void> {
    const n = await tx.file.count({
      where: {
        id: fileId,
        deletedAt: null,
        scanStatus: { notIn: ['uploading', 'infected'] },
        links: { some: { opportunityId } },
      },
    });
    if (n === 0) throw invalid('evidenceFileId', 'not_found');
  }

  private async record(tx: Tx, action: string, id: string, context: Fields): Promise<void> {
    await this.audit.record(tx, {
      category: 'data',
      action: `proposal.${action}`,
      entityType: 'proposal',
      entityId: id,
      context: context as Prisma.InputJsonObject,
    });
  }

  private emit(
    tx: Tx,
    eventType: DomainEventType,
    entityId: string,
    payload: Prisma.InputJsonObject,
  ) {
    return this.outbox.record(tx, { eventType, entityType: 'proposal', entityId, payload });
  }
}

function labelText(label: unknown, locale: string): string {
  const l = label as { es: string; en?: string };
  return locale === 'en' && l.en ? l.en : l.es;
}
