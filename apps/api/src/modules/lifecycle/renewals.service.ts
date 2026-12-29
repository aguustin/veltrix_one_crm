import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  CreateOpportunitySchema,
  DomainEventType,
  ErrorCode,
  type DirectRenewal,
  type NotRenewed,
  type RenewalPage,
  type RenewalQuery,
  type ServiceDto,
  type StartRenewal,
} from '@crm/contracts';
import { Prisma, type ContractedService, type Opportunity, type Renewal } from '@crm/db';
import { keyset } from '../../core/db/keyset';
import type { Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { AccessService, type AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { invalid } from '../customers/party-writer';
import { CloseHooks, type WonClose } from '../sales/close-hooks';
import { OpportunitiesService } from '../sales/opportunities.service';
import { HealthService } from './health.service';
import { ServiceAccess } from './service-access';
import { ServiceReader } from './service-reader';
import {
  addDays,
  day,
  dayDate,
  monthsBetween,
  recurringFrom,
  termAmount,
  termEnd,
} from './service-terms';
import { ServiceWriter } from './service-writer';
import { ServicesService } from './services.service';

const OPEN = ['upcoming', 'in_progress'] as const;

/** Renovaciones (F09): próximas, historial, iniciar, directa, no renovado y efectos del cierre. */
@Injectable()
export class RenewalsService implements OnModuleInit {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: ServiceAccess,
    private readonly permissions: AccessService,
    private readonly reader: ServiceReader,
    private readonly writer: ServiceWriter,
    private readonly services: ServicesService,
    private readonly opportunities: OpportunitiesService,
    private readonly health: HealthService,
    private readonly audit: AuditService,
    private readonly hooks: CloseHooks,
  ) {}

  onModuleInit(): void {
    this.hooks.register({
      won: (tx, ctx, o, close) => this.onWon(tx, ctx, o, close),
      lost: (tx, ctx, o, close) => this.onLost(tx, ctx, o, close),
      reopening: (tx, _ctx, o) => this.onReopening(tx, o),
      trashed: (tx, o) => this.onTrashed(tx, o),
    });
  }

  // ── Lectura ──────────────────────────────────────────────────
  list(query: RenewalQuery): Promise<RenewalPage> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const today = await this.health.today(tx);
      const service: Prisma.ContractedServiceWhereInput = {
        AND: [
          this.access.where(ctx),
          { deletedAt: null },
          query.partyId ? { partyId: query.partyId } : {},
        ],
      };
      const upcoming = query.tab === 'upcoming';
      const where: Prisma.RenewalWhereInput = {
        AND: [
          { service },
          upcoming
            ? {
                status: { in: [...OPEN] },
                dueDate: { lte: dayDate(addDays(today, query.days)) },
              }
            : { status: { in: ['renewed', 'not_renewed', 'cancelled'] } },
          query.ownerId ? { ownerId: query.ownerId } : {},
        ],
      };
      const page = keyset(
        upcoming
          ? [{ field: 'dueDate', dir: 'asc', date: true }]
          : [{ field: 'decidedAt', dir: 'desc', date: true, nullable: true }],
        query.cursor,
        query.limit,
      );
      const rows = await tx.renewal.findMany({
        where: page.where ? { AND: [where, page.where as Prisma.RenewalWhereInput] } : where,
        orderBy: page.orderBy as Prisma.RenewalOrderByWithRelationInput[],
        take: page.take,
        include: { service: true },
      });
      const result = page.page(rows);
      return { ...result, items: await this.reader.renewalRows(tx, ctx, result.items) };
    });
  }

  // ── Acciones ─────────────────────────────────────────────────
  /** Crea la oportunidad de tipo renovación con el importe del período que vence. */
  start(id: string, input: StartRenewal): Promise<ServiceDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const serviceId = await this.startIn(tx, ctx, id, input.version);
      return this.reader.detail(tx, ctx, await this.access.load(tx, ctx, serviceId));
    });
  }

  /** Dentro de una transacción ajena (automatizaciones, E11). Devuelve el servicio. */
  async startIn(tx: Tx, ctx: AccessContext, id: string, version?: number): Promise<string> {
    const { renewal, service } = await this.load(tx, ctx, id, version);
    if (renewal.status !== 'upcoming') {
      throw new AppError(ErrorCode.conflict, undefined, [
        { path: 'status', code: renewal.status },
      ]);
    }
    const term = await tx.serviceTerm.findFirstOrThrow({ where: { id: renewal.termId } });
    const settings = await tx.orgSettings.findFirstOrThrow({
      select: { renewalPipelineId: true },
    });
    // El responsable del servicio, si quien inicia puede asignar; si no, quien inicia.
    const ownerId =
      service.ownerId === ctx.memberId || this.permissions.has(ctx, 'opportunities.assign')
        ? service.ownerId
        : (ctx.memberId as string);
    const opportunityId = await this.opportunities.createIn(
      tx,
      ctx,
      CreateOpportunitySchema.parse({
        name: service.name,
        partyId: service.partyId,
        ...(settings.renewalPipelineId ? { pipelineId: settings.renewalPipelineId } : {}),
        dealType: 'renewal',
        amount: term.amount.toFixed(2),
        currency: term.currency,
        expectedCloseDate: day(renewal.dueDate),
        ownerId,
        teamId: ownerId === service.ownerId ? service.teamId : null,
      }),
    );
    await tx.opportunity.update({ where: { id: opportunityId }, data: { renewalId: id } });
    await tx.renewal.update({
      where: { id },
      data: { status: 'in_progress', opportunityId, version: { increment: 1 } },
    });
    await this.audit.record(tx, {
      category: 'data',
      action: 'renewal.started',
      entityType: 'service',
      entityId: service.id,
      context: { renewalId: id, opportunityId },
    });
    await this.writer.emit(tx, DomainEventType.renewalStarted, service.id, {
      partyId: service.partyId,
      renewalId: id,
      opportunityId,
    });
    await this.writer.refreshStatus(tx, service.id);
    await this.health.recompute(tx, [service.partyId]);
    return service.id;
  }

  /** Nuevo período sin negociación. Con la renovación en gestión, se decide desde la oportunidad. */
  direct(id: string, input: DirectRenewal): Promise<ServiceDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const { renewal, service } = await this.load(tx, ctx, id, input.version);
      if (renewal.status !== 'upcoming') {
        throw new AppError(ErrorCode.conflict, undefined, [
          { path: 'status', code: renewal.status },
        ]);
      }
      const previous = await tx.serviceTerm.findFirstOrThrow({ where: { id: renewal.termId } });
      const start = addDays(day(renewal.dueDate), 1);
      const termMonths =
        input.termMonths ??
        service.termMonths ??
        monthsBetween(day(previous.startDate), day(renewal.dueDate));
      const endDate = input.endDate ?? termEnd(start, termMonths);
      if (endDate < start) throw invalid('endDate', 'before_start');
      const recurringAmount = new Prisma.Decimal(
        input.recurringAmount ?? service.recurringAmount.toFixed(2),
      );
      const currency = input.currency ?? service.currency;
      await this.writer.renew(tx, ctx.memberId, renewal, service, {
        endDate,
        termMonths: input.endDate ? (input.termMonths ?? service.termMonths) : termMonths,
        amount: termAmount(recurringAmount, service.recurrence, monthsBetween(start, endDate)),
        recurringAmount,
        currency,
      });
      return this.reader.detail(tx, ctx, await this.access.load(tx, ctx, service.id));
    });
  }

  notRenewed(id: string, input: NotRenewed): Promise<ServiceDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const { renewal, service } = await this.load(tx, ctx, id, input.version);
      await this.services.assertReason(tx, input.reasonId, 'service_not_renewed_reason');
      await this.writer.notRenewed(tx, ctx.memberId, renewal, service, {
        reasonId: input.reasonId,
        comment: input.comment ?? null,
      });
      return this.reader.detail(tx, ctx, await this.access.load(tx, ctx, service.id));
    });
  }

  private async load(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    /** Sin versión (automatizaciones): sobre la actual. */
    version: number | undefined,
  ): Promise<{ renewal: Renewal; service: ContractedService }> {
    const found = await tx.renewal.findFirst({ where: { id } });
    if (!found) throw new AppError(ErrorCode.notFound);
    const service = await this.access.load(tx, ctx, found.contractedServiceId, 'services.edit', {
      lock: true,
    });
    if (service.status === 'cancelled') throw new AppError(ErrorCode.conflict);
    const renewal = await tx.renewal.findFirstOrThrow({ where: { id } });
    if (version !== undefined && renewal.version !== version) {
      throw new AppError(ErrorCode.versionConflict);
    }
    return { renewal, service };
  }

  // ── Cierre de la oportunidad de renovación ───────────────────
  private async managed(tx: Tx, o: Opportunity): Promise<Renewal | null> {
    if (!o.renewalId) return null;
    const r = await tx.renewal.findFirst({ where: { id: o.renewalId } });
    return r && r.opportunityId === o.id ? r : null;
  }

  /** Ganada: nuevo período con el importe final del cierre (valuado al cierre, D09). */
  private async onWon(tx: Tx, ctx: AccessContext, o: Opportunity, close: WonClose) {
    const renewal = await this.managed(tx, o);
    if (renewal?.status === 'in_progress') {
      await tx.$queryRaw`SELECT id FROM contracted_service WHERE id = ${renewal.contractedServiceId}::uuid FOR UPDATE`;
      const service = await tx.contractedService.findFirstOrThrow({
        where: { id: renewal.contractedServiceId },
      });
      if (service.status !== 'cancelled' && !service.deletedAt) {
        const previous = await tx.serviceTerm.findFirstOrThrow({ where: { id: renewal.termId } });
        const start = addDays(day(renewal.dueDate), 1);
        const months =
          service.termMonths ?? monthsBetween(day(previous.startDate), day(renewal.dueDate));
        const amount = close.amount ?? previous.amount;
        const currency = close.currency ?? previous.currency;
        await this.writer.renew(tx, ctx.memberId, renewal, service, {
          endDate: termEnd(start, months),
          termMonths: service.termMonths ?? months,
          amount,
          recurringAmount: recurringFrom(amount, service.recurrence, months),
          currency,
          ...(close.amount ? { amountBase: close.amountBase, fxRate: close.fxRate } : {}),
        });
      }
    }
    // Una venta ganada puede devolver a "cliente" a un ex cliente y cambia su salud.
    await this.health.recompute(tx, [o.partyId]);
  }

  /** Perdida: servicio no renovado. El motivo es el de pérdida de la oportunidad. */
  private async onLost(
    tx: Tx,
    ctx: AccessContext,
    o: Opportunity,
    close: { reasonId: string; comment: string | null },
  ) {
    const renewal = await this.managed(tx, o);
    if (renewal?.status !== 'in_progress') return;
    const service = await tx.contractedService.findFirstOrThrow({
      where: { id: renewal.contractedServiceId },
    });
    if (service.status === 'cancelled') return;
    await this.writer.notRenewed(tx, ctx.memberId, renewal, service, {
      reasonId: close.reasonId,
      comment: close.comment,
      via: 'opportunity',
    });
  }

  /** Una renovación decidida por la oportunidad ya cambió el servicio: no se reabre (E9). */
  private async onReopening(tx: Tx, o: Opportunity) {
    const renewal = await this.managed(tx, o);
    if (renewal && (renewal.status === 'renewed' || renewal.status === 'not_renewed')) {
      throw new AppError(ErrorCode.conflict, undefined, [
        { path: 'renewal', code: 'renewal_decided' },
      ]);
    }
  }

  /** Oportunidad a la papelera: la renovación vuelve a pendiente. */
  private async onTrashed(tx: Tx, o: Opportunity) {
    const renewal = await this.managed(tx, o);
    if (renewal?.status !== 'in_progress') return;
    await tx.renewal.update({
      where: { id: renewal.id },
      data: { status: 'upcoming', opportunityId: null, version: { increment: 1 } },
    });
    await tx.opportunity.update({ where: { id: o.id }, data: { renewalId: null } });
  }
}
