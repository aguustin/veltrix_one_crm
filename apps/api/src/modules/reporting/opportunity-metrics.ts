import type { Drill, Metric } from '@crm/contracts';
import { Prisma, type DealType } from '@crm/db';
import { daysBetween, localDate } from '@crm/shared';
import { closedBase } from '../sales/money';
import { probabilityOf } from '../sales/opportunity-reader';
import { median } from '../sales/stage-flow';
import { metric, notFilterable, ratio, unsupported } from './metric';
import type { Range } from './period';
import { between, drill, empty, eq, type ReportContext } from './report-context';

type Decimal = Prisma.Decimal;

const SELECT = {
  id: true,
  name: true,
  status: true,
  amount: true,
  currency: true,
  amountBase: true,
  probabilityOverride: true,
  pipelineId: true,
  stageId: true,
  dealType: true,
  ownerId: true,
  teamId: true,
  ownerAtCloseId: true,
  teamAtCloseId: true,
  closedAt: true,
  createdAt: true,
  expectedCloseDate: true,
  stageEnteredAt: true,
  isStalled: true,
  nextActivityAt: true,
  lostReasonId: true,
  sourceId: true,
  stage: { select: { probability: true, isCommit: true, sort: true, category: true } },
} satisfies Prisma.OpportunitySelect;
export type OppRow = Prisma.OpportunityGetPayload<{ select: typeof SELECT }>;

/** Abiertas y las cerradas o creadas desde el inicio del período comparado. */
export async function loadOpportunities(rc: ReportContext): Promise<OppRow[]> {
  const { current, compare } = rc.periods;
  const since = compare && compare.start < current.start ? compare.start : current.start;
  const rows = await rc.tx.opportunity.findMany({
    where: {
      AND: [
        rc.where.opportunity,
        ...(rc.filters.pipelineId ? [{ pipelineId: rc.filters.pipelineId }] : []),
        ...(rc.filters.dealType ? [{ dealType: rc.filters.dealType as DealType }] : []),
        { OR: [{ status: 'open' }, { closedAt: { gte: since } }, { createdAt: { gte: since } }] },
      ],
    },
    select: SELECT,
  });
  // E13 (D09 P2): con la política "tasa vigente", las cerradas se valúan a la tasa de hoy.
  if (rc.rates.closedPolicy === 'close') return rows;
  return rows.map((r) =>
    r.status === 'open' ? r : { ...r, amountBase: closedBase(r, rc.rates) },
  );
}

export interface Stock {
  count: number;
  amount: number;
  weighted: number;
  stalledCount: number;
  stalledAmount: number;
  withoutAmount: number;
  withoutRate: number;
  missingCurrencies: string[];
  staleRate: boolean;
  byStage: Map<string, { count: number; amount: number; weighted: number }>;
}

const emptyStock = (): Stock => ({
  count: 0,
  amount: 0,
  weighted: 0,
  stalledCount: 0,
  stalledAmount: 0,
  withoutAmount: 0,
  withoutRate: 0,
  missingCurrencies: [],
  staleRate: false,
  byStage: new Map(),
});

function addToStage(
  stock: Stock,
  stageId: string,
  count: number,
  amount: number,
  weighted: number,
) {
  const s = stock.byStage.get(stageId) ?? { count: 0, amount: 0, weighted: 0 };
  s.count += count;
  s.amount += amount;
  s.weighted += weighted;
  stock.byStage.set(stageId, s);
}

