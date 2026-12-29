import { Inject, Injectable } from '@nestjs/common';
import {
  ErrorCode,
  type Forecast,
  type ForecastAdjust,
  type ForecastAdjustment,
  type ForecastCellQuery,
  type ForecastHistory,
  type ForecastQuery,
  type PipelineSummary,
  type PipelineSummaryQuery,
} from '@crm/contracts';
import { Prisma } from '@crm/db';
import { addDays, localDate, newId, startOfDay, type Clock } from '@crm/shared';
import { AppError } from '../../core/errors/app-error';
import { requestContext } from '../../core/context/request-context';
import { CLOCK } from '../../core/clock/clock';
import type { Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AccessService, type AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { invalid } from '../customers/party-writer';
import { CustomFieldsService } from '../customization/custom-fields.service';
import { LookupsService } from '../customization/lookups.service';
import { PreferencesService } from '../settings/preferences.service';
import { SearchService } from '../search/search.service';
import { closedBase, dayDate, rateTable, totals, type RateTable } from './money';
import { OpportunityAccess } from './opportunity-access';
import { opportunityWhere, type FilterContext } from './opportunity-filters';
import { probabilityOf } from './opportunity-reader';
import { stageFlow } from './stage-flow';

export { median } from './stage-flow';

const Decimal = Prisma.Decimal;
type Decimal = Prisma.Decimal;
type Where = Prisma.OpportunityWhereInput;
const MAX_PERIOD_DAYS = 731;

/**
 * Indicadores de oportunidades que usan las pantallas de E5, tal como los define
 * docs/indicadores.md: vista Pipeline (K01–K03, K14, K15) y pronóstico básico (K04, K16, K17, D10).
 */
@Injectable()
export class SalesAnalyticsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: OpportunityAccess,
    private readonly lookups: LookupsService,
    private readonly fields: CustomFieldsService,
    private readonly preferences: PreferencesService,
    private readonly search: SearchService,
    private readonly accessService: AccessService,
    private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Una fila por etapa abierta del pipeline. K14 y K15 exigen un único pipeline. */
  pipeline(query: PipelineSummaryQuery): Promise<PipelineSummary> {
    const ctx = this.access.current();
    if (query.from > query.to) throw invalid('from', 'after_to');
    return this.tenantDb.run(async (tx) => {
      const { timezone, today, filters } = await this.context(tx, ctx);
      const base: Where[] = [
        this.access.where(ctx),
        { deletedAt: null, pipelineId: query.pipelineId },
        ...opportunityWhere(query.filters, filters),
      ];
      if (query.q) {
        const ids = await this.search.ids(
          tx,
          ctx,
          'opportunity',
          'opportunities.view',
          query.q,
          1000,
        );
        base.push({ id: { in: ids } });
      }
      const stages = await tx.pipelineStage.findMany({
        where: { pipelineId: query.pipelineId },
        orderBy: { sort: 'asc' },
      });
      const rates = await rateTable(tx, today);
      const open = await tx.opportunity.findMany({
        where: { AND: [...base, { status: 'open' }] },
        select: {
          stageId: true,
          amount: true,
          currency: true,
          probabilityOverride: true,
          stage: { select: { probability: true } },
        },
      });
      // Transiciones del período, de las oportunidades del filtro.
      const start = startOfDay(query.from, timezone);
      const end = startOfDay(query.to, timezone, 1);
      const history = await tx.opportunityStageHistory.findMany({
        where: {
          pipelineId: query.pipelineId,
          opportunity: { AND: base },
          OR: [{ changedAt: { gte: start, lt: end } }, { changedAt: { gte: end } }],
        },
        orderBy: [{ changedAt: 'asc' }, { id: 'asc' }],
        select: {
          opportunityId: true,
          fromStageId: true,
          toStageId: true,
          changedAt: true,
          secondsInPreviousStage: true,
        },
      });
      return {
        baseCurrency: rates.baseCurrency,
        stages: stages
          .filter((s) => s.category === 'open' && !s.archivedAt)
          .map((stage) => {
            const flow = stageFlow(stage, stages, history, start, end);
            return {
              stageId: stage.id,
              totals: totals(
                open
                  .filter((o) => o.stageId === stage.id)
                  .map((o) => ({ ...o, probability: probabilityOf(o) })),
                rates,
              ),
              entered: flow.entered,
              advanced: flow.advanced,
              medianSeconds: flow.medianSeconds,
              averageSeconds: flow.averageSeconds,
              stays: flow.stays,
            };
          }),
      };
    });
  }

  /**
   * Pronóstico por período y responsable o equipo. Lo ganado se atribuye a quien lo tenía al cerrar
   * (V01) con el importe congelado (D09); lo abierto, al responsable actual a la tasa vigente.
   */
  forecast(query: ForecastQuery): Promise<Forecast> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const { timezone, today } = await this.context(tx, ctx);
      const { fiscalYearStartMonth } = await tx.orgSettings.findFirstOrThrow({
        select: { fiscalYearStartMonth: true },
      });
      const periods = buildPeriods(
        query.from ?? today,
        query.periodType,
        query.periods,
        fiscalYearStartMonth,
      );
      const first = periods[0] as Period;
      const last = periods[periods.length - 1] as Period;
      if (Number(dayDate(last.end)) - Number(dayDate(first.start)) > MAX_PERIOD_DAYS * 86_400_000) {
        throw invalid('periods', 'too_long');
      }
      const scope: Where[] = [
        this.access.where(ctx),
        { deletedAt: null },
        ...(query.pipelineId ? [{ pipelineId: query.pipelineId }] : []),
        ...(query.dealType ? [{ dealType: query.dealType }] : []),
      ];
      const [won, open, rates] = await Promise.all([
        tx.opportunity.findMany({
          where: {
            AND: [
              ...scope,
              {
                status: 'won',
                closedAt: {
                  gte: startOfDay(first.start, timezone),
                  lt: startOfDay(last.end, timezone, 1),
                },
              },
            ],
          },
          select: {
            closedAt: true,
            amount: true,
            currency: true,
            amountBase: true,
            ownerAtCloseId: true,
            teamAtCloseId: true,
          },
        }),
        tx.opportunity.findMany({
          where: { AND: [...scope, { status: 'open' }] },
          select: {
            amount: true,
            currency: true,
            expectedCloseDate: true,
            probabilityOverride: true,
            ownerId: true,
            teamId: true,
            stage: { select: { probability: true, isCommit: true } },
          },
        }),
        rateTable(tx, today),
      ]);
      const groupOf = (owner: string | null, team: string | null) =>
        (query.groupBy === 'owner' ? owner : team) ?? '';
      const cells = new Map<string, Cell[]>();
      const cellsOf = (key: string): Cell[] => {
        let found = cells.get(key);
        if (!found) {
          found = periods.map((p) => emptyCell(p, today));
          cells.set(key, found);
        }
        return found;
      };
      const indexOf = (day: string) => periods.findIndex((p) => day >= p.start && day <= p.end);

      const excluded = { withoutDate: 0, withoutAmount: 0, withoutRate: 0, overdue: 0 };
      let staleRate = false;
      for (const o of won) {
        const i = indexOf(localDate(o.closedAt as Date, timezone));
        if (i < 0) continue;
        if (o.amount === null) {
          excluded.withoutAmount += 1;
          continue;
        }
        const base = closedBase(o, rates);
        if (base === null) {
          excluded.withoutRate += 1;
          continue;
        }
        const cell = cellsOf(groupOf(o.ownerAtCloseId, o.teamAtCloseId))[i] as Cell;
        cell.won = cell.won.add(base);
        cell.weighted = cell.weighted.add(base);
      }
      for (const o of open) {
        if (!o.expectedCloseDate) {
          excluded.withoutDate += 1;
          continue;
        }
        const day = o.expectedCloseDate.toISOString().slice(0, 10);
        // K18: un cierre estimado vencido no se proyecta en ningún período.
        if (day < today) {
          excluded.overdue += 1;
          continue;
        }
        const i = indexOf(day);
        if (i < 0) continue;
        if (o.amount === null) {
          excluded.withoutAmount += 1;
          continue;
        }
        const valuation = rates.value(o.amount, o.currency);
        if (valuation.value === null) {
          excluded.withoutRate += 1;
          continue;
        }
        staleRate ||= valuation.staleRate;
        const cell = cellsOf(groupOf(o.ownerId, o.teamId))[i] as Cell;
        if (cell.isPast) continue;
        cell.pipeline = cell.pipeline.add(valuation.value);
        if (o.stage.isCommit) cell.commit = cell.commit.add(valuation.value);
        cell.weighted = cell.weighted.add(valuation.value.mul(probabilityOf(o)).div(100));
      }

      // Períodos pasados: comprometido y pipeline del último snapshot del período (E12, R-PER).
      const snapshotDays: (string | null)[] = [];
      const oppScope = this.accessService.predicate(ctx, 'opportunities.view');
      for (const [i, p] of periods.entries()) {
        if (p.end >= today) {
          snapshotDays.push(null);
          continue;
        }
        const last = await tx.forecastSnapshot.findFirst({
          where: { periodType: query.periodType, periodStart: dayDate(p.start) },
          orderBy: { snapshotDate: 'desc' },
          select: { snapshotDate: true },
        });
        const day = last ? last.snapshotDate.toISOString().slice(0, 10) : null;
        snapshotDays.push(day);
        if (!last) continue;
        const rows = await tx.forecastSnapshot.findMany({
          where: {
            AND: [
              oppScope as Prisma.ForecastSnapshotWhereInput,
              {
                periodType: query.periodType,
                periodStart: dayDate(p.start),
                snapshotDate: last.snapshotDate,
              },
              ...(query.pipelineId ? [{ pipelineId: query.pipelineId }] : []),
              ...(query.dealType ? [{ dealType: query.dealType }] : []),
            ],
          },
        });
        for (const r of rows) {
          const cell = cellsOf(groupOf(r.ownerId, r.teamId))[i] as Cell;
          cell.snapCommit = (cell.snapCommit ?? new Decimal(0)).add(r.commitBase);
          cell.snapPipeline = (cell.snapPipeline ?? new Decimal(0)).add(r.pipelineBase);
        }
        for (const list of cells.values()) {
          const c = list[i] as Cell;
          c.snapCommit ??= new Decimal(0);
          c.snapPipeline ??= new Decimal(0);
        }
      }

      const targets = await this.targets(tx, ctx, query, periods);
      const adjustments =
        query.pipelineId || query.dealType
          ? new Map<string, Adjusted>()
          : await this.currentAdjustments(tx, query.periodType, periods, query.groupBy);
      for (const key of targets.keys()) if (key.split('|')[0]) cellsOf(key.split('|')[0] as string);

      const keys = [...cells.keys()];
      const names = await this.names(tx, query.groupBy, keys.filter(Boolean));
      const rows = keys
        .map((key) => {
          const group = key ? (names.get(key) ?? { id: key, name: '', active: false }) : null;
          return {
            group,
            cells: (cells.get(key) as Cell[]).map((c, i) => {
              const p = periods[i] as Period;
              return {
                ...toCell(c),
                target: targets.get(`${key}|${p.start}`)?.toFixed(2) ?? null,
                adjusted: key ? (adjustments.get(`${key}|${p.start}`) ?? null) : null,
              };
            }),
            canAdjust:
              !!group &&
              this.accessService.allows(
                ctx,
                'forecast.adjust',
                query.groupBy === 'owner'
                  ? { ownerId: group.id, teamId: null }
                  : { ownerId: null, teamId: group.id },
              ),
          };
        })
        .sort((a, b) => (a.group?.name ?? '￿').localeCompare(b.group?.name ?? '￿'));
      const sum = periods.map((p, i) => {
        const total = emptyCell(p, today);
        let target: Decimal | null = null;
        for (const [key, list] of cells.entries()) {
          const c = list[i] as Cell;
          total.won = total.won.add(c.won);
          total.commit = total.commit.add(c.commit);
          total.weighted = total.weighted.add(c.weighted);
          total.pipeline = total.pipeline.add(c.pipeline);
          if (c.snapCommit)
            total.snapCommit = (total.snapCommit ?? new Decimal(0)).add(c.snapCommit);
          if (c.snapPipeline)
            total.snapPipeline = (total.snapPipeline ?? new Decimal(0)).add(c.snapPipeline);
          const t = targets.get(`${key}|${p.start}`);
          if (t) target = (target ?? new Decimal(0)).add(t);
        }
        if (snapshotDays[i] && !total.snapCommit) {
          total.snapCommit = new Decimal(0);
          total.snapPipeline = new Decimal(0);
        }
        return { ...toCell(total), target: target?.toFixed(2) ?? null, adjusted: null };
      });
      return {
        baseCurrency: rates.baseCurrency,
        periods: periods.map((p) => ({ ...p, isPast: p.end < today })),
        rows,
        totals: sum,
        excluded,
        staleRate,
        snapshotDays,
      };
    });
  }

  /** D10: guarda el ajuste de una celda; sólo períodos en curso o futuros y dentro del alcance. */
  adjust(input: ForecastAdjust): Promise<ForecastAdjustment> {
    const ctx = this.access.current();
    const record =
      input.groupBy === 'owner'
        ? { ownerId: input.groupId, teamId: null }
        : { ownerId: null, teamId: input.groupId };
    this.accessService.assert(ctx, 'forecast.adjust', record);
    return this.tenantDb.run(async (tx) => {
      const { today } = await this.context(tx, ctx);
      const period = await this.periodOf(tx, input.periodType, input.periodStart);
      if (period.end < today) throw invalid('periodStart', 'past_period');
      const exists =
        input.groupBy === 'owner'
          ? await tx.member.count({ where: { id: input.groupId } })
          : await tx.team.count({ where: { id: input.groupId } });
      if (!exists) throw new AppError(ErrorCode.notFound);
      const row = await tx.forecastAdjustment.create({
        data: {
          id: newId(),
          organizationId: requestContext.require().organizationId as string,
          periodType: input.periodType,
          periodStart: dayDate(period.start),
          ...record,
          amount: input.amount === null ? null : new Decimal(input.amount as string),
          comment: input.comment,
          createdBy: ctx.memberId,
          createdAt: this.clock.now(),
        },
      });
      await this.audit.record(tx, {
        category: 'data',
        action: 'forecast.adjusted',
        entityType: input.groupBy === 'owner' ? 'member' : 'team',
        entityId: input.groupId,
        changes: { adjusted: { from: null, to: input.amount } },
        context: {
          periodType: input.periodType,
          periodStart: period.start,
          comment: input.comment,
        },
      });
      const by = (await this.lookups.memberRefs(tx, [ctx.memberId])).get(ctx.memberId);
      return {
        id: row.id,
        amount: row.amount?.toFixed(2) ?? null,
        comment: row.comment,
        by: { id: ctx.memberId, name: by?.name ?? '' },
        at: row.createdAt.toISOString(),
      };
    });
  }

  /** Historial de ajustes de una celda, del más reciente al más antiguo. */
  adjustments(query: ForecastCellQuery): Promise<ForecastAdjustment[]> {
    const ctx = this.access.current();
    if (!query.groupBy || !query.groupId) throw invalid('groupId', 'required');
    const record =
      query.groupBy === 'owner'
        ? { ownerId: query.groupId, teamId: null }
        : { ownerId: null, teamId: query.groupId };
    this.accessService.assert(ctx, 'opportunities.view', record);
    return this.tenantDb.run(async (tx) => {
      const period = await this.periodOf(tx, query.periodType, query.periodStart);
      const rows = await tx.forecastAdjustment.findMany({
        where: { periodType: query.periodType, periodStart: dayDate(period.start), ...record },
        orderBy: { createdAt: 'desc' },
        take: 100,
      });
      const refs = await this.lookups.memberRefs(
        tx,
        rows.map((r) => r.createdBy),
      );
      return rows.map((r) => ({
        id: r.id,
        amount: r.amount?.toFixed(2) ?? null,
        comment: r.comment,
        by: { id: r.createdBy, name: refs.get(r.createdBy)?.name ?? '' },
        at: r.createdAt.toISOString(),
      }));
    });
  }

  /** Evolución diaria del pronóstico de un período (snapshots) y su meta. */
  history(query: ForecastCellQuery): Promise<ForecastHistory> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const period = await this.periodOf(tx, query.periodType, query.periodStart);
      const group =
        query.groupBy && query.groupId
          ? query.groupBy === 'owner'
            ? { ownerId: query.groupId }
            : { teamId: query.groupId }
          : {};
      const rows = await tx.forecastSnapshot.findMany({
        where: {
          AND: [
            this.accessService.predicate(
              ctx,
              'opportunities.view',
            ) as Prisma.ForecastSnapshotWhereInput,
            { periodType: query.periodType, periodStart: dayDate(period.start), ...group },
            ...(query.pipelineId ? [{ pipelineId: query.pipelineId }] : []),
            ...(query.dealType ? [{ dealType: query.dealType }] : []),
          ],
        },
        orderBy: { snapshotDate: 'asc' },
      });
      const byDay = new Map<
        string,
        { won: Decimal; commit: Decimal; weighted: Decimal; pipeline: Decimal }
      >();
      for (const r of rows) {
        const day = r.snapshotDate.toISOString().slice(0, 10);
        const d = byDay.get(day) ?? {
          won: new Decimal(0),
          commit: new Decimal(0),
          weighted: new Decimal(0),
          pipeline: new Decimal(0),
        };
        d.won = d.won.add(r.wonBase);
        d.commit = d.commit.add(r.commitBase);
        d.weighted = d.weighted.add(r.weightedBase);
        d.pipeline = d.pipeline.add(r.pipelineBase);
        byDay.set(day, d);
      }
      const targets = await this.targets(
        tx,
        ctx,
        {
          periodType: query.periodType,
          periods: 1,
          groupBy: query.groupBy ?? 'owner',
          ...(query.pipelineId ? { pipelineId: query.pipelineId } : {}),
          ...(query.dealType ? { dealType: query.dealType } : {}),
        },
        [period],
      );
      let target: Decimal | null = null;
      for (const [key, value] of targets) {
        const [id] = key.split('|');
        if (query.groupId && id !== query.groupId) continue;
        target = (target ?? new Decimal(0)).add(value);
      }
      const { baseCurrency } = await rateTable(tx, period.start);
      return {
        baseCurrency,
        target: target?.toFixed(2) ?? null,
        days: [...byDay.entries()].map(([day, d]) => ({
          day,
          won: d.won.toFixed(2),
          commit: d.commit.toFixed(2),
          weighted: d.weighted.toFixed(2),
          pipeline: d.pipeline.toFixed(2),
        })),
      };
    });
  }

  /** Período (mes o trimestre fiscal) que contiene el día. */
  private async periodOf(tx: Tx, type: 'month' | 'quarter', day: string): Promise<Period> {
    const { fiscalYearStartMonth } = await tx.orgSettings.findFirstOrThrow({
      select: { fiscalYearStartMonth: true },
    });
    return buildPeriods(day, type, 1, fiscalYearStartMonth)[0] as Period;
  }

  /**
   * Meta de los objetivos de importe ganado del mismo período, por `grupo|inicio`. Individuales en
   * la vista por responsable y de equipo en la vista por equipo; con los mismos filtros que la vista.
   */
  private async targets(
    tx: Tx,
    ctx: AccessContext,
    query: Pick<ForecastQuery, 'periodType' | 'groupBy' | 'pipelineId' | 'dealType' | 'periods'>,
    periods: Period[],
  ): Promise<Map<string, Decimal>> {
    const out = new Map<string, Decimal>();
    if (!this.accessService.has(ctx, 'goals.view')) return out;
    const goals = await tx.goal.findMany({
      where: {
        AND: [
          this.accessService.predicate(ctx, 'goals.view') as Prisma.GoalWhereInput,
          {
            deletedAt: null,
            metric: 'won_amount',
            periodType: query.periodType,
            periodStart: { in: periods.map((p) => dayDate(p.start)) },
          },
          query.groupBy === 'owner' ? { ownerId: { not: null } } : { teamId: { not: null } },
        ],
      },
    });
    for (const g of goals) {
      const filters = (g.filters ?? {}) as { pipelineId?: string; dealType?: string };
      if ((filters.pipelineId ?? null) !== (query.pipelineId ?? null)) continue;
      if ((filters.dealType ?? null) !== (query.dealType ?? null)) continue;
      const start = g.periodStart.toISOString().slice(0, 10);
      let value: Decimal | null = g.targetValue;
      if (g.currency) {
        // D09: la meta en otra moneda se convierte con la tasa del inicio del período.
        const v = (await rateTable(tx, start)).value(g.targetValue, g.currency).value;
        value = v === null ? null : new Decimal(v.toString());
      }
      if (value === null) continue;
      const key = `${(g.ownerId ?? g.teamId) as string}|${start}`;
      out.set(key, (out.get(key) ?? new Decimal(0)).add(value));
    }
    return out;
  }

  /** Último ajuste de cada celda, por `grupo|inicio`; un ajuste quitado no se muestra. */
  private async currentAdjustments(
    tx: Tx,
    periodType: 'month' | 'quarter',
    periods: Period[],
    groupBy: ForecastQuery['groupBy'],
  ): Promise<Map<string, Adjusted>> {
    const rows = await tx.forecastAdjustment.findMany({
      where: {
        periodType,
        periodStart: { in: periods.map((p) => dayDate(p.start)) },
        ...(groupBy === 'owner' ? { ownerId: { not: null } } : { teamId: { not: null } }),
      },
      orderBy: { createdAt: 'desc' },
    });
    const latest = new Map<string, (typeof rows)[number]>();
    for (const r of rows) {
      const key = `${(r.ownerId ?? r.teamId) as string}|${r.periodStart.toISOString().slice(0, 10)}`;
      if (!latest.has(key)) latest.set(key, r);
    }
    const refs = await this.lookups.memberRefs(
      tx,
      [...latest.values()].map((r) => r.createdBy),
    );
    const out = new Map<string, Adjusted>();
    for (const [key, r] of latest) {
      if (r.amount === null) continue;
      out.set(key, {
        amount: r.amount.toFixed(2),
        comment: r.comment,
        by: { id: r.createdBy, name: refs.get(r.createdBy)?.name ?? '' },
        at: r.createdAt.toISOString(),
      });
    }
    return out;
  }

  private async context(tx: Tx, ctx: AccessContext) {
    const now = this.clock.now();
    const [org, prefs] = await Promise.all([
      tx.orgSettings.findFirstOrThrow({ select: { timezone: true } }),
      this.preferences.effective(tx, ctx.memberId),
    ]);
    const today = localDate(now, org.timezone);
    const filters: FilterContext = {
      memberId: ctx.memberId,
      now,
      timezone: prefs.timezone,
      today,
      fields: await this.fields.filterable(
        tx,
        'opportunity',
        this.access.has(ctx, 'fields.sensitive.view'),
      ),
    };
    return { timezone: org.timezone, today, filters };
  }

  private async names(
    tx: Tx,
    groupBy: ForecastQuery['groupBy'],
    ids: string[],
  ): Promise<Map<string, { id: string; name: string; active: boolean }>> {
    if (groupBy === 'owner') {
      const refs = await this.lookups.memberRefs(tx, ids);
      return new Map(
        [...refs.values()].map((m) => [m.id, { id: m.id, name: m.name, active: m.isActive }]),
      );
    }
    const teams = await tx.team.findMany({ where: { id: { in: ids } } });
    return new Map(teams.map((t) => [t.id, { id: t.id, name: t.name, active: t.isActive }]));
  }
}

