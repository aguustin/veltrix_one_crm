import { Inject, Injectable } from '@nestjs/common';
import {
  DomainEventType,
  ErrorCode,
  type CancelService,
  type CreateService,
  type CreateServices,
  type HistoryEntry,
  type RenewalSettings,
  type ServiceCandidates,
  type ServiceDto,
  type ServicePage,
  type ServiceQuery,
  type ServiceTrashItem,
  type UpdateRenewalSettings,
  type UpdateService,
} from '@crm/contracts';
import { Prisma, type ContractedService } from '@crm/db';
import { newId, normalizeText, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { ENV } from '../../core/config/config.module';
import type { Env } from '../../core/config/env';
import { keyset } from '../../core/db/keyset';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { AccessService, type AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { TimelineRecorder } from '../collaboration/timeline-recorder';
import { PartyAccess } from '../customers/party-access';
import { invalid, PartyWriter } from '../customers/party-writer';
import { LookupsService } from '../customization/lookups.service';
import { rateTable } from '../sales/money';
import { OpportunityAccess } from '../sales/opportunity-access';
import { HealthService } from './health.service';
import { ServiceAccess } from './service-access';
import { ServiceReader } from './service-reader';
import { day, dayDate, monthsBetween, termAmount } from './service-terms';
import { ServiceWriter } from './service-writer';

/** Servicios contratados (F08) y configuración de renovaciones. */
@Injectable()
export class ServicesService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: ServiceAccess,
    private readonly permissions: AccessService,
    private readonly parties: PartyAccess,
    private readonly opportunities: OpportunityAccess,
    private readonly assignees: PartyWriter,
    private readonly reader: ServiceReader,
    private readonly writer: ServiceWriter,
    private readonly health: HealthService,
    private readonly audit: AuditService,
    private readonly timeline: TimelineRecorder,
    private readonly lookups: LookupsService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {}

  // ── Lectura ──────────────────────────────────────────────────
  list(query: ServiceQuery): Promise<ServicePage> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const where: Prisma.ContractedServiceWhereInput = {
        AND: [
          this.access.where(ctx),
          { deletedAt: null },
          query.status ? { status: query.status } : {},
          query.partyId ? { partyId: query.partyId } : {},
          query.productId ? { productId: query.productId } : {},
          query.ownerId ? { ownerId: query.ownerId } : {},
          query.q ? { nameKey: { contains: normalizeText(query.q) } } : {},
        ],
      };
      const page = keyset([{ field: 'nameKey', dir: 'asc' }], query.cursor, query.limit);
      const rows = await tx.contractedService.findMany({
        where: page.where ? { AND: [where, page.where] } : where,
        orderBy: page.orderBy,
        take: page.take,
      });
      const result = page.page(rows);
      return { ...result, items: await this.reader.rows(tx, ctx, result.items) };
    });
  }

  get(id: string): Promise<ServiceDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const service = await this.access.load(tx, ctx, id);
      return this.reader.detail(tx, ctx, service);
    });
  }

  /** Auditoría del servicio, como en las demás fichas. */
  history(id: string, cursor: string | undefined, limit: number) {
    const ctx = this.access.current();
    if (!this.permissions.has(ctx, 'audit.view')) throw new AppError(ErrorCode.forbidden);
    return this.tenantDb.run(async (tx) => {
      await this.access.load(tx, ctx, id);
      const page = keyset([{ field: 'occurredAt', dir: 'desc', date: true }], cursor, limit);
      const rows = await tx.auditLog.findMany({
        where: {
          AND: [
            { entityType: 'service', entityId: id },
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

  /** F08: precarga desde la propuesta aceptada de una oportunidad ganada, o desde la oportunidad. */
  candidates(opportunityId: string): Promise<ServiceCandidates> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      this.permissions.assert(ctx, 'services.create');
      const o = await this.opportunities.load(tx, ctx, opportunityId);
      if (o.status !== 'won') throw invalid('opportunityId', 'not_won');
      const party = (await this.parties.refs(tx, ctx, [o.partyId])).get(o.partyId);
      const [ref] = (await this.opportunities.refs(tx, ctx, [o.id])).values();
      const proposal = await tx.proposal.findFirst({
        where: { opportunityId: o.id, status: 'accepted', deletedAt: null },
        select: { id: true, number: true, acceptedVersionId: true },
      });
      const registered = await tx.contractedService.findMany({
        where: { originOpportunityId: o.id, deletedAt: null },
        select: { originProposalLineId: true },
      });
      const startDate = day(o.closedAt ?? this.clock.now());
      const settings = await tx.orgSettings.findFirstOrThrow({
        select: { baseCurrency: true },
      });
      let candidates: ServiceCandidates['candidates'] = [];
      if (proposal?.acceptedVersionId) {
        const lines = await tx.proposalLine.findMany({
          where: {
            versionId: proposal.acceptedVersionId,
            parentLineId: null,
          },
          orderBy: { sort: 'asc' },
        });
        const products = await tx.product.findMany({
          where: { id: { in: lines.map((l) => l.productId).filter(Boolean) as string[] } },
          select: { id: true, defaultTermMonths: true },
        });
        const version = await tx.proposalVersion.findFirstOrThrow({
          where: { id: proposal.acceptedVersionId },
          select: { currency: true },
        });
        candidates = lines.map((l) => {
          const recurrence = l.recurrence ?? 'one_time';
          return {
            originProposalLineId: l.id,
            productId: l.productId,
            name: l.name,
            description: l.description,
            recurrence,
            recurringAmount: l.lineTotal.toFixed(2),
            currency: version.currency,
            termMonths:
              products.find((p) => p.id === l.productId)?.defaultTermMonths ??
              (recurrence === 'one_time' ? null : 12),
            // Lo recurrente es lo que típicamente se renueva.
            selected: recurrence !== 'one_time',
            alreadyRegistered: registered.some((r) => r.originProposalLineId === l.id),
          };
        });
      }
      if (candidates.length === 0) {
        candidates = [
          {
            originProposalLineId: null,
            productId: null,
            name: o.name,
            description: null,
            recurrence: 'yearly',
            recurringAmount: (o.amount ?? new Prisma.Decimal(0)).toFixed(2),
            currency: o.currency ?? settings.baseCurrency ?? 'USD',
            termMonths: 12,
            selected: true,
            alreadyRegistered: registered.length > 0,
          },
        ];
      }
      return {
        opportunity: ref ?? { id: o.id, name: o.name, restricted: false },
        party: party ?? { id: o.partyId, kind: 'company', name: '', restricted: true },
        proposal: proposal ? { id: proposal.id, number: proposal.number } : null,
        startDate,
        candidates,
      };
    });
  }

  // ── Escritura ────────────────────────────────────────────────
  create(input: CreateService): Promise<ServiceDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const id = await this.createIn(tx, ctx, input);
      return this.reader.detail(tx, ctx, await this.access.load(tx, ctx, id));
    });
  }

  createMany(input: CreateServices): Promise<{ ids: string[] }> {
    const ctx = this.access.current();
    return this.tenantDb.run(
      async (tx) => {
        const ids: string[] = [];
        for (const s of input.services) ids.push(await this.createIn(tx, ctx, s));
        return { ids };
      },
      { timeoutMs: 30_000 },
    );
  }

  private async createIn(tx: Tx, ctx: AccessContext, input: CreateService): Promise<string> {
    this.permissions.assert(ctx, 'services.create');
    const ownerId = input.ownerId ?? ctx.memberId;
    if (!ownerId) throw new AppError(ErrorCode.forbidden);
    if (ownerId !== ctx.memberId) this.permissions.assert(ctx, 'services.assign');
    const teamId = input.teamId ?? null;
    await this.assignees.assertAssignees(tx, { ownerId, teamId });
    // Quien registra el servicio tiene que poder ver al cliente.
    await this.parties.load(tx, ctx, input.partyId);
    if (input.productId) {
      const product = await tx.product.count({ where: { id: input.productId } });
      if (product === 0) throw invalid('productId', 'not_found');
    }
    if (input.originOpportunityId) {
      const o = await this.opportunities.load(tx, ctx, input.originOpportunityId);
      if (o.partyId !== input.partyId) throw invalid('originOpportunityId', 'other_customer');
      if (o.status !== 'won') throw invalid('originOpportunityId', 'not_won');
    }
    if (input.originProposalLineId) {
      const line = await tx.proposalLine.findFirst({
        where: { id: input.originProposalLineId },
        select: {
          proposalVersion: {
            select: { proposal: { select: { partyId: true, status: true, opportunityId: true } } },
          },
        },
      });
      const p = line?.proposalVersion.proposal;
      if (!p || p.partyId !== input.partyId || p.status !== 'accepted') {
        throw invalid('originProposalLineId', 'not_found');
      }
      if (input.originOpportunityId && p.opportunityId !== input.originOpportunityId) {
        throw invalid('originProposalLineId', 'other_opportunity');
      }
    }
    await this.assertCurrency(tx, input.currency);
    const settings = await tx.orgSettings.findFirstOrThrow({
      select: { renewalNoticeDays: true },
    });
    return this.writer.create(tx, ctx.memberId, {
      ...input,
      ownerId,
      teamId,
      renewalNoticeDays: input.renewalNoticeDays ?? settings.renewalNoticeDays,
    });
  }

  update(id: string, input: UpdateService): Promise<ServiceDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await this.updateIn(tx, ctx, id, input);
      return this.reader.detail(tx, ctx, await this.access.load(tx, ctx, id));
    });
  }

  /** Dentro de una transacción ajena (automatizaciones, E11). Sin `version`, sobre la actual. */
  async updateIn(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    input: Omit<UpdateService, 'version'> & { version?: number },
  ): Promise<void> {
    const s = await this.access.load(tx, ctx, id, 'services.edit', { lock: true });
    if (input.version !== undefined && s.version !== input.version) {
      throw new AppError(ErrorCode.versionConflict);
    }
    if (s.status === 'cancelled') throw new AppError(ErrorCode.conflict);
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    const data: Prisma.ContractedServiceUncheckedUpdateInput = {};
    const set = <K extends keyof ContractedService>(key: K, value: ContractedService[K]) => {
      const before = s[key];
      const same =
        before instanceof Prisma.Decimal
          ? before.equals(value as Prisma.Decimal)
          : before === value;
      if (same) return;
      changes[key] = {
        from: before instanceof Prisma.Decimal ? before.toFixed(2) : before,
        to: value instanceof Prisma.Decimal ? value.toFixed(2) : value,
      };
      (data as Record<string, unknown>)[key] = value;
    };
    if (input.name !== undefined) {
      set('name', input.name);
      set('nameKey', normalizeText(input.name).slice(0, 300));
      delete changes.nameKey;
    }
    if (input.description !== undefined) set('description', input.description ?? null);
    if (input.productId !== undefined) {
      if (input.productId) {
        const n = await tx.product.count({ where: { id: input.productId } });
        if (n === 0) throw invalid('productId', 'not_found');
      }
      set('productId', input.productId ?? null);
    }
    if (input.renewalMode !== undefined) set('renewalMode', input.renewalMode);
    if (input.renewalNoticeDays !== undefined) set('renewalNoticeDays', input.renewalNoticeDays);
    if (input.termMonths !== undefined) set('termMonths', input.termMonths ?? null);
    if (input.recurrence !== undefined) set('recurrence', input.recurrence);
    if ((data.renewalMode ?? s.renewalMode) !== 'manual' && !(data.termMonths ?? s.termMonths)) {
      throw invalid('termMonths', 'required_for_automatic');
    }
    if (input.ownerId !== undefined || input.teamId !== undefined) {
      const ownerId = input.ownerId ?? s.ownerId;
      const teamId = input.teamId === undefined ? s.teamId : (input.teamId ?? null);
      if (ownerId !== s.ownerId || teamId !== s.teamId) {
        this.permissions.assert(ctx, 'services.assign', s);
        await this.assignees.assertAssignees(tx, { ownerId, teamId });
        set('ownerId', ownerId);
        set('teamId', teamId);
      }
    }
    // Correcciones del período en curso, mientras su renovación no esté decidida.
    const termEdit =
      input.recurringAmount !== undefined ||
      input.currency !== undefined ||
      input.endDate !== undefined ||
      input.recurrence !== undefined ||
      input.termMonths !== undefined;
    if (input.currency !== undefined) await this.assertCurrency(tx, input.currency);
    if (input.recurringAmount !== undefined) {
      set('recurringAmount', new Prisma.Decimal(input.recurringAmount));
    }
    if (input.currency !== undefined) set('currency', input.currency);
    if (Object.keys(data).length > 0) {
      await tx.contractedService.update({
        where: { id },
        data: { ...data, updatedBy: ctx.memberId, version: { increment: 1 } },
      });
    }
    if (termEdit && s.currentTermId) {
      const renewal = await tx.renewal.findFirst({ where: { termId: s.currentTermId } });
      const open = !renewal || renewal.status === 'upcoming' || renewal.status === 'in_progress';
      if (open) await this.correctTerm(tx, id, input, changes);
    }
    if (data.ownerId) {
      await tx.renewal.updateMany({
        where: { contractedServiceId: id, status: { in: ['upcoming', 'in_progress'] } },
        data: { ownerId: data.ownerId as string },
      });
    }
    await this.writer.refreshStatus(tx, id);
    if (Object.keys(changes).length > 0) {
      await this.audit.record(tx, {
        category: data.ownerId || data.teamId !== undefined ? 'assignment' : 'data',
        action: 'service.updated',
        entityType: 'service',
        entityId: id,
        changes: changes as Prisma.InputJsonObject,
      });
      await this.writer.emit(tx, DomainEventType.serviceUpdated, id, {
        partyId: s.partyId,
        fields: Object.keys(changes),
      });
    }
    await this.health.recompute(tx, [s.partyId]);
  }

  private async correctTerm(
    tx: Tx,
    serviceId: string,
    input: Omit<UpdateService, 'version'>,
    changes: Record<string, { from: unknown; to: unknown }>,
  ): Promise<void> {
    const s = await tx.contractedService.findFirstOrThrow({ where: { id: serviceId } });
    const term = await tx.serviceTerm.findFirstOrThrow({ where: { id: s.currentTermId ?? '' } });
    const start = day(term.startDate);
    const endDate =
      input.endDate === undefined ? (term.endDate ? day(term.endDate) : null) : input.endDate;
    if (endDate && endDate < start) throw invalid('endDate', 'before_start');
    const months = s.termMonths ?? (endDate ? monthsBetween(start, endDate) : null);
    const amount = termAmount(s.recurringAmount, s.recurrence, endDate ? months : null);
    const valuation = (await rateTable(tx, start)).value(amount, s.currency);
    await tx.serviceTerm.update({
      where: { id: term.id },
      data: {
        endDate: endDate ? dayDate(endDate) : null,
        amount,
        currency: s.currency,
        amountBase: valuation.value,
        fxRate: valuation.rate,
      },
    });
    const before = term.endDate ? day(term.endDate) : null;
    if (before !== endDate) changes.endDate = { from: before, to: endDate };
    const renewal = await tx.renewal.findFirst({ where: { termId: term.id } });
    if (renewal && endDate) {
      await tx.renewal.update({
        where: { id: renewal.id },
        data: { dueDate: dayDate(endDate), noticeSentAt: null },
      });
    } else if (renewal && !endDate) {
      await tx.renewal.delete({ where: { id: renewal.id } });
    } else if (!renewal && endDate) {
      await tx.renewal.create({
        data: {
          id: newId(),
          organizationId: s.organizationId,
          contractedServiceId: s.id,
          termId: term.id,
          dueDate: dayDate(endDate),
          ownerId: s.ownerId,
        },
      });
    }
  }

  /** Baja del servicio con motivo (`service_cancel_reason`). La renovación pendiente se cancela. */
  cancel(id: string, input: CancelService): Promise<ServiceDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const s = await this.access.load(tx, ctx, id, 'services.edit', { lock: true });
      if (s.version !== input.version) throw new AppError(ErrorCode.versionConflict);
      if (s.status === 'cancelled') throw new AppError(ErrorCode.conflict);
      await this.assertReason(tx, input.reasonId, 'service_cancel_reason');
      const now = this.clock.now();
      await tx.contractedService.update({
        where: { id },
        data: {
          status: 'cancelled',
          cancelledAt: now,
          cancelReasonId: input.reasonId,
          cancelComment: input.comment ?? null,
          updatedBy: ctx.memberId,
          version: { increment: 1 },
        },
      });
      await tx.renewal.updateMany({
        where: { contractedServiceId: id, status: { in: ['upcoming', 'in_progress'] } },
        data: { status: 'cancelled', decidedAt: now, decidedBy: ctx.memberId },
      });
      await this.audit.record(tx, {
        category: 'data',
        action: 'service.cancelled',
        entityType: 'service',
        entityId: id,
        changes: { status: { from: s.status, to: 'cancelled' } },
        context: { reasonId: input.reasonId },
      });
      await this.timeline.add(tx, {
        type: 'service_cancelled',
        partyIds: [s.partyId],
        payload: { serviceId: id, name: s.name, reasonId: input.reasonId },
      });
      await this.writer.emit(tx, DomainEventType.serviceCancelled, id, {
        partyId: s.partyId,
        reasonId: input.reasonId,
      });
      await this.health.recompute(tx, [s.partyId]);
      return this.reader.detail(tx, ctx, await this.access.load(tx, ctx, id));
    });
  }

  /** Eliminación lógica (recuperable). Para registrar un error de carga, no una baja. */
  remove(id: string): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const s = await this.access.load(tx, ctx, id, 'services.delete', { lock: true });
      const renewals = await tx.renewal.count({
        where: { contractedServiceId: id, status: 'in_progress' },
      });
      if (renewals > 0) {
        throw new AppError(ErrorCode.conflict, undefined, [
          { path: 'renewal', code: 'in_progress' },
        ]);
      }
      await tx.contractedService.update({
        where: { id },
        data: { deletedAt: this.clock.now(), deletedBy: ctx.memberId, version: { increment: 1 } },
      });
      await this.audit.record(tx, {
        category: 'data',
        action: 'service.deleted',
        entityType: 'service',
        entityId: id,
        context: { name: s.name },
      });
      await this.writer.emit(tx, DomainEventType.serviceDeleted, id, { partyId: s.partyId });
      await this.health.recompute(tx, [s.partyId]);
    });
  }

  restore(id: string): Promise<ServiceDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const s = await this.access.load(tx, ctx, id, 'services.delete', {
        lock: true,
        deleted: true,
      });
      const party = await tx.party.count({ where: { id: s.partyId, deletedAt: null } });
      if (party === 0) throw invalid('partyId', 'deleted');
      await tx.contractedService.update({
        where: { id },
        data: { deletedAt: null, deletedBy: null, version: { increment: 1 } },
      });
      await this.audit.record(tx, {
        category: 'data',
        action: 'service.restored',
        entityType: 'service',
        entityId: id,
        context: { name: s.name },
      });
      await this.writer.emit(tx, DomainEventType.serviceRestored, id, { partyId: s.partyId });
      await this.writer.refreshStatus(tx, id);
      await this.health.recompute(tx, [s.partyId]);
      return this.reader.detail(tx, ctx, await this.access.load(tx, ctx, id));
    });
  }

  // ── Papelera ─────────────────────────────────────────────────
  trash(): Promise<{ items: ServiceTrashItem[] }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.contractedService.findMany({
        where: { AND: [this.access.where(ctx, 'services.delete'), { deletedAt: { not: null } }] },
        orderBy: { deletedAt: 'desc' },
        take: 500,
      });
      const members = await this.lookups.memberRefs(
        tx,
        rows.map((r) => r.deletedBy),
      );
      const days = this.env.TRASH_RETENTION_DAYS * 86_400_000;
      return {
        items: rows.map((r) => ({
          id: r.id,
          name: r.name,
          deletedAt: (r.deletedAt as Date).toISOString(),
          deletedBy: members.get(r.deletedBy ?? '') ?? null,
          purgeAt: new Date((r.deletedAt as Date).getTime() + days).toISOString(),
        })),
      };
    });
  }

  /** Eliminación definitiva antes del plazo: con sus períodos y renovaciones. */
  purgeOne(id: string): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const s = await this.access.load(tx, ctx, id, 'services.delete', { deleted: true });
      await this.audit.record(tx, {
        category: 'data',
        action: 'service.purged',
        entityType: 'service',
        entityId: id,
        context: { name: s.name },
      });
      await tx.contractedService.delete({ where: { id } });
    });
  }

  /** Vencido el plazo de la papelera (D13). */
  async purgeExpired(tx: Tx): Promise<number> {
    const before = new Date(
      this.clock.now().getTime() - this.env.TRASH_RETENTION_DAYS * 86_400_000,
    );
    const { count } = await tx.contractedService.deleteMany({
      where: { deletedAt: { lt: before } },
    });
    return count;
  }

  // ── Configuración ────────────────────────────────────────────
  settings(): Promise<RenewalSettings> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      if (
        !this.access.has(ctx, 'services.view') &&
        !this.access.has(ctx, 'settings.renewals.manage')
      ) {
        throw new AppError(ErrorCode.forbidden);
      }
      return this.readSettings(tx);
    });
  }

  updateSettings(input: UpdateRenewalSettings): Promise<RenewalSettings> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      this.permissions.assert(ctx, 'settings.renewals.manage');
      const current = await this.readSettings(tx);
      if (current.version !== input.version) throw new AppError(ErrorCode.versionConflict);
      if (input.renewalPipelineId) {
        const p = await tx.pipeline.count({
          where: { id: input.renewalPipelineId, archivedAt: null },
        });
        if (p === 0) throw invalid('renewalPipelineId', 'not_found');
      }
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      if (
        input.renewalPipelineId !== undefined &&
        input.renewalPipelineId !== current.renewalPipelineId
      ) {
        changes.renewalPipelineId = {
          from: current.renewalPipelineId,
          to: input.renewalPipelineId,
        };
      }
      if (
        input.renewalNoticeDays !== undefined &&
        input.renewalNoticeDays !== current.renewalNoticeDays
      ) {
        changes.renewalNoticeDays = {
          from: current.renewalNoticeDays,
          to: input.renewalNoticeDays,
        };
      }
      if (changes.renewalPipelineId || changes.renewalNoticeDays) {
        await tx.orgSettings.updateMany({
          data: {
            ...(changes.renewalPipelineId ? { renewalPipelineId: input.renewalPipelineId } : {}),
            ...(changes.renewalNoticeDays ? { renewalNoticeDays: input.renewalNoticeDays } : {}),
          },
        });
        await this.audit.record(tx, {
          category: 'administration',
          action: 'renewal_settings.updated',
          entityType: 'settings',
          entityId: currentOrganizationId(),
          changes: changes as Prisma.InputJsonObject,
        });
      }
      if (input.health) await this.health.saveRules(tx, input.health, ctx.memberId);
      // La versión es la de las reglas: se incrementa con cada guardado.
      if (!input.health && (changes.renewalPipelineId || changes.renewalNoticeDays)) {
        await this.health.saveRules(tx, current.health, ctx.memberId);
      }
      return this.readSettings(tx);
    });
  }

  private async readSettings(tx: Tx): Promise<RenewalSettings> {
    const s = await tx.orgSettings.findFirstOrThrow({
      select: { renewalPipelineId: true, renewalNoticeDays: true },
    });
    const { rules, version } = await this.health.rules(tx);
    return { ...s, health: rules, version };
  }

  private async assertCurrency(tx: Tx, currency: string): Promise<void> {
    const settings = await tx.orgSettings.findFirstOrThrow({ select: { baseCurrency: true } });
    if (currency === settings.baseCurrency) return;
    const enabled = await tx.currencySetting.count({ where: { currency, isEnabled: true } });
    if (enabled === 0) throw invalid('currency', 'not_enabled');
  }

  async assertReason(tx: Tx, id: string, listKey: string): Promise<void> {
    const n = await tx.listValue.count({ where: { id, listKey, isActive: true } });
    if (n === 0) throw invalid('reasonId', 'not_found');
  }
}