/** Stock de una fecha pasada desde el snapshot de ese día; null = sin dato histórico (`R-PER`). */
export async function snapshotStock(rc: ReportContext, day: string): Promise<Stock | null> {
  const date = new Date(`${day}T00:00:00Z`);
  const taken = await rc.tx.pipelineSnapshotRun.findFirst({ where: { snapshotDate: date } });
  if (!taken) return null;
  const f = rc.filters;
  const rows = await rc.tx.pipelineSnapshot.findMany({
    where: {
      AND: [
        rc.where.snapshot,
        { snapshotDate: date },
        ...(f.pipelineId ? [{ pipelineId: f.pipelineId }] : []),
        ...(f.dealType ? [{ dealType: f.dealType as DealType }] : []),
        ...(f.ownerId ? [{ ownerId: f.ownerId }] : []),
        ...(f.teamId ? [{ teamId: f.teamId }] : []),
      ],
    },
  });
  const stock = emptyStock();
  for (const r of rows) {
    const amount = Number(r.amountBase);
    const weighted = Number(r.weightedBase);
    stock.count += r.openCount;
    stock.amount += amount;
    stock.weighted += weighted;
    stock.stalledCount += r.stalledCount;
    stock.stalledAmount += Number(r.stalledAmountBase);
    stock.withoutAmount += r.withoutAmount;
    stock.withoutRate += r.withoutRate;
    addToStage(stock, r.stageId, r.openCount, amount, weighted);
  }
  return stock;
}

/** Cálculo de K01–K18 sobre las oportunidades cargadas (docs/indicadores.md §3.1). */
export class OpportunityMetrics {
  private liveStock: Stock | null = null;
  private readonly stockCache = new Map<string, Promise<Stock | null>>();

  constructor(
    private readonly rc: ReportContext,
    readonly rows: OppRow[],
  ) {}

  // ── Conjuntos base (R-SET) con la atribución de R-ACC ────────
  private byCurrent = (o: OppRow) =>
    (!this.rc.filters.ownerId || o.ownerId === this.rc.filters.ownerId) &&
    (!this.rc.filters.teamId || o.teamId === this.rc.filters.teamId);
  /** V01: los cierres se atribuyen a quien los tenía al cerrar. */
  private byClose = (o: OppRow) =>
    (!this.rc.filters.ownerId || (o.ownerAtCloseId ?? o.ownerId) === this.rc.filters.ownerId) &&
    (!this.rc.filters.teamId || o.teamAtCloseId === this.rc.filters.teamId);
  private inRange = (d: Date | null, r: Range) => d !== null && d >= r.start && d < r.end;

  open(): OppRow[] {
    return this.rows.filter((o) => o.status === 'open' && this.byCurrent(o));
  }
  won(r: Range): OppRow[] {
    return this.rows.filter(
      (o) => o.status === 'won' && this.inRange(o.closedAt, r) && this.byClose(o),
    );
  }
  lost(r: Range): OppRow[] {
    return this.rows.filter(
      (o) => o.status === 'lost' && this.inRange(o.closedAt, r) && this.byClose(o),
    );
  }
  /** `sourceId` sólo filtra las creadas (K10, K11). */
  created(r: Range): OppRow[] {
    const source = this.rc.filters.sourceId;
    return this.rows.filter(
      (o) =>
        this.inRange(o.createdAt, r) && this.byCurrent(o) && (!source || o.sourceId === source),
    );
  }

  /** Valor actual en base: abiertas a la tasa de hoy; cerradas, congelado (K10). */
  value(o: OppRow): number | null {
    if (o.status === 'open') {
      const v = this.rc.rates.value(o.amount, o.currency).value;
      return v === null ? null : Number(v);
    }
    return o.amount === null || o.amountBase === null ? null : Number(o.amountBase);
  }

  live(): Stock {
    if (this.liveStock) return this.liveStock;
    const stock = emptyStock();
    const missing = new Set<string>();
    for (const o of this.open()) {
      stock.count += 1;
      if (o.isStalled) stock.stalledCount += 1;
      if (o.amount === null) {
        stock.withoutAmount += 1;
        addToStage(stock, o.stageId, 1, 0, 0);
        continue;
      }
      const v = this.rc.rates.value(o.amount, o.currency);
      if (v.value === null) {
        stock.withoutRate += 1;
        if (o.currency) missing.add(o.currency);
        addToStage(stock, o.stageId, 1, 0, 0);
        continue;
      }
      stock.staleRate ||= v.staleRate;
      const amount = Number(v.value);
      const weighted = (amount * probabilityOf(o)) / 100;
      stock.amount += amount;
      stock.weighted += weighted;
      if (o.isStalled) stock.stalledAmount += amount;
      addToStage(stock, o.stageId, 1, amount, weighted);
    }
    stock.missingCurrencies = [...missing];
    this.liveStock = stock;
    return stock;
  }

