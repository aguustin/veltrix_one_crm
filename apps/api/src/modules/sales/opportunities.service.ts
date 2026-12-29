import { Inject, Injectable } from '@nestjs/common';
import {
  DomainEventType,
  ErrorCode,
  type AddOpportunityContact,
  type BulkOpportunities,
  type BulkResult,
  type ChangePipeline,
  type CreateOpportunity,
  type GroupsDto,
  type HistoryEntry,
  type LoseOpportunity,
  type MoveStage,
  type OpportunityBoard,
  type OpportunityBoardQuery,
  type OpportunityDto,
  type OpportunityGroupQuery,
  type OpportunityPage,
  type OpportunityQuery,
  type ReopenOpportunity,
  type StageHistoryEntry,
  type TransferOpportunity,
  type UpdateOpportunity,
  type WinOpportunity,
} from '@crm/contracts';
import { Prisma, type Opportunity, type Party } from '@crm/db';
import { localDate, newId, normalizeText, zonedTime, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { groupCount } from '../../core/db/group-count';
import { keyset } from '../../core/db/keyset';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { Outbox } from '../../core/outbox/outbox';
import type { AccessContext } from '../access/access.service';
import { AuditService, diff } from '../audit/audit.service';
import { TimelineRecorder } from '../collaboration/timeline-recorder';
import { CustomersService } from '../customers/customers.service';
import { PartyAccess } from '../customers/party-access';
import { invalid, PartyWriter } from '../customers/party-writer';
import { CustomFieldsService } from '../customization/custom-fields.service';
import { LookupsService } from '../customization/lookups.service';
import { bulkCode, RequirementsService } from '../customization/requirements.service';
import { TagsService } from '../customization/tags.service';
import { SearchService } from '../search/search.service';
import { PreferencesService } from '../settings/preferences.service';
import { CloseHooks } from './close-hooks';
import { closedBase, dayDate, rateTable, totals, type RateTable } from './money';
import { OpportunityAccess } from './opportunity-access';
import {
  opportunitySort,
  opportunityWhere,
  tabWhere,
  type FilterContext,
} from './opportunity-filters';
import { OPPORTUNITY_INCLUDE, OpportunityReader, probabilityOf } from './opportunity-reader';
import { PipelinesService } from './pipelines.service';
import { StageMover } from './stage-mover';

const COUNT_LIMIT = 10_000;
const SEARCH_LIMIT = 1_000;
type Fields = Record<string, unknown>;
type Where = Prisma.OpportunityWhereInput;
type GroupRow = Record<string, unknown> &
  Pick<Opportunity, 'status' | 'amount' | 'currency' | 'amountBase' | 'probabilityOverride'> & {
    stage: { probability: number };
  };

export interface CreateOptions {
  sourceLeadId?: string;
  /** Al convertir un lead la fuente se hereda aunque esté archivada. */
  trustedSource?: boolean;
}

@Injectable()
export class OpportunitiesService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: OpportunityAccess,
    private readonly reader: OpportunityReader,
    private readonly pipelines: PipelinesService,
    private readonly mover: StageMover,
    private readonly parties: PartyAccess,
    private readonly writer: PartyWriter,
    private readonly customers: CustomersService,
    private readonly tags: TagsService,
    private readonly fields: CustomFieldsService,
    private readonly requirements: RequirementsService,
    private readonly lookups: LookupsService,
    private readonly search: SearchService,
    private readonly preferences: PreferencesService,
    private readonly timeline: TimelineRecorder,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    private readonly hooks: CloseHooks,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  // ── Lectura ──────────────────────────────────────────────────
  query(query: OpportunityQuery): Promise<OpportunityPage> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const filters = await this.filterContext(tx, ctx);
      const conditions = await this.conditions(tx, ctx, filters, query);
      const page = keyset(opportunitySort(query.sort), query.cursor, query.limit);
      const rows = await tx.opportunity.findMany({
        where: { AND: [...conditions, ...(page.where ? [page.where as Where] : [])] },
        orderBy: page.orderBy as Prisma.OpportunityOrderByWithRelationInput[],
        take: page.take,
        include: OPPORTUNITY_INCLUDE,
      });
      const { items, nextCursor } = page.page(rows);
      const total = query.cursor
        ? null
        : await tx.opportunity.count({ where: { AND: conditions }, take: COUNT_LIMIT + 1 });
      const rates = await rateTable(tx, filters.today);
      return {
        items: await this.reader.rows(tx, ctx, items, rates),
        nextCursor,
        total: total === null ? null : Math.min(total, COUNT_LIMIT),
        totalCapped: total !== null && total > COUNT_LIMIT,
      };
    });
  }

  /**
   * Agrupación de la tabla: cantidad por valor y, como en el tablero, importe y ponderado en moneda
   * base (las abiertas con la tasa de hoy; las cerradas con su importe congelado).
   */
  groups(query: OpportunityGroupQuery): Promise<GroupsDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const filters = await this.filterContext(tx, ctx);
      const conditions = await this.conditions(tx, ctx, filters, query);
      const field = query.groupBy;
      const counted = await groupCount(
        (args) => tx.opportunity.groupBy(args as never) as never,
        field,
        { AND: conditions },
        (ids) => this.lookups.memberRefs(tx, ids),
      );
      const rates = await rateTable(tx, filters.today);
      const rows = await tx.opportunity.findMany({
        where: { AND: conditions },
        select: {
          [field]: true,
          status: true,
          amount: true,
          currency: true,
          amountBase: true,
          probabilityOverride: true,
          stage: { select: { probability: true } },
        },
      });
      const zero = new Prisma.Decimal(0);
      const sums = new Map<
        string | null,
        { amount: Prisma.Decimal; weighted: Prisma.Decimal; noAmount: number; noRate: number }
      >();
      for (const o of rows as unknown as GroupRow[]) {
        const key = o[field] === null ? null : String(o[field]);
        const sum = sums.get(key) ?? { amount: zero, weighted: zero, noAmount: 0, noRate: 0 };
        sums.set(key, sum);
        const value =
          o.status === 'open' ? rates.value(o.amount, o.currency).value : closedBase(o, rates);
        if (o.amount === null) sum.noAmount += 1;
        else if (value === null) sum.noRate += 1;
        if (value === null) continue;
        sum.amount = sum.amount.add(value);
        sum.weighted = sum.weighted.add(value.mul(probabilityOf(o)).div(100));
      }
      return {
        ...counted,
        items: counted.items.map((g) => {
          const sum = sums.get(g.key);
          return {
            ...g,
            amountBase: (sum?.amount ?? zero).toFixed(2),
            weightedBase: (sum?.weighted ?? zero).toFixed(2),
            withoutAmount: sum?.noAmount ?? 0,
            withoutRate: sum?.noRate ?? 0,
          };
        }),
      };
    });
  }

  /**
   * Kanban: por cada etapa abierta, sus totales (todas las tarjetas del filtro) y la primera página.
   * Las demás páginas de una columna se piden a `query` con el filtro de etapa.
   */
  board(query: OpportunityBoardQuery): Promise<OpportunityBoard> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const filters = await this.filterContext(tx, ctx);
      const conditions = await this.conditions(tx, ctx, filters, {
        ...query,
        tab: ['won', 'lost', 'all'].includes(query.tab) ? 'open' : query.tab,
      });
      const stages = await tx.pipelineStage.findMany({
        where: { pipelineId: query.pipelineId, category: 'open', archivedAt: null },
        orderBy: { sort: 'asc' },
      });
      const rates = await rateTable(tx, filters.today);
      // Una sola lectura liviana para los totales de todas las columnas.
      const all = await tx.opportunity.findMany({
        where: { AND: conditions },
        select: {
          stageId: true,
          amount: true,
          currency: true,
          probabilityOverride: true,
          stage: { select: { probability: true } },
        },
      });
      const out: OpportunityBoard['stages'] = [];
      const order = keyset(opportunitySort([]), undefined, query.perStage);
      for (const stage of stages) {
        const rows = await tx.opportunity.findMany({
          where: { AND: [...conditions, { stageId: stage.id }] },
          orderBy: order.orderBy as Prisma.OpportunityOrderByWithRelationInput[],
          take: order.take,
          include: OPPORTUNITY_INCLUDE,
        });
        const { items, nextCursor } = order.page(rows);
        out.push({
          stageId: stage.id,
          totals: totals(
            all
              .filter((o) => o.stageId === stage.id)
              .map((o) => ({ ...o, probability: probabilityOf(o) })),
            rates,
          ),
          items: await this.reader.rows(tx, ctx, items, rates),
          nextCursor,
        });
      }
      return { baseCurrency: rates.baseCurrency, stages: out };
    });
  }

  get(id: string): Promise<OpportunityDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await this.access.load(tx, ctx, id);
      return this.detail(tx, ctx, id);
    });
  }

  /** Historial de etapas, del más reciente al más antiguo. */
  stages(id: string): Promise<{ items: StageHistoryEntry[] }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await this.access.load(tx, ctx, id);
      const rows = await tx.opportunityStageHistory.findMany({
        where: { opportunityId: id },
        orderBy: [{ changedAt: 'desc' }, { id: 'desc' }],
        take: 500,
      });
      const members = await this.lookups.memberRefs(
        tx,
        rows.map((r) => r.changedBy),
      );
      return {
        items: rows.map((r) => ({
          id: r.id,
          pipelineId: r.pipelineId,
          fromStageId: r.fromStageId,
          toStageId: r.toStageId,
          changedAt: r.changedAt.toISOString(),
          changedBy: members.get(r.changedBy ?? '') ?? null,
          secondsInPreviousStage: r.secondsInPreviousStage,
        })),
      };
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
            { entityType: 'opportunity', entityId: id },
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

  // ── Escritura ────────────────────────────────────────────────
  create(input: CreateOpportunity): Promise<OpportunityDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const id = await this.createIn(tx, ctx, input);
      return this.detail(tx, ctx, id);
    });
  }

  /** También la usa la conversión de leads, dentro de su transacción. */
  async createIn(
    tx: Tx,
    ctx: AccessContext,
    input: CreateOpportunity,
    options: CreateOptions = {},
  ): Promise<string> {
    if (!this.access.has(ctx, 'opportunities.create')) throw new AppError(ErrorCode.forbidden);
    const ownerId = input.ownerId ?? ctx.memberId;
    if (ownerId !== ctx.memberId && !this.access.has(ctx, 'opportunities.assign')) {
      throw new AppError(ErrorCode.forbidden);
    }
    const teamId = input.teamId ?? null;
    await this.writer.assertAssignees(tx, { ownerId, teamId });
    const party = await this.customer(tx, ctx, input.partyId);
    const pipeline = await this.pipelines.usable(tx, input.pipelineId, { ownerId, teamId });
    const stage = input.stageId
      ? await this.pipelines.openStage(tx, pipeline.id, input.stageId)
      : await this.pipelines.firstOpenStage(tx, pipeline.id);
    if (input.probabilityOverride !== undefined && input.probabilityOverride !== null) {
      this.assertProbability(ctx);
    }
    if (!options.trustedSource) await this.assertSource(tx, input.sourceId);
    const money = await this.money(tx, party, input.amount ?? null, input.currency ?? null);
    const customFields = await this.fields.apply(
      tx,
      await this.fields.definitions(tx, 'opportunity'),
      {},
      input.customFields,
      { creating: true, seesSensitive: this.access.has(ctx, 'fields.sensitive.view') },
    );
    const contacts = [...input.contacts];
    if (input.primaryContactId) {
      await this.person(tx, ctx, input.primaryContactId, 'primaryContactId');
      if (!contacts.some((c) => c.personId === input.primaryContactId)) {
        contacts.unshift({ personId: input.primaryContactId, roleId: null });
      }
    }
    const id = newId();
    const now = this.clock.now();
    const organizationId = currentOrganizationId();
    await tx.opportunity.create({
      data: {
        id,
        organizationId,
        name: input.name,
        nameKey: normalizeText(input.name).slice(0, 300),
        partyId: party.id,
        primaryContactId: input.primaryContactId ?? null,
        pipelineId: pipeline.id,
        stageId: stage.id,
        status: 'open',
        dealType: input.dealType ?? 'new_business',
        ...money,
        probabilityOverride: input.probabilityOverride ?? null,
        expectedCloseDate: input.expectedCloseDate ? dayDate(input.expectedCloseDate) : null,
        sourceId: input.sourceId ?? null,
        sourceLeadId: options.sourceLeadId ?? null,
        customFields: customFields as Prisma.InputJsonObject,
        stageEnteredAt: now,
        ownerId,
        teamId,
        createdBy: ctx.memberId,
        updatedBy: ctx.memberId,
      },
    });
    await tx.opportunityStageHistory.create({
      data: {
        id: newId(),
        organizationId,
        opportunityId: id,
        pipelineId: pipeline.id,
        fromStageId: null,
        toStageId: stage.id,
        changedAt: now,
        changedBy: ctx.memberId,
        secondsInPreviousStage: null,
        amountBaseAtChange: null,
      },
    });
    for (const c of contacts) await this.insertContact(tx, ctx, id, c.personId, c.roleId ?? null);
    if (input.tagIds?.length) await this.tags.assign(tx, [id], input.tagIds, [], 'opportunityId');
    // E8: lo que exigen la etapa inicial y el tipo de negocio.
    await this.requirements.checkOpportunity(tx, id, { entered: ['stage', 'deal_type'] });
    await this.audit.record(tx, {
      category: 'data',
      action: 'opportunity.created',
      entityType: 'opportunity',
      entityId: id,
      changes: diff<Fields>(
        {},
        {
          name: input.name,
          partyId: party.id,
          pipelineId: pipeline.id,
          stageId: stage.id,
          ownerId,
          amount: money.amount?.toFixed(2) ?? null,
          currency: money.currency,
        },
      ),
    });
    await this.timeline.add(tx, { type: 'created', partyIds: [], opportunityIds: [id] });
    await this.timeline.add(tx, {
      type: 'opportunity_added',
      partyIds: [party.id],
      payload: { name: input.name },
      source: { type: 'opportunity', id },
    });
    await this.index(tx, id);
    await this.emit(tx, DomainEventType.opportunityCreated, id, { ownerId, partyId: party.id });
    return id;
  }

  update(id: string, { version, ...input }: UpdateOpportunity): Promise<OpportunityDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await this.updateIn(tx, ctx, id, input, version);
      return this.detail(tx, ctx, id);
    });
  }

  /** Dentro de una transacción ajena (importación). Sin `version`, se aplica sobre la actual. */
  async updateIn(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    input: Omit<UpdateOpportunity, 'version'>,
    version?: number,
  ): Promise<void> {
    const o = await this.editable(tx, ctx, id, 'opportunities.edit');
    if (version !== undefined && o.version !== version) {
      throw new AppError(ErrorCode.versionConflict);
    }
    const changes: Prisma.OpportunityUncheckedUpdateInput = {};
    const before: Fields = {};
    const after: Fields = {};
    const set = (key: string, from: unknown, to: unknown) => {
      (changes as Fields)[key] = to;
      before[key] = from;
      after[key] = to;
    };
    if (input.name !== undefined) {
      set('name', o.name, input.name);
      changes.nameKey = normalizeText(input.name).slice(0, 300);
    }
    let party: Party | null = null;
    if (input.partyId !== undefined && input.partyId !== o.partyId) {
      party = await this.customer(tx, ctx, input.partyId);
      set('partyId', o.partyId, party.id);
    }
    if (input.primaryContactId !== undefined && input.primaryContactId !== o.primaryContactId) {
      if (input.primaryContactId) {
        await this.person(tx, ctx, input.primaryContactId, 'primaryContactId');
        const listed = await tx.opportunityContact.count({
          where: { opportunityId: id, personId: input.primaryContactId },
        });
        if (listed === 0) await this.insertContact(tx, ctx, id, input.primaryContactId, null);
      }
      set('primaryContactId', o.primaryContactId, input.primaryContactId);
    }
    if (input.dealType !== undefined) set('dealType', o.dealType, input.dealType);
    if (input.amount !== undefined || input.currency !== undefined) {
      party ??= await tx.party.findFirstOrThrow({ where: { id: o.partyId } });
      const money = await this.money(
        tx,
        party,
        input.amount === undefined ? (o.amount?.toFixed(2) ?? null) : input.amount,
        input.currency === undefined ? o.currency : input.currency,
      );
      set('amount', o.amount?.toFixed(2) ?? null, money.amount?.toFixed(2) ?? null);
      set('currency', o.currency, money.currency);
      changes.amount = money.amount;
    }
    if (input.probabilityOverride !== undefined) {
      this.assertProbability(ctx);
      set('probabilityOverride', o.probabilityOverride, input.probabilityOverride);
    }
    if (input.expectedCloseDate !== undefined) {
      set(
        'expectedCloseDate',
        o.expectedCloseDate?.toISOString().slice(0, 10) ?? null,
        input.expectedCloseDate,
      );
      changes.expectedCloseDate = input.expectedCloseDate ? dayDate(input.expectedCloseDate) : null;
    }
    if (input.sourceId !== undefined && input.sourceId !== o.sourceId) {
      await this.assertSource(tx, input.sourceId);
      set('sourceId', o.sourceId, input.sourceId);
    }
    if (input.tagIds) {
      const current = await this.tagIds(tx, id);
      await this.tags.assign(
        tx,
        [id],
        input.tagIds.filter((t) => !current.includes(t)),
        current.filter((t) => !input.tagIds?.includes(t)),
        'opportunityId',
      );
      before.tagIds = current;
      after.tagIds = await this.tagIds(tx, id);
    }
    const touched = Object.keys(after).filter((k) => k !== 'currency');
    if (input.customFields) {
      const current = o.customFields as Fields;
      const next = await this.fields.apply(
        tx,
        await this.fields.definitions(tx, 'opportunity'),
        current,
        input.customFields,
        { creating: false, seesSensitive: this.access.has(ctx, 'fields.sensitive.view') },
      );
      changes.customFields = next as Prisma.InputJsonObject;
      for (const key of Object.keys(input.customFields)) {
        before[`customFields.${key}`] = current[key] ?? null;
        after[`customFields.${key}`] = next[key] ?? null;
        touched.push(`cf:${key}`);
      }
    }
    const audited = diff<Fields>(before, after);
    await tx.opportunity.update({
      where: { id },
      data: { ...changes, updatedBy: ctx.memberId, version: { increment: 1 } },
    });
    // E8: no se vacía lo que exige la etapa o el tipo; un tipo nuevo exige todos sus campos.
    await this.requirements.checkOpportunity(tx, id, {
      entered: input.dealType !== undefined && input.dealType !== o.dealType ? ['deal_type'] : [],
      touched,
    });
    if (Object.keys(audited).length > 0) {
      await this.audit.record(tx, {
        category: 'data',
        action: 'opportunity.updated',
        entityType: 'opportunity',
        entityId: id,
        changes: audited,
      });
      await this.emit(tx, DomainEventType.opportunityUpdated, id, {
        fields: Object.keys(audited),
      });
    }
    await this.index(tx, id);
  }

  transfer(id: string, input: TransferOpportunity): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await this.writer.assertAssignees(tx, input);
      await this.assign(tx, ctx, id, input, input.version);
    });
  }

  moveStage(id: string, input: MoveStage): Promise<OpportunityDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await this.toStage(tx, ctx, id, input.stageId, input.version);
      return this.detail(tx, ctx, id);
    });
  }

  changePipeline(id: string, input: ChangePipeline): Promise<OpportunityDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const o = await this.editable(tx, ctx, id, 'opportunities.edit');
      if (o.version !== input.version) throw new AppError(ErrorCode.versionConflict);
      if (input.pipelineId === o.pipelineId) throw invalid('pipelineId', 'unchanged');
      await this.pipelines.usable(tx, input.pipelineId, o);
      const stage = await this.pipelines.openStage(tx, input.pipelineId, input.stageId);
      await this.mover.move(tx, ctx.memberId, o, stage, await this.rates(tx));
      return this.detail(tx, ctx, id);
    });
  }

  /** F07: fecha, importe final y, según D03, el cliente pasa a "cliente". */
  win(id: string, input: WinOpportunity): Promise<OpportunityDto> {
    const ctx = this.access.current();
    return this.tenantDb.run((tx) => this.winIn(tx, ctx, id, input));
  }

  /** Cierre ganado dentro de una transacción ya abierta (también al aceptar una propuesta). */
  async winIn(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    input: WinOpportunity,
    extra: Prisma.InputJsonObject = {},
  ): Promise<OpportunityDto> {
    {
      const o = await this.editable(tx, ctx, id, 'opportunities.edit');
      if (o.version !== input.version) throw new AppError(ErrorCode.versionConflict);
      const party = await tx.party.findFirstOrThrow({ where: { id: o.partyId } });
      let amount = o.amount;
      let currency = o.currency;
      if (input.amount !== undefined || input.currency !== undefined) {
        const money = await this.money(
          tx,
          party,
          input.amount === undefined ? (o.amount?.toFixed(2) ?? null) : input.amount,
          input.currency === undefined ? o.currency : input.currency,
        );
        amount = money.amount;
        currency = money.currency;
      }
      const { closedAt, closedOn } = await this.closeDate(tx, input.closedOn);
      // D09: lo ganado se congela con la tasa del día de cierre.
      const valuation = (await rateTable(tx, closedOn)).value(amount, currency);
      const stage = await this.pipelines.closingStage(tx, o.pipelineId, 'won');
      await this.mover.move(tx, ctx.memberId, o, stage, await this.rates(tx), {
        amount,
        currency,
        amountBase: valuation.value,
        fxRate: valuation.rate,
        closedAt,
        closedBy: ctx.memberId,
        ownerAtCloseId: o.ownerId,
        teamAtCloseId: o.teamId,
        probabilityOverride: null,
      });
      const changes = diff<Fields>(
        { amount: o.amount?.toFixed(2) ?? null, currency: o.currency },
        { amount: amount?.toFixed(2) ?? null, currency },
      );
      await this.closed(tx, ctx, o, 'won', closedOn, changes, {
        amount: amount?.toFixed(2) ?? null,
        currency,
        ...extra,
      });
      if (
        input.markCustomer &&
        (party.relationshipStatus === 'contact' || party.relationshipStatus === 'prospect') &&
        this.parties.allows(ctx, 'customers.edit', await this.parties.record(tx, ctx, party))
      ) {
        await this.customers.setStatus(tx, ctx, party.id, 'customer');
      }
      // E9: una renovación ganada abre el período nuevo del servicio.
      await this.hooks.run(
        'won',
        tx,
        ctx,
        await tx.opportunity.findFirstOrThrow({ where: { id } }),
        {
          closedOn,
          amount,
          currency,
          amountBase: valuation.value,
          fxRate: valuation.rate,
        },
      );
      await this.emit(tx, DomainEventType.opportunityWon, id, {
        partyId: o.partyId,
        ownerId: o.ownerId,
        teamId: o.teamId,
        openActivities: input.openActivities,
      });
      return this.detail(tx, ctx, id);
    }
  }

  /** F07: motivo obligatorio, comentario y recontacto opcional. */
  lose(id: string, input: LoseOpportunity): Promise<OpportunityDto> {
    const ctx = this.access.current();
    return this.tenantDb.run((tx) => this.loseIn(tx, ctx, id, input));
  }

  /** Cierre perdido dentro de una transacción ya abierta (también al rechazar una propuesta). */
  async loseIn(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    input: LoseOpportunity,
  ): Promise<OpportunityDto> {
    {
      const o = await this.editable(tx, ctx, id, 'opportunities.edit');
      if (o.version !== input.version) throw new AppError(ErrorCode.versionConflict);
      const reason = await tx.listValue.count({
        where: { id: input.reasonId, listKey: 'lost_reason', isActive: true },
      });
      if (reason === 0) throw invalid('reasonId', 'not_found');
      const { closedAt, closedOn } = await this.closeDate(tx, input.closedOn);
      if (input.recontactOn && input.recontactOn <= closedOn) {
        throw invalid('recontactOn', 'must_be_future');
      }
      const valuation = (await rateTable(tx, closedOn)).value(o.amount, o.currency);
      const stage = await this.pipelines.closingStage(tx, o.pipelineId, 'lost');
      await this.mover.move(tx, ctx.memberId, o, stage, await this.rates(tx), {
        amountBase: valuation.value,
        fxRate: valuation.rate,
        closedAt,
        closedBy: ctx.memberId,
        lostReasonId: input.reasonId,
        closeComment: input.comment ?? null,
        ownerAtCloseId: o.ownerId,
        teamAtCloseId: o.teamId,
        probabilityOverride: null,
      });
      await this.closed(
        tx,
        ctx,
        o,
        'lost',
        closedOn,
        { lostReasonId: { from: null, to: input.reasonId } },
        { reasonId: input.reasonId },
      );
      await this.hooks.run('lost', tx, ctx, o, {
        reasonId: input.reasonId,
        comment: input.comment ?? null,
      });
      await this.emit(tx, DomainEventType.opportunityLost, id, {
        partyId: o.partyId,
        ownerId: o.ownerId,
        teamId: o.teamId,
        reasonId: input.reasonId,
        openActivities: input.openActivities,
        recontactOn: input.recontactOn ?? null,
      });
      return this.detail(tx, ctx, id);
    }
  }

  /** Vuelve a una etapa abierta: borra el cierre y la atribución (V07). */
  reopen(id: string, input: ReopenOpportunity): Promise<OpportunityDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const o = await this.access.load(tx, ctx, id, 'opportunities.edit', { lock: true });
      if (!this.access.allows(ctx, 'opportunities.reopen', this.access.record(o))) {
        throw new AppError(ErrorCode.forbidden);
      }
      if (o.version !== input.version) throw new AppError(ErrorCode.versionConflict);
      if (o.status === 'open') throw new AppError(ErrorCode.conflict);
      await this.hooks.run('reopening', tx, ctx, o);
      const stage = await this.pipelines.openStage(tx, o.pipelineId, input.stageId);
      await this.mover.move(tx, ctx.memberId, o, stage, await this.rates(tx), {
        amountBase: null,
        fxRate: null,
        closedAt: null,
        closedBy: null,
        lostReasonId: null,
        closeComment: null,
        ownerAtCloseId: null,
        teamAtCloseId: null,
      });
      await this.audit.record(tx, {
        category: 'data',
        action: 'opportunity.reopened',
        entityType: 'opportunity',
        entityId: id,
        changes: { status: { from: o.status, to: 'open' } },
      });
      await this.timeline.add(tx, {
        type: 'reopened',
        partyIds: [],
        opportunityIds: [id],
        payload: { from: o.status },
      });
      await this.emit(tx, DomainEventType.opportunityReopened, id, { from: o.status });
      return this.detail(tx, ctx, id);
    });
  }

  // ── Contactos ────────────────────────────────────────────────
  addContact(id: string, input: AddOpportunityContact): Promise<OpportunityDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await this.editable(tx, ctx, id, 'opportunities.edit', { allowClosed: true });
      await this.person(tx, ctx, input.personId, 'personId');
      const exists = await tx.opportunityContact.count({
        where: { opportunityId: id, personId: input.personId },
      });
      if (exists > 0) throw invalid('personId', 'already_linked');
      await this.insertContact(tx, ctx, id, input.personId, input.roleId ?? null);
      await this.contactChanged(tx, ctx, id, { personId: { from: null, to: input.personId } });
      return this.detail(tx, ctx, id);
    });
  }

  updateContact(id: string, contactId: string, roleId: string | null): Promise<OpportunityDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await this.editable(tx, ctx, id, 'opportunities.edit', { allowClosed: true });
      const contact = await tx.opportunityContact.findFirst({
        where: { id: contactId, opportunityId: id },
      });
      if (!contact) throw new AppError(ErrorCode.notFound);
      await this.assertRole(tx, roleId);
      await tx.opportunityContact.update({ where: { id: contactId }, data: { roleId } });
      await this.contactChanged(tx, ctx, id, { roleId: { from: contact.roleId, to: roleId } });
      return this.detail(tx, ctx, id);
    });
  }

  /** Quitar al contacto principal deja la oportunidad sin contacto principal. */
  removeContact(id: string, contactId: string): Promise<OpportunityDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const o = await this.editable(tx, ctx, id, 'opportunities.edit', { allowClosed: true });
      const contact = await tx.opportunityContact.findFirst({
        where: { id: contactId, opportunityId: id },
      });
      if (!contact) throw new AppError(ErrorCode.notFound);
      await tx.opportunityContact.delete({ where: { id: contactId } });
      if (o.primaryContactId === contact.personId) {
        await tx.opportunity.update({ where: { id }, data: { primaryContactId: null } });
      }
      await this.contactChanged(tx, ctx, id, { personId: { from: contact.personId, to: null } });
      return this.detail(tx, ctx, id);
    });
  }

  /** Copia abierta: mismo cliente, pipeline, importe y contactos, en la etapa actual o la primera. */
  duplicate(id: string): Promise<OpportunityDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const o = await this.access.load(tx, ctx, id);
      const contacts = await tx.opportunityContact.findMany({ where: { opportunityId: id } });
      const stage = await tx.pipelineStage.findFirstOrThrow({ where: { id: o.stageId } });
      const copy = await this.createIn(tx, ctx, {
        name: o.name,
        partyId: o.partyId,
        primaryContactId: o.primaryContactId,
        pipelineId: o.pipelineId,
        ...(stage.category === 'open' && !stage.archivedAt ? { stageId: stage.id } : {}),
        dealType: o.dealType,
        amount: o.amount?.toFixed(2) ?? null,
        currency: o.currency,
        expectedCloseDate: o.expectedCloseDate?.toISOString().slice(0, 10) ?? null,
        sourceId: o.sourceId,
        teamId: o.teamId,
        tagIds: await this.tagIds(tx, id),
        customFields: this.fields.visible(
          await this.fields.definitions(tx, 'opportunity'),
          o.customFields,
          this.access.has(ctx, 'fields.sensitive.view'),
        ),
        contacts: contacts.map((c) => ({ personId: c.personId, roleId: c.roleId })),
      });
      return this.detail(tx, ctx, copy);
    });
  }

  delete(id: string): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run((tx) => this.trash(tx, ctx, id));
  }

  restore(id: string): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run((tx) => this.untrash(tx, ctx, id));
  }

  /** Cada oportunidad se evalúa por separado: las que no se pueden cambiar no detienen al resto. */
  bulk({ ids, action }: BulkOpportunities): Promise<BulkResult> {
    const ctx = this.access.current();
    return this.tenantDb.run(
      async (tx) => {
        if (action.type === 'assign') await this.writer.assertAssignees(tx, action);
        const result: BulkResult = { done: [], failed: [] };
        for (const id of [...ids].sort()) {
          try {
            switch (action.type) {
              case 'assign':
                await this.assign(tx, ctx, id, action);
                break;
              case 'stage':
                await this.toStage(tx, ctx, id, action.stageId);
                break;
              case 'close_date':
                await this.setCloseDate(tx, ctx, id, action.expectedCloseDate);
                break;
              case 'tags':
                await this.setTags(tx, ctx, id, action.add, action.remove);
                break;
              case 'delete':
                await this.trash(tx, ctx, id);
                break;
              case 'restore':
                await this.untrash(tx, ctx, id);
                break;
            }
            result.done.push(id);
          } catch (error) {
            if (!(error instanceof AppError)) throw error;
            result.failed.push({ id, code: bulkCode(error) });
          }
        }
        return result;
      },
      { timeoutMs: 60_000 },
    );
  }

  // ── Compartido ───────────────────────────────────────────────
  async index(tx: Tx, id: string): Promise<void> {
    const o = await tx.opportunity.findFirstOrThrow({
      where: { id },
      include: { party: { select: { displayName: true } } },
    });
    await this.search.index(tx, {
      entityType: 'opportunity',
      entityId: id,
      title: o.name,
      subtitle: o.party.displayName,
      text: [
        o.party.displayName,
        this.fields.searchText(await this.fields.definitions(tx, 'opportunity'), o.customFields),
      ],
      ownerId: o.ownerId,
      teamId: o.teamId,
      updatedAt: o.updatedAt,
    });
  }

  emit(tx: Tx, eventType: DomainEventType, entityId: string, payload: Prisma.InputJsonObject) {
    return this.outbox.record(tx, { eventType, entityType: 'opportunity', entityId, payload });
  }

  detail(tx: Tx, ctx: AccessContext, id: string): Promise<OpportunityDto> {
    return this.rates(tx).then((rates) => this.reader.detail(tx, ctx, id, rates));
  }

  // ── Internos ─────────────────────────────────────────────────
  private async rates(tx: Tx): Promise<RateTable> {
    return this.pipelines.todayRates(tx);
  }

  private async filterContext(tx: Tx, ctx: AccessContext): Promise<FilterContext> {
    const now = this.clock.now();
    const [{ timezone }, org] = await Promise.all([
      this.preferences.effective(tx, ctx.memberId),
      tx.orgSettings.findFirstOrThrow({ select: { timezone: true } }),
    ]);
    const fields = await this.fields.filterable(
      tx,
      'opportunity',
      this.access.has(ctx, 'fields.sensitive.view'),
    );
    return { memberId: ctx.memberId, now, timezone, today: localDate(now, org.timezone), fields };
  }

  private async conditions(
    tx: Tx,
    ctx: AccessContext,
    filters: FilterContext,
    query: Pick<OpportunityQuery, 'pipelineId' | 'tab' | 'q' | 'filters'>,
  ): Promise<Where[]> {
    const conditions: Where[] = [
      this.access.where(ctx),
      { deletedAt: null },
      tabWhere(query.tab, filters),
      ...opportunityWhere(query.filters, filters),
    ];
    if (query.pipelineId) conditions.push({ pipelineId: query.pipelineId });
    if (query.q) {
      const ids = await this.search.ids(
        tx,
        ctx,
        'opportunity',
        'opportunities.view',
        query.q,
        SEARCH_LIMIT,
      );
      conditions.push({ id: { in: ids } });
    }
    return conditions;
  }

  /** Abierta y en el alcance; las cerradas sólo admiten contactos con `allowClosed`. */
  private async editable(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    permission: Parameters<OpportunityAccess['load']>[3],
    options: { allowClosed?: boolean } = {},
  ): Promise<Opportunity> {
    const o = await this.access.load(tx, ctx, id, permission, { lock: true });
    if (o.status !== 'open' && !options.allowClosed) {
      throw new AppError(ErrorCode.conflict, undefined, [
        { path: 'id', code: 'opportunity_closed' },
      ]);
    }
    return o;
  }

  async toStage(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    stageId: string,
    version?: number,
  ): Promise<void> {
    const o = await this.editable(tx, ctx, id, 'opportunities.edit');
    if (version !== undefined && o.version !== version) {
      throw new AppError(ErrorCode.versionConflict);
    }
    const stage = await this.pipelines.openStage(tx, o.pipelineId, stageId);
    if (stage.id === o.stageId) return;
    await this.mover.move(tx, ctx.memberId, o, stage, await this.rates(tx));
  }

  /** Cliente visible y no eliminado. */
  private async customer(tx: Tx, ctx: AccessContext, id: string): Promise<Party> {
    try {
      const { party } = await this.parties.load(tx, ctx, id, 'customers.view');
      return party;
    } catch (error) {
      if (error instanceof AppError && error.code === ErrorCode.notFound) {
        throw invalid('partyId', 'not_found');
      }
      throw error;
    }
  }

  private async person(tx: Tx, ctx: AccessContext, id: string, path: string): Promise<void> {
    const party = await tx.party.findFirst({ where: { id, deletedAt: null, mergedIntoId: null } });
    if (!party || party.kind !== 'person') throw invalid(path, 'not_found');
    const { scope } = ctx.permissions['customers.view'];
    if (scope === 'none') throw invalid(path, 'not_found');
  }

  private async insertContact(
    tx: Tx,
    _ctx: AccessContext,
    opportunityId: string,
    personId: string,
    roleId: string | null,
  ): Promise<void> {
    await this.assertRole(tx, roleId);
    await tx.opportunityContact.create({
      data: {
        id: newId(),
        organizationId: currentOrganizationId(),
        opportunityId,
        personId,
        roleId,
      },
    });
  }

  private async contactChanged(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    changes: Fields,
  ): Promise<void> {
    await tx.opportunity.update({
      where: { id },
      data: { updatedBy: ctx.memberId, version: { increment: 1 } },
    });
    await this.audit.record(tx, {
      category: 'data',
      action: 'opportunity.contacts_changed',
      entityType: 'opportunity',
      entityId: id,
      changes: changes as Prisma.InputJsonObject,
    });
  }

  private async assertRole(tx: Tx, roleId: string | null): Promise<void> {
    if (!roleId) return;
    const found = await tx.listValue.count({
      where: { id: roleId, listKey: 'opportunity_contact_role', isActive: true },
    });
    if (found === 0) throw invalid('roleId', 'not_found');
  }

  private assertProbability(ctx: AccessContext): void {
    if (!this.access.has(ctx, 'opportunities.edit_probability')) {
      throw new AppError(ErrorCode.forbidden);
    }
  }

  private async assertSource(tx: Tx, sourceId: string | null | undefined): Promise<void> {
    if (!sourceId) return;
    const found = await tx.listValue.count({
      where: { id: sourceId, listKey: 'lead_source', isActive: true },
    });
    if (found === 0) throw invalid('sourceId', 'not_found');
  }

  /**
   * Importe y moneda. Sin moneda se usa la preferida del cliente o la base. La moneda debe ser la
   * base o una habilitada.
   */
  private async money(
    tx: Tx,
    party: Party,
    amount: string | null,
    currency: string | null,
  ): Promise<{ amount: Prisma.Decimal | null; currency: string | null }> {
    if (amount === null) return { amount: null, currency: currency ?? null };
    const settings = await tx.orgSettings.findFirstOrThrow({ select: { baseCurrency: true } });
    const chosen = currency ?? party.preferredCurrency ?? settings.baseCurrency;
    if (!chosen) throw invalid('currency', 'required');
    if (chosen !== settings.baseCurrency) {
      const enabled = await tx.currencySetting.count({
        where: { currency: chosen, isEnabled: true },
      });
      if (enabled === 0) throw invalid('currency', 'not_enabled');
    }
    return { amount: new Prisma.Decimal(amount), currency: chosen };
  }

  /** Fecha de cierre: hoy por defecto, nunca futura. Un día pasado se registra al mediodía. */
  private async closeDate(
    tx: Tx,
    closedOn: string | undefined,
  ): Promise<{ closedAt: Date; closedOn: string }> {
    const { timezone } = await tx.orgSettings.findFirstOrThrow({ select: { timezone: true } });
    const now = this.clock.now();
    const today = localDate(now, timezone);
    if (!closedOn || closedOn === today) return { closedAt: now, closedOn: today };
    if (closedOn > today) throw invalid('closedOn', 'future');
    return { closedAt: zonedTime(closedOn, '12:00', timezone), closedOn };
  }

  /** Auditoría y línea de tiempo del cierre, en la oportunidad y en su cliente. */
  private async closed(
    tx: Tx,
    _ctx: AccessContext,
    o: Opportunity,
    status: 'won' | 'lost',
    closedOn: string,
    changes: Fields,
    payload: Prisma.InputJsonObject,
  ): Promise<void> {
    await this.audit.record(tx, {
      category: 'data',
      action: `opportunity.${status}`,
      entityType: 'opportunity',
      entityId: o.id,
      changes: {
        ...changes,
        status: { from: 'open', to: status },
        closedOn,
      } as Prisma.InputJsonObject,
    });
    await this.timeline.add(tx, {
      type: status,
      partyIds: [o.partyId],
      opportunityIds: [o.id],
      payload: { name: o.name, ...payload },
      source: { type: 'opportunity', id: o.id },
    });
  }

  async assign(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    { ownerId, teamId }: { ownerId?: string | undefined; teamId?: string | null | undefined },
    version?: number,
  ): Promise<void> {
    const o = await this.editable(tx, ctx, id, 'opportunities.assign');
    if (version !== undefined && o.version !== version) {
      throw new AppError(ErrorCode.versionConflict);
    }
    const changes = diff<Fields>(o, {
      ...(ownerId === undefined ? {} : { ownerId }),
      ...(teamId === undefined ? {} : { teamId }),
    });
    if (Object.keys(changes).length === 0) return;
    await tx.opportunity.update({
      where: { id },
      data: { ownerId, teamId, updatedBy: ctx.memberId, version: { increment: 1 } },
    });
    await this.audit.record(tx, {
      category: 'assignment',
      action: 'opportunity.transferred',
      entityType: 'opportunity',
      entityId: id,
      changes,
    });
    if (changes.ownerId) {
      const names = await this.lookups.memberRefs(tx, [o.ownerId, ownerId]);
      await this.timeline.add(tx, {
        type: 'owner_changed',
        partyIds: [],
        opportunityIds: [id],
        payload: {
          from: names.get(o.ownerId)?.name ?? null,
          to: names.get(ownerId ?? '')?.name ?? null,
        },
      });
    }
    await this.index(tx, id);
    await this.emit(tx, DomainEventType.opportunityOwnerChanged, id, changes);
  }

  private async setCloseDate(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    day: string | null,
  ): Promise<void> {
    const o = await this.editable(tx, ctx, id, 'opportunities.edit');
    const before = o.expectedCloseDate?.toISOString().slice(0, 10) ?? null;
    if (before === day) return;
    await this.requirements.assertOpportunity(
      tx,
      { ...o, expectedCloseDate: day ? dayDate(day) : null },
      { entered: [], touched: ['expectedCloseDate'] },
    );
    await tx.opportunity.update({
      where: { id },
      data: {
        expectedCloseDate: day ? dayDate(day) : null,
        updatedBy: ctx.memberId,
        version: { increment: 1 },
      },
    });
    await this.audit.record(tx, {
      category: 'data',
      action: 'opportunity.updated',
      entityType: 'opportunity',
      entityId: id,
      changes: { expectedCloseDate: { from: before, to: day } },
    });
  }

  async setTags(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    add: string[],
    remove: string[],
  ): Promise<void> {
    await this.editable(tx, ctx, id, 'opportunities.edit', { allowClosed: true });
    const before = await this.tagIds(tx, id);
    await this.tags.assign(tx, [id], add, remove, 'opportunityId');
    const changes = diff<Fields>({ tagIds: before }, { tagIds: await this.tagIds(tx, id) });
    if (Object.keys(changes).length === 0) return;
    await this.audit.record(tx, {
      category: 'data',
      action: 'opportunity.updated',
      entityType: 'opportunity',
      entityId: id,
      changes,
    });
    // Las automatizaciones (E11) pueden dispararse con el cambio de etiquetas.
    await this.emit(tx, DomainEventType.opportunityUpdated, id, { fields: ['tagIds'] });
  }

  async trash(tx: Tx, ctx: AccessContext, id: string): Promise<void> {
    const o = await this.access.load(tx, ctx, id, 'opportunities.delete', { lock: true });
    await tx.opportunity.update({
      where: { id },
      data: { deletedAt: this.clock.now(), deletedBy: ctx.memberId, version: { increment: 1 } },
    });
    await this.search.remove(tx, 'opportunity', [id]);
    await this.hooks.run('trashed', tx, o);
    await this.lifecycle(tx, o, 'deleted', DomainEventType.opportunityDeleted);
  }

  private async untrash(tx: Tx, ctx: AccessContext, id: string): Promise<void> {
    const o = await this.access.load(tx, ctx, id, 'opportunities.delete', {
      lock: true,
      deleted: true,
    });
    // Sin su cliente no puede volver: primero se recupera el cliente.
    const party = await tx.party.count({ where: { id: o.partyId, deletedAt: null } });
    if (party === 0) {
      throw new AppError(ErrorCode.conflict, undefined, [{ path: 'partyId', code: 'deleted' }]);
    }
    await tx.opportunity.update({
      where: { id },
      data: { deletedAt: null, deletedBy: null, version: { increment: 1 } },
    });
    await this.index(tx, id);
    await this.hooks.run('restored', tx, o);
    await this.lifecycle(tx, o, 'restored', DomainEventType.opportunityRestored);
  }

  private async lifecycle(
    tx: Tx,
    o: Opportunity,
    type: 'deleted' | 'restored',
    event: DomainEventType,
  ): Promise<void> {
    await this.audit.record(tx, {
      category: 'data',
      action: `opportunity.${type}`,
      entityType: 'opportunity',
      entityId: o.id,
      context: { name: o.name },
    });
    await this.timeline.add(tx, { type, partyIds: [], opportunityIds: [o.id] });
    await this.emit(tx, event, o.id, {});
  }

  private async tagIds(tx: Tx, opportunityId: string): Promise<string[]> {
    const rows = await tx.tagAssignment.findMany({
      where: { opportunityId },
      orderBy: { tagId: 'asc' },
    });
    return rows.map((t) => t.tagId);
  }
}