export interface Period {
  start: string;
  end: string;
  label: string;
}

interface Cell {
  isPast: boolean;
  won: Decimal;
  commit: Decimal;
  weighted: Decimal;
  pipeline: Decimal;
  /** Período pasado con snapshot. */
  snapCommit?: Decimal;
  snapPipeline?: Decimal;
}

interface Adjusted {
  amount: string;
  comment: string;
  by: { id: string; name: string };
  at: string;
}

const emptyCell = (p: Period, today: string): Cell => ({
  isPast: p.end < today,
  won: new Decimal(0),
  commit: new Decimal(0),
  weighted: new Decimal(0),
  pipeline: new Decimal(0),
});

const toCell = (c: Cell) => ({
  won: c.won.toFixed(2),
  // Stock de un período pasado: del snapshot de su último día, o sin dato histórico (R-PER).
  commit: c.isPast ? (c.snapCommit?.toFixed(2) ?? null) : c.commit.toFixed(2),
  weighted: c.weighted.toFixed(2),
  pipeline: c.isPast ? (c.snapPipeline?.toFixed(2) ?? null) : c.pipeline.toFixed(2),
});

/**
 * Meses o trimestres desde el que contiene `from`. Los trimestres siguen el año fiscal (S09): el
 * primero empieza en `fiscalStartMonth`. La etiqueta es "AAAA-MM" o "AAAA-Qn" (año fiscal de inicio).
 */
