import type { HealthStatus, Metric, ReportTable } from '@crm/contracts';
import type { Prisma } from '@crm/db';
import { addDays } from '@crm/shared';
import { metric, notFilterable, ratio, unsupported } from './metric';
import type { Range } from './period';
import { drill, eq, type ReportContext } from './report-context';

const date = (d: string) => new Date(`${d}T00:00:00Z`);
const round2 = (v: number) => Math.round(v * 100) / 100;
const HEALTH: HealthStatus[] = ['active', 'inactive', 'at_risk'];

/**
 * K39–K43 (docs/indicadores.md §3.5). Alcance: el de `services.view` y el de `reports.view`;
 * responsable y equipo actuales del servicio. K42 usa el alcance de clientes.
 * "Churn por servicios no renovados" (docs/ux-ui.md §7.11) no tiene ficha: no se calcula.
 */
export class RenewalMetrics {
  constructor(private readonly rc: ReportContext) {}

  private service(): Prisma.ContractedServiceWhereInput {
    const f = this.rc.filters;
    return {
      AND: [
        this.rc.where.service,
        ...(f.ownerId ? [{ ownerId: f.ownerId }] : []),
        ...(f.teamId ? [{ teamId: f.teamId }] : []),
      ],
    };
  }

  private blocked(): boolean {
    return unsupported(this.rc.filters, 'services');
  }

  /** K39: Σ base de los períodos vigentes que vencen en el período, de servicios activos o por vencer. */
  async k39(range: Range = this.rc.periods.current): Promise<Metric> {
    if (this.blocked()) return notFilterable('K39', 'amount', 'neutral');
    const terms = await this.rc.tx.serviceTerm.findMany({
      where: {
        endDate: { gte: date(range.from), lte: date(range.to) },
        service: { AND: [this.service(), { status: { in: ['active', 'expiring'] } }] },
      },
      select: { id: true, amountBase: true, service: { select: { currentTermId: true } } },
    });
    let sum = 0;
    let count = 0;
    let excluded = 0;
    for (const t of terms) {
      if (t.service.currentTermId !== t.id) continue;
      count += 1;
      if (t.amountBase === null) excluded += 1;
      else sum += Number(t.amountBase);
    }
    return metric('K39', 'amount', 'neutral', {
      value: round2(sum),
      sample: count,
      excluded,
      drill: drill(this.rc, '/renewals', 'upcoming', []),
      detail: { services: count },
    });
  }

  /** K40: pendientes de gestión dentro de su aviso; las vencidas, aparte. En vivo. */
  async k40(): Promise<Metric> {
    if (this.blocked()) return notFilterable('K40', 'count', 'down');
    const today = this.rc.periods.today;
    const rows = await this.rc.tx.renewal.findMany({
      where: { status: 'upcoming', service: this.service() },
      select: { dueDate: true, service: { select: { renewalNoticeDays: true } } },
    });
    let pending = 0;
    let overdue = 0;
    for (const r of rows) {
      const due = r.dueDate.toISOString().slice(0, 10);
      if (due > addDays(today, r.service.renewalNoticeDays)) continue;
      pending += 1;
      if (due < today) overdue += 1;
    }
    return metric('K40', 'count', 'down', {
      value: pending,
      notes: ['live'],
      drill: drill(this.rc, '/renewals', 'upcoming', []),
      detail: { overdueRenewals: overdue },
    });
  }

  private async decided(range: Range) {
    return this.rc.tx.renewal.findMany({
      where: {
        dueDate: { gte: date(range.from), lte: date(range.to) },
        status: { in: ['renewed', 'not_renewed', 'upcoming', 'in_progress'] },
        service: this.service(),
      },
      select: { status: true, termId: true, newTermId: true },
    });
  }

  /** K41: renovadas / (renovadas + no renovadas) con vencimiento en el período. */
  async k41(): Promise<Metric> {
    if (this.blocked()) return notFilterable('K41', 'rate', 'up');
    const compute = async (r: Range) => {
      const rows = await this.decided(r);
      const renewed = rows.filter((x) => x.status === 'renewed').length;
      const lost = rows.filter((x) => x.status === 'not_renewed').length;
      return { renewed, den: renewed + lost, pending: rows.length - renewed - lost };
    };
    const { current, compare } = this.rc.periods;
    const now = await compute(current);
    const before = compare ? await compute(compare) : undefined;
    return metric('K41', 'rate', 'up', {
      value: ratio(now.renewed, now.den),
      ...(before ? { previous: ratio(before.renewed, before.den) } : {}),
      sample: now.den,
      drill: drill(this.rc, '/renewals', 'history', []),
      detail: { pendingRenewals: now.pending },
    });
  }

  /** K41b: Σ base del período nuevo / Σ base del que vencía, entre las decididas. Puede superar 100 %. */
  async k41b(): Promise<Metric> {
    if (this.blocked()) return notFilterable('K41b', 'rate', 'up');
    const compute = async (r: Range) => {
      const rows = (await this.decided(r)).filter(
        (x) => x.status === 'renewed' || x.status === 'not_renewed',
      );
      const ids = rows.flatMap((x) => [x.termId, x.newTermId]).filter(Boolean) as string[];
      const terms = new Map(
        (
          await this.rc.tx.serviceTerm.findMany({
            where: { id: { in: ids } },
            select: { id: true, amountBase: true },
          })
        ).map((t) => [t.id, t.amountBase === null ? null : Number(t.amountBase)]),
      );
      let num = 0;
      let den = 0;
      let excluded = 0;
      for (const x of rows) {
        const from = terms.get(x.termId) ?? null;
        const to = x.newTermId ? (terms.get(x.newTermId) ?? null) : 0;
        if (from === null || to === null) {
          excluded += 1;
          continue;
        }
        den += from;
        num += to;
      }
      return { value: ratio(num, den), excluded, sample: rows.length - excluded };
    };
    const { current, compare } = this.rc.periods;
    const now = await compute(current);
    const before = compare ? await compute(compare) : undefined;
    return metric('K41b', 'rate', 'up', {
      value: now.value,
      ...(before ? { previous: before.value } : {}),
      sample: now.sample,
      excluded: now.excluded,
      drill: drill(this.rc, '/renewals', 'history', []),
    });
  }

