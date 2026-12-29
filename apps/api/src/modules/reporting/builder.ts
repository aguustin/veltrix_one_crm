import {
  BUILDER_INDICATORS,
  BUILDER_MAX_ROWS,
  type BuilderDefinition,
  type BuilderDimension,
  type BuilderIndicator,
  type Metric,
  type ReportBlock,
  type ReportFilters,
  type ReportRow,
  type ReportSeries,
  type ReportTable,
} from '@crm/contracts';
import { DealType } from '@crm/contracts';
import { ActivityMetrics } from './activity-metrics';
import type { Labels } from './labels';
import { LeadMetrics, loadLeads, type LeadRow } from './lead-metrics';
import { loadOpportunities, OpportunityMetrics, type OppRow } from './opportunity-metrics';
import { buckets, buildPeriods } from './period';
import { ProposalMetrics } from './proposal-metrics';
import { RenewalMetrics } from './renewal-metrics';
import type { ReportContext } from './report-context';

type Patch = Partial<
  Pick<ReportFilters, 'ownerId' | 'teamId' | 'pipelineId' | 'dealType' | 'sourceId'>
>;
interface Value {
  id: string;
  label: string | null;
  inactive: boolean;
  patch: Patch;
}

/**
 * Constructor acotado (E12, R21): un indicador del catálogo calculado por las clases de
 * `*-metrics.ts`, sin fórmulas propias. Cada agrupación es un filtro común (`R-FIL`), la etapa
 * (K01–K03) o el tiempo (semanas hasta 13, si no meses).
 */
export class Builder {
  private opps: OppRow[] | null = null;
  private leads: LeadRow[] | null = null;

  constructor(
    private readonly rc: ReportContext,
    private readonly labels: Labels,
  ) {}

  async run(def: BuilderDefinition): Promise<ReportBlock> {
    const base: Patch = def.filters;
    const total = await this.metric(def.indicator, base);
    const dims = def.dimensions;
    const time = dims.includes('time');
    const groupDims = dims.filter((d) => d !== 'time');
    const tables: ReportTable[] = [];
    const series: ReportSeries[] = [];

    if (groupDims.length === 0 && !time) {
      return { id: 'builder', metrics: [total], tables, series };
    }
    const first = groupDims[0];
    const second = groupDims[1];
    const firstValues = first ? await this.values(first, base) : [null];
    const rows: ReportRow[] = [];
    let truncated = false;

    if (time) {
      // Una serie por valor de la agrupación (o una sola), una columna por tramo.
      const ranges = buckets(this.rc.periods.current, this.rc.weekStart);
      const out: ReportSeries['series'] = [];
      for (const v of firstValues) {
        if (out.length >= BUILDER_MAX_ROWS) {
          truncated = true;
          break;
        }
        const values: number[] = [];
        let any = false;
        for (const r of ranges) {
          const m = await this.metric(def.indicator, { ...base, ...(v?.patch ?? {}) }, r);
          if (m.value) any = true;
          values.push(m.value ?? 0);
        }
        if (v && !any) continue;
        out.push({ id: v?.id ?? 'total', label: v?.label ?? null, values });
      }
      series.push({
        id: 'builder',
        unit: total.unit,
        buckets: ranges.map((r) => ({ from: r.from, to: r.to })),
        series: out,
      });
    } else if (first === 'stage') {
      const stages = await this.byStage(def.indicator, base);
      for (const [stageId, value] of stages) {
        rows.push(
          this.row(stageId, this.labels.stageLabel(stageId, !base.pipelineId), false, total, value),
        );
      }
    } else {
      for (const v of firstValues as Value[]) {
        if (second) {
          const inner =
            second === 'stage'
              ? [...(await this.byStage(def.indicator, { ...base, ...v.patch }))].map(
                  ([id, value]) => ({
                    id,
                    label: this.labels.stageLabel(id, !base.pipelineId && !v.patch.pipelineId),
                    value,
                  }),
                )
              : await Promise.all(
                  (await this.values(second, { ...base, ...v.patch })).map(async (w) => ({
                    id: w.id,
                    label: w.label,
                    value: (await this.metric(def.indicator, { ...base, ...v.patch, ...w.patch }))
                      .value,
                  })),
                );
          for (const w of inner) {
            if (!w.value) continue;
            if (rows.length >= BUILDER_MAX_ROWS) {
              truncated = true;
              break;
            }
            rows.push(
              this.row(
                `${v.id}:${w.id}`,
                `${v.label ?? '—'} · ${w.label ?? '—'}`,
                v.inactive,
                total,
                w.value,
              ),
            );
          }
        } else {
          const m = await this.metric(def.indicator, { ...base, ...v.patch });
          if (!m.value) continue;
          if (rows.length >= BUILDER_MAX_ROWS) {
            truncated = true;
            break;
          }
          rows.push({
            ...this.row(v.id, v.label, v.inactive, total, m.value),
            drill: m.drill ? { [total.key]: m.drill } : {},
          });
        }
      }
    }
    if (!time) {
      tables.push({
        id: truncated ? 'builder_truncated' : 'builder',
        columns: [{ key: total.key, unit: total.unit }],
        rows,
      });
    } else if (truncated) {
      tables.push({ id: 'builder_truncated', columns: [], rows: [] });
    }
    return { id: 'builder', metrics: [total], tables, series };
  }

