import type { Metric } from '@crm/contracts';
import type { Prisma } from '@crm/db';
import { localDate, startOfDay } from '@crm/shared';
import { metric, notFilterable, ratio, unsupported } from './metric';
import type { Range } from './period';
import { between, drill, eq, type ReportContext } from './report-context';

type Where = Prisma.ActivityWhereInput;
const DAY_MS = 86_400_000;
/** V12: sin interacción reciente a partir de los 60 días (fijo). */
export const NO_INTERACTION_DAYS = 60;

/** K26–K30 (docs/indicadores.md §3.3). Atribución: el responsable de la actividad. */
export class ActivityMetrics {
  constructor(private readonly rc: ReportContext) {}

  /** Alcance y filtros comunes; las notas no son actividades. */
  base(): Where {
    const f = this.rc.filters;
    return {
      AND: [
        this.rc.where.activity,
        ...(f.ownerId ? [{ ownerId: f.ownerId }] : []),
        ...(f.teamId ? [{ teamId: f.teamId }] : []),
      ],
    };
  }

  completedWhere(r: Range): Where {
    return {
      AND: [this.base(), { status: 'completed', completedAt: { gte: r.start, lt: r.end } }],
    };
  }

  /** K27: planificadas cuyo vencimiento (o fin) ya pasó. `I-DUE`: sin fecha, fuera. */
  overdueWhere(): Where {
    const now = this.rc.periods.now;
    return {
      AND: [
        this.base(),
        { status: 'planned' },
        { OR: [{ dueAt: { lt: now } }, { dueAt: null, endAt: { lt: now } }] },
      ],
    };
  }

  async k26(): Promise<Metric> {
    if (unsupported(this.rc.filters, 'activities')) return notFilterable('K26', 'count', 'up');
    const { current, compare } = this.rc.periods;
    const byType = await this.rc.tx.activity.groupBy({
      by: ['type'],
      where: this.completedWhere(current),
      _count: { _all: true },
    });
    const total = byType.reduce((a, r) => a + r._count._all, 0);
    const previous = compare
      ? await this.rc.tx.activity.count({ where: this.completedWhere(compare) })
      : undefined;
    return metric('K26', 'count', 'up', {
      value: total,
      ...(previous === undefined ? {} : { previous }),
      drill: drill(this.rc, '/activities', 'completed', between('completedAt', current)),
      detail: Object.fromEntries(byType.map((r) => [r.type, r._count._all])),
    });
  }

  async k27(): Promise<Metric> {
    if (unsupported(this.rc.filters, 'activities')) return notFilterable('K27', 'count', 'down');
    const [value, withoutDate] = await Promise.all([
      this.rc.tx.activity.count({ where: this.overdueWhere() }),
      this.rc.tx.activity.count({
        where: { AND: [this.base(), { status: 'planned', dueAt: null, endAt: null }] },
      }),
    ]);
    return metric('K27', 'count', 'down', {
      value,
      notes: ['live'],
      excluded: withoutDate,
      excludedDrill: drill(this.rc, '/activities', 'all', [
        eq('status', 'planned'),
        { field: 'dueAt', op: 'empty' },
      ]),
      drill: drill(this.rc, '/activities', 'overdue', []),
    });
  }

  /** K28: planificadas con vencimiento o inicio hoy, en la zona del usuario. Personal. */
  async k28(): Promise<Metric> {
    const tz = this.rc.userTimezone;
    const today = localDate(this.rc.periods.now, tz);
    const start = startOfDay(today, tz);
    const end = startOfDay(today, tz, 1);
    const value = await this.rc.tx.activity.count({
      where: {
        AND: [
          this.rc.where.activity,
          { ownerId: this.rc.ctx?.memberId ?? '', status: 'planned' },
          { OR: [{ dueAt: { gte: start, lt: end } }, { startAt: { gte: start, lt: end } }] },
        ],
      },
    });
    return metric('K28', 'count', 'neutral', {
      value,
      notes: ['live'],
      drill: { path: '/activities', tab: 'mine', filters: [] },
    });
  }

  /**
   * K29: completadas en plazo según el vencimiento original (reprogramar no oculta atrasos). En las
   * de día completo, el límite es el final de ese día en la zona de la actividad.
   */
  async k29(): Promise<Metric> {
    if (unsupported(this.rc.filters, 'activities')) return notFilterable('K29', 'rate', 'up');
    const compute = async (r: Range) => {
      const rows = await this.rc.tx.activity.findMany({
        where: { AND: [this.completedWhere(r), { originalDueAt: { not: null } }] },
        select: {
          completedAt: true,
          originalDueAt: true,
          dueAt: true,
          allDay: true,
          timezone: true,
        },
      });
      let onTime = 0;
      let rescheduled = 0;
      for (const a of rows) {
        const due = a.originalDueAt as Date;
        const limit = a.allDay ? startOfDay(localDate(due, a.timezone), a.timezone, 1) : due;
        if ((a.completedAt as Date) <= limit) onTime += 1;
        if (a.dueAt && a.dueAt.getTime() !== due.getTime()) rescheduled += 1;
      }
      return { value: ratio(onTime, rows.length), sample: rows.length, rescheduled };
    };
    const { current, compare } = this.rc.periods;
    const now = await compute(current);
    const before = compare ? await compute(compare) : undefined;
    return metric('K29', 'rate', 'up', {
      value: now.value,
      sample: now.sample,
      ...(before ? { previous: before.value } : {}),
      drill: drill(this.rc, '/activities', 'completed', between('completedAt', current)),
      detail: { rescheduledShare: ratio(now.rescheduled, now.sample) },
    });
  }

  /** K30: clientes sin interacción en 60 días (V12) o nunca. */
  async k30(): Promise<Metric> {
    if (unsupported(this.rc.filters, 'customers')) return notFilterable('K30', 'count', 'down');
    const f = this.rc.filters;
    const since = new Date(this.rc.periods.now.getTime() - NO_INTERACTION_DAYS * DAY_MS);
    const value = await this.rc.tx.party.count({
      where: {
        AND: [
          this.rc.where.party,
          ...(f.ownerId ? [{ ownerId: f.ownerId }] : []),
          ...(f.teamId ? [{ teamId: f.teamId }] : []),
          { relationshipStatus: 'customer' },
          { OR: [{ lastInteractionAt: null }, { lastInteractionAt: { lt: since } }] },
        ],
      },
    });
    return metric('K30', 'count', 'down', {
      value,
      notes: ['live'],
      drill: drill(this.rc, '/customers', undefined, [
        eq('relationshipStatus', 'customer'),
        { field: 'lastInteractionAt', op: 'not_within_days', value: String(NO_INTERACTION_DAYS) },
      ]),
    });
  }
}
