import { Inject, Injectable } from '@nestjs/common';
import type {
  Forecast,
  ForecastQuery,
  PipelineSummary,
  PipelineSummaryQuery,
} from '@crm/contracts';
import { Prisma } from '@crm/db';
import { addDays, localDate, startOfDay, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import type { Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import type { AccessContext } from '../access/access.service';
import { invalid } from '../customers/party-writer';
import { LookupsService } from '../customization/lookups.service';
import { PreferencesService } from '../settings/preferences.service';
import { SearchService } from '../search/search.service';
import { dayDate, rateTable, totals, type RateTable } from './money';
import { OpportunityAccess } from './opportunity-access';
import { opportunityWhere, type FilterContext } from './opportunity-filters';
import { probabilityOf } from './opportunity-reader';

const Decimal = Prisma.Decimal;
type Decimal = Prisma.Decimal;
type Where = Prisma.OpportunityWhereInput;
const MAX_PERIOD_DAYS = 731;

/** Mediana (V02): la medida principal de los tiempos. */
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] as number)
    : Math.round(((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2);
}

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
    private readonly preferences: PreferencesService,
    private readonly search: SearchService,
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
      const byOpportunity = new Map<string, typeof history>();
      for (const h of history) {
        byOpportunity.set(h.opportunityId, [...(byOpportunity.get(h.opportunityId) ?? []), h]);
      }
      const sortOf = new Map(stages.map((s) => [s.id, s]));
      const inPeriod = (d: Date) => d >= start && d < end;
      return {
        baseCurrency: rates.baseCurrency,
        stages: stages
          .filter((s) => s.category === 'open' && !s.archivedAt)
          .map((stage) => {
            // K15: entradas a la etapa en el período y, de ésas, las que avanzaron después.
            let entered = 0;
            let advanced = 0;
            for (const rows of byOpportunity.values()) {
              rows.forEach((h, i) => {
                if (h.toStageId !== stage.id || !inPeriod(h.changedAt)) return;
                entered += 1;
                const later = rows.slice(i + 1).some((n) => {
                  const next = sortOf.get(n.toStageId);
                  return (
                    next !== undefined &&
                    (next.category === 'won' ||
                      (next.category === 'open' && next.sort > stage.sort))
                  );
                });
                if (later) advanced += 1;
              });
            }
            // K14: cada salida de la etapa en el período es una permanencia.
            const stays = history
              .filter(
                (h) =>
                  h.fromStageId === stage.id &&
                  inPeriod(h.changedAt) &&
                  h.secondsInPreviousStage !== null,
              )
              .map((h) => h.secondsInPreviousStage as number);
            return {
              stageId: stage.id,
              totals: totals(
                open
                  .filter((o) => o.stageId === stage.id)
                  .map((o) => ({ ...o, probability: probabilityOf(o) })),
                rates,
              ),
              entered,
              advanced,
              medianSeconds: median(stays),
              averageSeconds:
                stays.length > 0
                  ? Math.round(stays.reduce((a, b) => a + b, 0) / stays.length)
                  : null,
              stays: stays.length,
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
        if (o.amountBase === null) {
          excluded.withoutRate += 1;
          continue;
        }
        const cell = cellsOf(groupOf(o.ownerAtCloseId, o.teamAtCloseId))[i] as Cell;
        cell.won = cell.won.add(o.amountBase);
        cell.weighted = cell.weighted.add(o.amountBase);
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

      const keys = [...cells.keys()];
      const names = await this.names(tx, query.groupBy, keys.filter(Boolean));
      const rows = keys
        .map((key) => ({
          group: key ? (names.get(key) ?? { id: key, name: '', active: false }) : null,
          cells: (cells.get(key) as Cell[]).map(toCell),
        }))
        .sort((a, b) => (a.group?.name ?? '￿').localeCompare(b.group?.name ?? '￿'));
      const sum = periods.map((p, i) => {
        const total = emptyCell(p, today);
        for (const list of cells.values()) {
          const c = list[i] as Cell;
          total.won = total.won.add(c.won);
          total.commit = total.commit.add(c.commit);
          total.weighted = total.weighted.add(c.weighted);
          total.pipeline = total.pipeline.add(c.pipeline);
        }
        return toCell(total);
      });
      return {
        baseCurrency: rates.baseCurrency,
        periods: periods.map((p) => ({ ...p, isPast: p.end < today })),
        rows,
        totals: sum,
        excluded,
        staleRate,
      };
    });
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
  // Stock de un período pasado: sin snapshots todavía no hay dato histórico (R-PER).
  commit: c.isPast ? null : c.commit.toFixed(2),
  weighted: c.weighted.toFixed(2),
  pipeline: c.isPast ? null : c.pipeline.toFixed(2),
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