export function buildPeriods(
  from: string,
  type: 'month' | 'quarter',
  count: number,
  fiscalStartMonth: number,
): Period[] {
  const [y, m] = from.split('-').map(Number) as [number, number];
  let year = y;
  let month = m;
  const span = type === 'month' ? 1 : 3;
  if (type === 'quarter') {
    const offset = (month - fiscalStartMonth + 12) % 12;
    month -= offset % 3;
    if (month < 1) {
      month += 12;
      year -= 1;
    }
  }
  const out: Period[] = [];
  for (let i = 0; i < count; i++) {
    const start = `${year}-${String(month).padStart(2, '0')}-01`;
    let nextMonth = month + span;
    let nextYear = year;
    if (nextMonth > 12) {
      nextMonth -= 12;
      nextYear += 1;
    }
    const next = `${nextYear}-${String(nextMonth).padStart(2, '0')}-01`;
    const fiscalYear = month >= fiscalStartMonth ? year : year - 1;
    const quarter = Math.floor(((month - fiscalStartMonth + 12) % 12) / 3) + 1;
    out.push({
      start,
      end: addDays(next, -1),
      label: type === 'month' ? start.slice(0, 7) : `${fiscalYear}-Q${quarter}`,
    });
    year = nextYear;
    month = nextMonth;
  }
  return out;
}

export type { RateTable };