  /** Stock a la fecha de corte: en vivo o desde el snapshot. */
  stockAt(day: string | null): Promise<Stock | null> {
    if (day === null) return Promise.resolve(this.live());
    let found = this.stockCache.get(day);
    if (!found) {
      found = snapshotStock(this.rc, day);
      this.stockCache.set(day, found);
    }
    return found;
  }

  private openDrill(tab = 'open'): Drill {
    return drill(this.rc, '/opportunities', tab, []);
  }
  private excludedOpenDrill(stock: Stock): Drill | null {
    if (stock.withoutAmount > 0) return drill(this.rc, '/opportunities', 'open', [empty('amount')]);
    if (stock.missingCurrencies.length > 0)
      return drill(this.rc, '/opportunities', 'open', [eq('currency', stock.missingCurrencies)]);
    return null;
  }
  private closedDrill(tab: 'won' | 'lost', r: Range) {
    return drill(this.rc, '/opportunities', tab, between('closedAt', r));
  }

  // ── Stock: K01, K02, K03, K12 ────────────────────────────────
  private async stockMetric(
    key: 'K01' | 'K02' | 'K03' | 'K12',
    pick: (s: Stock) => number,
    unit: 'amount' | 'count',
  ): Promise<Metric> {
    if (unsupported(this.rc.filters, 'opportunities')) return notFilterable(key, unit, 'up');
    const { stockDay, compareStockDay, compare } = this.rc.periods;
    const stock = await this.stockAt(stockDay);
    const previous = compare ? await this.stockAt(compareStockDay) : undefined;
    const notes: Metric['notes'] = [];
    if (!stock) notes.push('no_history');
    if (compare && !previous) notes.push('no_comparable');
    if (stock?.staleRate) notes.push('stale_rate');
    const excluded = key === 'K02' || !stock ? 0 : stock.withoutAmount + stock.withoutRate;
    return metric(key, unit, key === 'K12' ? 'down' : 'up', {
      value: stock ? pick(stock) : null,
      ...(compare ? { previous: previous ? pick(previous) : null } : {}),
      notes,
      excluded,
      excludedDrill: stock && stockDay === null ? this.excludedOpenDrill(stock) : null,
      drill: stockDay === null ? this.openDrill(key === 'K12' ? 'stalled' : 'open') : null,
      detail: key === 'K12' && stock ? { amount: Math.round(stock.stalledAmount * 100) / 100 } : {},
    });
  }
  k01 = () => this.stockMetric('K01', (s) => s.amount, 'amount');
  k02 = () => this.stockMetric('K02', (s) => s.count, 'count');
  k03 = () => this.stockMetric('K03', (s) => s.weighted, 'amount');
  k12 = () => this.stockMetric('K12', (s) => s.stalledCount, 'count');

  // ── Flujo de cierres: K04–K09 ────────────────────────────────
  /** Suma congelada al cierre: sin importe o sin tasa al cerrar, fuera de la suma (`I-AMT`). */
  private closedSum(rows: OppRow[]) {
    let sum = 0;
    let withAmount = 0;
    let excluded = 0;
    for (const o of rows) {
      if (o.amount === null || o.amountBase === null) {
        excluded += 1;
        continue;
      }
      sum += Number(o.amountBase);
      withAmount += 1;
    }
    return { sum, withAmount, excluded };
  }

  private flow(
    key: string,
    unit: Metric['unit'],
    direction: Metric['direction'],
    compute: (r: Range) => {
      value: number | null;
      sample?: number | null;
      excluded?: number;
      detail?: Record<string, number | null>;
      notes?: Metric['notes'];
    },
    drillOf: (r: Range) => Drill | null,
    excludedDrillOf?: (r: Range) => Drill | null,
    family: 'opportunities' | 'created' = 'opportunities',
  ): Metric {
    if (unsupported(this.rc.filters, family)) return notFilterable(key, unit, direction);
    const { current, compare } = this.rc.periods;
    const now = compute(current);
    const before = compare ? compute(compare) : undefined;
    return metric(key, unit, direction, {
      ...now,
      ...(before ? { previous: before.value } : {}),
      drill: drillOf(current),
      excludedDrill: excludedDrillOf?.(current) ?? null,
    });
  }

