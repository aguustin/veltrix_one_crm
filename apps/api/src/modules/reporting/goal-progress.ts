import {
  GOAL_INDICATOR,
  GOAL_ON_TRACK_RATIO,
  type Drill,
  type GoalFilters,
  type GoalMetric,
  type GoalStatus,
  type ReportFilters,
} from '@crm/contracts';
import type { Goal } from '@crm/db';
import { daysBetween } from '@crm/shared';
import { ActivityMetrics } from './activity-metrics';
import { LeadMetrics, loadLeads } from './lead-metrics';
import { loadOpportunities, OpportunityMetrics, type OppRow } from './opportunity-metrics';
import { RenewalMetrics } from './renewal-metrics';
import type { ReportContext } from './report-context';

/** Arma el contexto de un cálculo con los filtros dados (el alcance lo pone quien llama). */
export type ContextFactory = (filters: ReportFilters) => Promise<ReportContext>;

export interface Slice {
  value: number | null;
  excluded: number;
  drill: Drill | null;
  /** K38 de importe ganado: K17 con los mismos filtros. */
  forecast: number | null;
  /** Oportunidades que suman (métricas de oportunidades). */
  records: OppRow[];
  opps: OpportunityMetrics | null;
}

const day = (d: Date) => d.toISOString().slice(0, 10);

/** Filtros del indicador base para un tramo del objetivo y una atribución (`R-ACC`, V08). */
export function filtersOf(
  goal: Pick<Goal, 'metric' | 'filters'>,
  from: string,
  to: string,
  who: { ownerId?: string; teamId?: string },
  locale: 'es' | 'en' = 'es',
): ReportFilters {
  const f = (goal.filters ?? {}) as GoalFilters;
  const opps = ['won_amount', 'won_count', 'new_opportunities'].includes(goal.metric);
  return {
    from,
    to,
    compare: 'none',
    groupBy: 'owner',
    locale,
    ...(who.ownerId ? { ownerId: who.ownerId } : {}),
    ...(who.teamId ? { teamId: who.teamId } : {}),
    ...(opps && f.pipelineId ? { pipelineId: f.pipelineId } : {}),
    ...(opps && f.dealType ? { dealType: f.dealType } : {}),
  };
}

/** Indicador base (K36) de la métrica sobre el contexto. */
export async function sliceOf(
  rc: ReportContext,
  metric: GoalMetric,
  filters: GoalFilters,
  withForecast: boolean,
): Promise<Slice> {
  const { current } = rc.periods;
  switch (metric) {
    case 'won_amount':
    case 'won_count':
    case 'new_opportunities': {
      const opps = new OpportunityMetrics(rc, await loadOpportunities(rc));
      const m =
        metric === 'won_amount' ? opps.k04() : metric === 'won_count' ? opps.k05() : opps.k10();
      const records = metric === 'new_opportunities' ? opps.created(current) : opps.won(current);
      return {
        value: m.value,
        excluded: m.excluded,
        drill: m.drill,
        forecast: withForecast && metric === 'won_amount' ? opps.k17().value : null,
        records,
        opps,
      };
    }
    case 'leads_converted': {
      const m = new LeadMetrics(rc, await loadLeads(rc)).k22();
      return {
        value: m.value,
        excluded: m.excluded,
        drill: m.drill,
        forecast: null,
        records: [],
        opps: null,
      };
    }
    case 'activities_completed': {
      const m = await new ActivityMetrics(rc).k26();
      // "Actividades completadas por tipo": el detalle de K26 trae la cantidad de cada tipo.
      const value = filters.activityType ? (m.detail[filters.activityType] ?? 0) : m.value;
      return { value, excluded: 0, drill: m.drill, forecast: null, records: [], opps: null };
    }
    case 'renewals_amount': {
      const m = await new RenewalMetrics(rc).k43();
      return {
        value: m.value,
        excluded: m.excluded,
        drill: m.drill,
        forecast: null,
        records: [],
        opps: null,
      };
    }
  }
}

export interface Progress {
  actual: number | null;
  expected: number | null;
  progress: number | null;
  status: GoalStatus | null;
  projection: number | null;
  excluded: number;
  drill: Drill | null;
  upcoming: boolean;
  records: OppRow[];
  /** Aporte de cada miembro (atribución `members`). */
  byMember: Map<string, number | null>;
}

/**
 * K36–K38 de un objetivo al día `asOf` (hoy, o el día de un snapshot). Atribución (V08): individual,
 * al miembro; de equipo, por el equipo del registro (`record_team`) o sumando lo de cada miembro
 * actual del equipo (`members`).
 */
export async function progressOf(
  goal: Goal,
  targetBase: number | null,
  asOf: string,
  members: string[],
  make: ContextFactory,
  opts: { forecast: boolean; locale?: 'es' | 'en' } = { forecast: true },
): Promise<Progress> {
  const start = day(goal.periodStart);
  const end = day(goal.periodEnd);
  const totalDays = daysBetween(start, end) + 1;
  const upcoming = asOf < start;
  const to = asOf < end ? asOf : end;
  const elapsed = upcoming ? 0 : Math.min(totalDays, daysBetween(start, to) + 1);
  const filters = (goal.filters ?? {}) as GoalFilters;
  const locale = opts.locale ?? 'es';

  const byMember = new Map<string, number | null>();
  let actual: number | null = 0;
  let excluded = 0;
  let forecast: number | null = null;
  let drill: Drill | null = null;
  const records: OppRow[] = [];
  if (upcoming) {
    actual = 0;
  } else {
    const who: { ownerId?: string; teamId?: string }[] = goal.ownerId
      ? [{ ownerId: goal.ownerId }]
      : goal.teamAttribution === 'record_team'
        ? [{ teamId: goal.teamId as string }]
        : members.map((m) => ({ ownerId: m }));
    // El período completo para K17; el acumulado (actual) es hasta `asOf`, igual que el listado.
    for (const w of who) {
      const rc = await make(filtersOf(goal, start, opts.forecast ? end : to, w, locale));
      const s = await sliceOf(rc, goal.metric, filters, opts.forecast);
      if (w.ownerId && goal.teamId) byMember.set(w.ownerId, s.value);
      if (s.value === null) actual = null;
      else if (actual !== null) actual += s.value;
      excluded += s.excluded;
      if (s.forecast !== null) forecast = (forecast ?? 0) + s.forecast;
      // El listado filtra por un solo responsable: con varios miembros no hay un listado equivalente.
      if (who.length === 1) drill = s.drill;
      records.push(...s.records);
    }
    if (who.length === 0) actual = 0;
  }

  const target = targetBase;
  const expected = target === null ? null : (target * elapsed) / totalDays;
  let status: GoalStatus | null = null;
  if (!upcoming && actual !== null && target !== null && expected !== null) {
    status =
      actual >= target
        ? 'achieved'
        : actual >= GOAL_ON_TRACK_RATIO * expected
          ? 'on_track'
          : 'at_risk';
  }
  // K38: importe ganado con K17; cantidades (y renovaciones), lineal sobre lo transcurrido.
  let projection: number | null = null;
  if (!upcoming && actual !== null) {
    projection =
      goal.metric === 'won_amount'
        ? forecast
        : elapsed > 0
          ? Math.round(((actual * totalDays) / elapsed) * 100) / 100
          : null;
  }
  return {
    actual,
    expected: expected === null ? null : Math.round(expected * 100) / 100,
    progress: actual !== null && target ? actual / target : null,
    status,
    projection,
    excluded,
    drill,
    upcoming,
    records,
    byMember,
  };
}

export const indicatorOf = (metric: GoalMetric) => GOAL_INDICATOR[metric];
