import { LEAD_UNCONTACTED_HOURS, type Metric } from '@crm/contracts';
import type { Prisma } from '@crm/db';
import { daysBetween, localDate } from '@crm/shared';
import { median } from '../sales/stage-flow';
import { metric, notFilterable, ratio, unsupported } from './metric';
import type { Range } from './period';
import { between, drill, type ReportContext } from './report-context';

const HOUR_MS = 3_600_000;

const SELECT = {
  id: true,
  createdAt: true,
  firstContactedAt: true,
  convertedAt: true,
  disqualifiedAt: true,
  disqualifyReasonId: true,
  sourceId: true,
  ownerId: true,
  teamId: true,
  status: { select: { category: true } },
} satisfies Prisma.LeadSelect;
export type LeadRow = Prisma.LeadGetPayload<{ select: typeof SELECT }>;

/** Leads creados, convertidos o descartados desde el período comparado, y los abiertos sin contactar. */
export async function loadLeads(rc: ReportContext): Promise<LeadRow[]> {
  const { current, compare } = rc.periods;
  const since = compare && compare.start < current.start ? compare.start : current.start;
  const f = rc.filters;
  return rc.tx.lead.findMany({
    where: {
      AND: [
        rc.where.lead,
        ...(f.ownerId ? [{ ownerId: f.ownerId }] : []),
        ...(f.teamId ? [{ teamId: f.teamId }] : []),
        ...(f.sourceId ? [{ sourceId: f.sourceId }] : []),
        {
          OR: [
            { createdAt: { gte: since } },
            { convertedAt: { gte: since } },
            { disqualifiedAt: { gte: since } },
            { status: { category: 'open' }, firstContactedAt: null },
          ],
        },
      ],
    },
    select: SELECT,
  });
}

/** K19–K25 (docs/indicadores.md §3.2). Leads: responsable y equipo actuales. */
export class LeadMetrics {
  constructor(
    private readonly rc: ReportContext,
    readonly rows: LeadRow[],
  ) {}

  private inRange = (d: Date | null, r: Range) => d !== null && d >= r.start && d < r.end;
  created = (r: Range) => this.rows.filter((l) => this.inRange(l.createdAt, r));
  converted = (r: Range) => this.rows.filter((l) => this.inRange(l.convertedAt, r));
  disqualified = (r: Range) => this.rows.filter((l) => this.inRange(l.disqualifiedAt, r));

  private flow(
    key: string,
    unit: Metric['unit'],
    direction: Metric['direction'],
    compute: (r: Range) => {
      value: number | null;
      sample?: number;
      detail?: Record<string, number | null>;
    },
    drillFields: string,
    tab = 'all',
  ): Metric {
    if (unsupported(this.rc.filters, 'leads')) return notFilterable(key, unit, direction);
    const { current, compare } = this.rc.periods;
    const now = compute(current);
    return metric(key, unit, direction, {
      ...now,
      ...(compare ? { previous: compute(compare).value } : {}),
      drill: drill(this.rc, '/leads', tab, between(drillFields, current)),
    });
  }

  k19 = () =>
    this.flow('K19', 'count', 'up', (r) => ({ value: this.created(r).length }), 'createdAt');

  /** K20: abiertos sin primer contacto; se destacan los de más de 24 h (V11). */
  k20(): Metric {
    if (unsupported(this.rc.filters, 'leads')) return notFilterable('K20', 'count', 'down');
    const limit = this.rc.periods.now.getTime() - LEAD_UNCONTACTED_HOURS * HOUR_MS;
    const rows = this.rows.filter(
      (l) => l.status.category === 'open' && l.firstContactedAt === null,
    );
    const late = rows.filter((l) => l.createdAt.getTime() < limit).length;
    return metric('K20', 'count', 'down', {
      value: late,
      notes: ['live'],
      drill: drill(this.rc, '/leads', 'uncontacted', []),
      detail: { total: rows.length },
    });
  }

  /** K21: cohorte de creados; el desglose por fuente es la conversión por fuente. */
  k21 = () =>
    this.flow(
      'K21',
      'rate',
      'up',
      (r) => {
        const rows = this.created(r);
        return {
          value: ratio(rows.filter((l) => l.convertedAt !== null).length, rows.length),
          sample: rows.length,
          detail: {
            openShare: ratio(
              rows.filter((l) => l.status.category === 'open' || l.status.category === 'qualified')
                .length,
              rows.length,
            ),
          },
        };
      },
      'createdAt',
    );

  k22 = () =>
    this.flow(
      'K22',
      'count',
      'up',
      (r) => ({ value: this.converted(r).length }),
      'convertedAt',
      'converted',
    );

  /** K23: horas hasta el primer contacto de la cohorte ya contactada. */
  k23 = () =>
    this.flow(
      'K23',
      'hours',
      'down',
      (r) => {
        const rows = this.created(r);
        const hours = rows
          .filter((l) => l.firstContactedAt !== null)
          .map((l) =>
            Math.round(((l.firstContactedAt as Date).getTime() - l.createdAt.getTime()) / HOUR_MS),
          );
        return {
          value: median(hours),
          sample: hours.length,
          detail: {
            contactedShare: ratio(hours.length, rows.length),
            average: hours.length
              ? Math.round(hours.reduce((a, b) => a + b, 0) / hours.length)
              : null,
          },
        };
      },
      'createdAt',
    );

  /** K24: días de creación a conversión, de los convertidos en el período. */
  k24 = () =>
    this.flow(
      'K24',
      'days',
      'down',
      (r) => {
        const tz = this.rc.periods.timezone;
        const days = this.converted(r).map((l) =>
          daysBetween(localDate(l.createdAt, tz), localDate(l.convertedAt as Date, tz)),
        );
        return {
          value: median(days),
          sample: days.length,
          detail: {
            average: days.length ? Math.round(days.reduce((a, b) => a + b, 0) / days.length) : null,
          },
        };
      },
      'convertedAt',
      'converted',
    );

  k25 = () =>
    this.flow(
      'K25',
      'rate',
      'down',
      (r) => {
        const rows = this.created(r);
        return {
          value: ratio(
            rows.filter((l) => l.status.category === 'disqualified').length,
            rows.length,
          ),
          sample: rows.length,
        };
      },
      'createdAt',
    );
}