  k04 = () =>
    this.flow(
      'K04',
      'amount',
      'up',
      (r) => {
        const s = this.closedSum(this.won(r));
        return { value: s.sum, excluded: s.excluded };
      },
      (r) => this.closedDrill('won', r),
      (r) => drill(this.rc, '/opportunities', 'won', [...between('closedAt', r), empty('amount')]),
    );
  k05 = () =>
    this.flow(
      'K05',
      'count',
      'up',
      (r) => ({ value: this.won(r).length }),
      (r) => this.closedDrill('won', r),
    );
  k06 = () =>
    this.flow(
      'K06',
      'count',
      'down',
      (r) => {
        const rows = this.lost(r);
        return { value: rows.length, detail: { amount: this.closedSum(rows).sum } };
      },
      (r) => this.closedDrill('lost', r),
    );
  k07 = () =>
    this.flow(
      'K07',
      'rate',
      'up',
      (r) => {
        const won = this.won(r).length;
        const den = won + this.lost(r).length;
        return { value: ratio(won, den), sample: den, notes: den === 0 ? ['no_closures'] : [] };
      },
      (r) => drill(this.rc, '/opportunities', 'all', between('closedAt', r)),
    );
  k07b = () =>
    this.flow(
      'K07b',
      'rate',
      'up',
      (r) => {
        const won = this.closedSum(this.won(r));
        const lost = this.closedSum(this.lost(r));
        const den = won.sum + lost.sum;
        return {
          value: den > 0 ? won.sum / den : null,
          sample: won.withAmount + lost.withAmount,
          excluded: won.excluded + lost.excluded,
          notes: won.withAmount + lost.withAmount === 0 ? ['no_closures'] : [],
        };
      },
      (r) => drill(this.rc, '/opportunities', 'all', between('closedAt', r)),
    );
  k08 = () =>
    this.flow(
      'K08',
      'amount',
      'up',
      (r) => {
        const s = this.closedSum(this.won(r));
        return { value: ratio(s.sum, s.withAmount), sample: s.withAmount, excluded: s.excluded };
      },
      (r) => this.closedDrill('won', r),
    );
  /** K09: días corridos de creación a cierre ganado, en la zona de la organización. */
  k09 = () =>
    this.flow(
      'K09',
      'days',
      'down',
      (r) => {
        const tz = this.rc.periods.timezone;
        const days = this.won(r).map((o) =>
          daysBetween(localDate(o.createdAt, tz), localDate(o.closedAt as Date, tz)),
        );
        return {
          value: median(days),
          sample: days.length,
          detail: {
            average: days.length ? Math.round(days.reduce((a, b) => a + b, 0) / days.length) : null,
          },
        };
      },
      (r) => this.closedDrill('won', r),
    );

  // ── Creadas: K10, K11 ────────────────────────────────────────
  k10 = () =>
    this.flow(
      'K10',
      'count',
      'up',
      (r) => {
        const rows = this.created(r);
        let amount = 0;
        let excluded = 0;
        for (const o of rows) {
          const v = this.value(o);
          if (v === null) excluded += 1;
          else amount += v;
        }
        return { value: rows.length, excluded, detail: { amount: Math.round(amount * 100) / 100 } };
      },
      (r) => drill(this.rc, '/opportunities', 'all', between('createdAt', r)),
      (r) => drill(this.rc, '/opportunities', 'all', [...between('createdAt', r), empty('amount')]),
      'created',
    );
  k11 = () =>
    this.flow(
      'K11',
      'rate',
      'up',
      (r) => {
        const rows = this.created(r);
        const won = rows.filter((o) => o.status === 'won').length;
        const open = rows.filter((o) => o.status === 'open').length;
        return {
          value: ratio(won, rows.length),
          sample: rows.length,
          detail: { openShare: ratio(open, rows.length) },
        };
      },
      (r) => drill(this.rc, '/opportunities', 'all', between('createdAt', r)),
      undefined,
      'created',
    );