  private row(
    id: string,
    label: string | null,
    inactive: boolean,
    total: Metric,
    value: number | null,
  ): ReportRow {
    return { id, label, inactive, cells: { [total.key]: value }, drill: {} };
  }

  // ── Cálculo ──────────────────────────────────────────────────
  private derive(patch: Patch, range?: { from: string; to: string }): ReportContext {
    const filters: ReportFilters = {
      ...this.rc.filters,
      ...patch,
      ...(range ? { from: range.from, to: range.to, compare: 'none' as const } : {}),
    };
    return {
      ...this.rc,
      filters,
      periods: range
        ? buildPeriods(filters, this.rc.periods.timezone, this.rc.periods.now)
        : this.rc.periods,
    };
  }

  private async oppRows(): Promise<OppRow[]> {
    // Sin filtros de pipeline ni tipo: se aplican en memoria por cada agrupación.
    this.opps ??= await loadOpportunities({
      ...this.rc,
      filters: { ...this.rc.filters, pipelineId: undefined, dealType: undefined } as ReportFilters,
    });
    return this.opps;
  }

  private async leadRows(): Promise<LeadRow[]> {
    this.leads ??= await loadLeads({
      ...this.rc,
      filters: {
        ...this.rc.filters,
        ownerId: undefined,
        teamId: undefined,
        sourceId: undefined,
      } as ReportFilters,
    });
    return this.leads;
  }

  private async oppMetrics(rc: ReportContext): Promise<OpportunityMetrics> {
    const f = rc.filters;
    const rows = (await this.oppRows()).filter(
      (o) =>
        (!f.pipelineId || o.pipelineId === f.pipelineId) &&
        (!f.dealType || o.dealType === f.dealType),
    );
    return new OpportunityMetrics(rc, rows);
  }

  async metric(
    key: BuilderIndicator,
    patch: Patch,
    range?: { from: string; to: string },
  ): Promise<Metric> {
    const rc = this.derive(patch, range);
    const family = BUILDER_INDICATORS[key].family;
    if (family === 'opportunities' || family === 'created') {
      const o = await this.oppMetrics(rc);
      const fn = {
        K01: () => o.k01(),
        K02: () => o.k02(),
        K03: () => o.k03(),
        K04: () => o.k04(),
        K05: () => o.k05(),
        K06: () => o.k06(),
        K07: () => o.k07(),
        K07b: () => o.k07b(),
        K08: () => o.k08(),
        K09: () => o.k09(),
        K10: () => o.k10(),
        K11: () => o.k11(),
        K12: () => o.k12(),
        K13: () => o.k13(),
        K16: () => o.k16(),
        K17: () => o.k17(),
        K18: () => o.k18(),
      }[key as 'K01'];
      return fn();
    }
    if (family === 'leads') {
      const f = rc.filters;
      const rows = (await this.leadRows()).filter(
        (l) =>
          (!f.ownerId || l.ownerId === f.ownerId) &&
          (!f.teamId || l.teamId === f.teamId) &&
          (!f.sourceId || l.sourceId === f.sourceId),
      );
      const l = new LeadMetrics(rc, rows);
      return {
        K19: () => l.k19(),
        K20: () => l.k20(),
        K21: () => l.k21(),
        K22: () => l.k22(),
        K23: () => l.k23(),
        K24: () => l.k24(),
        K25: () => l.k25(),
      }[key as 'K19']();
    }
    if (family === 'activities' || family === 'customers') {
      const a = new ActivityMetrics(rc);
      return { K26: () => a.k26(), K27: () => a.k27(), K29: () => a.k29(), K30: () => a.k30() }[
        key as 'K26'
      ]();
    }
    if (family === 'proposals') {
      const p = new ProposalMetrics(rc);
      return { K31: () => p.k31(), K32: () => p.k32(), K33: () => p.k33(), K35: () => p.k35() }[
        key as 'K31'
      ]();
    }
    const r = new RenewalMetrics(rc);
    return {
      K39: () => r.k39(),
      K40: () => r.k40(),
      K41: () => r.k41(),
      K41b: () => r.k41b(),
      K43: () => r.k43(),
    }[key as 'K39']();
  }