  /** K43: Σ base de los períodos nuevos de las renovaciones decididas en el período. */
  async k43(): Promise<Metric> {
    if (this.blocked()) return notFilterable('K43', 'amount', 'up');
    const compute = async (r: Range) => {
      const rows = await this.rc.tx.renewal.findMany({
        where: {
          status: 'renewed',
          decidedAt: { gte: r.start, lt: r.end },
          service: this.service(),
        },
        select: { newTermId: true },
      });
      const terms = await this.rc.tx.serviceTerm.findMany({
        where: { id: { in: rows.map((x) => x.newTermId).filter(Boolean) as string[] } },
        select: { amountBase: true },
      });
      let sum = 0;
      let excluded = 0;
      for (const t of terms) {
        if (t.amountBase === null) excluded += 1;
        else sum += Number(t.amountBase);
      }
      return { sum: round2(sum), excluded, count: rows.length };
    };
    const { current, compare } = this.rc.periods;
    const now = await compute(current);
    const before = compare ? await compute(compare) : undefined;
    return metric('K43', 'amount', 'up', {
      value: now.sum,
      ...(before ? { previous: before.sum } : {}),
      excluded: now.excluded,
      drill: drill(this.rc, '/renewals', 'history', []),
      detail: { renewed: now.count },
    });
  }

  /**
   * K42: clientes por salud, hoy y, con el historial, al cierre del período de comparación. Usa el
   * alcance de clientes (la salud es del cliente).
   */
  async k42(): Promise<{ metric: Metric; table: ReportTable }> {
    const f = this.rc.filters;
    const where: Prisma.PartyWhereInput = {
      AND: [
        this.rc.where.party,
        { relationshipStatus: 'customer' },
        ...(f.ownerId ? [{ ownerId: f.ownerId }] : []),
        ...(f.teamId ? [{ teamId: f.teamId }] : []),
      ],
    };
    const blocked = unsupported(f, 'customers');
    const rows = blocked
      ? []
      : await this.rc.tx.party.findMany({ where, select: { id: true, healthStatus: true } });
    const now: Record<HealthStatus, number> = { active: 0, inactive: 0, at_risk: 0 };
    for (const r of rows) if (r.healthStatus) now[r.healthStatus] += 1;
    const compare = this.rc.periods.compare;
    let before: Record<HealthStatus, number> | null = null;
    if (compare && rows.length > 0) {
      const past = await this.rc.tx.$queryRaw<{ status: HealthStatus | null }[]>`
        SELECT DISTINCT ON (party_id) to_status AS status
          FROM party_health_history
         WHERE party_id = ANY(${rows.map((r) => r.id)}::uuid[]) AND changed_at < ${compare.end}
         ORDER BY party_id, changed_at DESC`;
      before = { active: 0, inactive: 0, at_risk: 0 };
      for (const p of past) if (p.status) before[p.status] += 1;
    }
    const total = now.active + now.inactive + now.at_risk;
    return {
      metric: blocked
        ? notFilterable('K42', 'count', 'neutral')
        : metric('K42', 'count', 'neutral', {
            value: total,
            notes: ['live'],
            drill: drill(this.rc, '/customers', undefined, [eq('relationshipStatus', 'customer')]),
            detail: { ...now },
          }),
      table: {
        id: 'health',
        columns: [
          { key: 'current', unit: 'count' },
          ...(before ? [{ key: 'previous', unit: 'count' as const }] : []),
        ],
        rows: HEALTH.map((status) => ({
          id: status,
          label: null,
          inactive: false,
          cells: { current: now[status], ...(before ? { previous: before[status] } : {}) },
          drill: {},
        })),
      },
    };
  }

  /** Próximas renovaciones (Inicio): las más cercanas a vencer dentro de N días. */
  async upcoming(days: number, limit: number): Promise<ReportTable> {
    const today = this.rc.periods.today;
    const rows = this.blocked()
      ? []
      : await this.rc.tx.renewal.findMany({
          where: {
            status: { in: ['upcoming', 'in_progress'] },
            dueDate: { lte: date(addDays(today, days)) },
            service: this.service(),
          },
          orderBy: { dueDate: 'asc' },
          take: limit,
          select: {
            dueDate: true,
            termId: true,
            service: { select: { id: true, name: true } },
          },
        });
    const terms = await this.rc.tx.serviceTerm.findMany({
      where: { id: { in: rows.map((r) => r.termId) } },
      select: { id: true, amountBase: true },
    });
    const DAY_MS = 86_400_000;
    return {
      id: 'renewalsUpcoming',
      columns: [
        { key: 'daysToDue', unit: 'days' },
        { key: 'amount', unit: 'amount' },
      ],
      rows: rows.map((r) => {
        const base = terms.find((t) => t.id === r.termId)?.amountBase;
        return {
          id: r.service.id,
          label: r.service.name,
          inactive: false,
          cells: {
            daysToDue: Math.round((r.dueDate.getTime() - date(today).getTime()) / DAY_MS),
            amount: base === null || base === undefined ? null : round2(Number(base)),
          },
          drill: {},
          href: `/renewals/services/${r.service.id}`,
        };
      }),
    };
  }
}