  // ── En vivo: K13, K18 ────────────────────────────────────────
  k13(): Metric {
    if (unsupported(this.rc.filters, 'opportunities')) return notFilterable('K13', 'count', 'down');
    const open = this.open();
    const now = this.rc.periods.now;
    return metric('K13', 'count', 'down', {
      value: open.filter((o) => o.nextActivityAt === null).length,
      notes: ['live'],
      drill: this.openDrill('no_next_activity'),
      detail: {
        overdue: open.filter((o) => o.nextActivityAt !== null && o.nextActivityAt < now).length,
      },
    });
  }
  k18(): Metric {
    if (unsupported(this.rc.filters, 'opportunities')) return notFilterable('K18', 'count', 'down');
    const today = new Date(`${this.rc.periods.today}T00:00:00Z`);
    const rows = this.open().filter(
      (o) => o.expectedCloseDate !== null && o.expectedCloseDate < today,
    );
    const amount = rows.reduce((a, o) => a + (this.value(o) ?? 0), 0);
    return metric('K18', 'count', 'down', {
      value: rows.length,
      notes: ['live'],
      drill: drill(this.rc, '/opportunities', 'open', [
        { field: 'expectedCloseDate', op: 'on_or_before', value: this.yesterday() },
      ]),
      detail: { amount: Math.round(amount * 100) / 100 },
    });
  }
  private yesterday(): string {
    const d = new Date(`${this.rc.periods.today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  }

  // ── Pronóstico: K16, K17 ─────────────────────────────────────
  /** Abiertas con cierre estimado en `[from, to]` (`I-DATE`: sin fecha, fuera). */
  private closing(from: string, to: string, commitOnly: boolean) {
    let amount = 0;
    let weighted = 0;
    let excluded = 0;
    for (const o of this.open()) {
      if (commitOnly && !o.stage.isCommit) continue;
      if (!o.expectedCloseDate) continue;
      const day = o.expectedCloseDate.toISOString().slice(0, 10);
      if (day < from || day > to) continue;
      const v = this.value(o);
      if (v === null) {
        excluded += 1;
        continue;
      }
      amount += v;
      weighted += (v * probabilityOf(o)) / 100;
    }
    return { amount, weighted, excluded };
  }
  k16(): Metric {
    if (unsupported(this.rc.filters, 'opportunities')) return notFilterable('K16', 'amount', 'up');
    const { current, stockDay } = this.rc.periods;
    // Las abiertas de una fecha pasada no guardan su cierre estimado: sin dato histórico.
    if (stockDay !== null)
      return metric('K16', 'amount', 'up', { value: null, notes: ['no_history'] });
    const c = this.closing(current.from, current.to, true);
    return metric('K16', 'amount', 'up', {
      value: c.amount,
      excluded:
        c.excluded + this.open().filter((o) => o.stage.isCommit && !o.expectedCloseDate).length,
      excludedDrill: drill(this.rc, '/opportunities', 'open', [empty('expectedCloseDate')]),
      drill: drill(this.rc, '/opportunities', 'open', between('expectedCloseDate', current)),
    });
  }
  k17(): Metric {
    if (unsupported(this.rc.filters, 'opportunities')) return notFilterable('K17', 'amount', 'up');
    const { current, today } = this.rc.periods;
    const won = this.closedSum(this.won(current)).sum;
    // Para períodos pasados es igual a K04.
    if (current.to < today) return metric('K17', 'amount', 'up', { value: won });
    const c = this.closing(current.from > today ? current.from : today, current.to, false);
    return metric('K17', 'amount', 'up', {
      value: won + c.weighted,
      excluded: c.excluded,
      detail: { won, weighted: Math.round(c.weighted * 100) / 100 },
      drill: drill(this.rc, '/opportunities', 'open', between('expectedCloseDate', current)),
    });
  }

  /** Para tablas: K06 por motivo y por responsable al cierre. */
  sumOf(rows: OppRow[]) {
    return this.closedSum(rows);
  }
}

export const toNumber = (d: Decimal | null): number | null => (d === null ? null : Number(d));