  /** K01–K03 por etapa, del mismo stock que el total (en vivo o del snapshot). */
  private async byStage(key: BuilderIndicator, patch: Patch): Promise<Map<string, number>> {
    const rc = this.derive(patch);
    const o = await this.oppMetrics(rc);
    const stock = await o.stockAt(rc.periods.stockDay);
    const out = new Map<string, number>();
    if (!stock) return out;
    await this.labels.load({});
    for (const [stageId, s] of stock.byStage) {
      const v = key === 'K02' ? s.count : key === 'K03' ? s.weighted : s.amount;
      if (v) out.set(stageId, Math.round(v * 100) / 100);
    }
    return out;
  }

  /** Valores de una agrupación (para las tablas de tiempos). */
  dimensionValues(dim: BuilderDimension, base: Patch): Promise<Value[]> {
    return this.values(dim, base);
  }

  /** Valores de una agrupación dentro del alcance de quien consulta; los fijados por filtro, solos. */
  private async values(dim: BuilderDimension, base: Patch): Promise<Value[]> {
    const tx = this.rc.tx;
    const ctx = this.rc.ctx;
    const scope = ctx?.permissions['reports.view'].scope ?? 'org';
    switch (dim) {
      case 'owner': {
        const ids = base.ownerId
          ? [base.ownerId]
          : scope === 'org'
            ? (await tx.member.findMany({ select: { id: true } })).map((m) => m.id)
            : [
                ...new Set([
                  ctx?.memberId ?? '',
                  ...(scope === 'team' ? (ctx?.supervisedMemberIds ?? []) : []),
                ]),
              ];
        await this.labels.load({ members: ids });
        return ids.map((id) => {
          const m = this.labels.member(id);
          return {
            id,
            label: m?.name ?? null,
            inactive: m ? !m.active : true,
            patch: { ownerId: id },
          };
        });
      }
      case 'team': {
        const ids = base.teamId
          ? [base.teamId]
          : scope === 'org'
            ? (await tx.team.findMany({ select: { id: true } })).map((t) => t.id)
            : [...(ctx?.teamIds ?? [])];
        await this.labels.load({ teams: ids });
        return ids.map((id) => {
          const t = this.labels.team(id);
          return {
            id,
            label: t?.name ?? null,
            inactive: t ? !t.active : true,
            patch: { teamId: id },
          };
        });
      }
      case 'pipeline': {
        const rows = await tx.pipeline.findMany({
          where: base.pipelineId ? { id: base.pipelineId } : {},
          orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { sort: 'asc' }],
          select: { id: true, archivedAt: true },
        });
        await this.labels.load({});
        return rows.map((p) => ({
          id: p.id,
          label: this.labels.pipeline(p.id)?.name ?? null,
          inactive: p.archivedAt !== null,
          patch: { pipelineId: p.id },
        }));
      }
      case 'dealType':
        return (base.dealType ? [base.dealType] : DealType.options).map((d) => ({
          id: d,
          label: d,
          inactive: false,
          patch: { dealType: d },
        }));
      case 'source': {
        const rows = await tx.listValue.findMany({
          where: { listKey: 'lead_source', ...(base.sourceId ? { id: base.sourceId } : {}) },
          orderBy: { sort: 'asc' },
          select: { id: true, isActive: true },
        });
        await this.labels.load({ values: rows.map((r) => r.id) });
        return rows.map((r) => ({
          id: r.id,
          label: this.labels.value(r.id),
          inactive: !r.isActive,
          patch: { sourceId: r.id },
        }));
      }
      default:
        return [];
    }
  }
}
