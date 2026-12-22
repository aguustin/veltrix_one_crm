import type { ReportFilters } from '@crm/contracts';
import { addDays, daysBetween, localDate, startOfDay } from '@crm/shared';

/** Tramo `[start, end)` y sus días extremos, en la zona de la organización. */
export interface Range {
  from: string;
  to: string;
  start: Date;
  end: Date;
}

export interface Periods {
  current: Range;
  compare: Range | null;
  /** El período contiene el momento actual (`R-CMP`: se compara el mismo tramo transcurrido). */
  inProgress: boolean;
  /**
   * Día del snapshot para el stock (`R-PER`): null = en vivo. El snapshot de un día es el estado al
   * cerrarse ese día.
   */
  stockDay: string | null;
  compareStockDay: string | null;
  today: string;
  now: Date;
  timezone: string;
}

/** Un año antes; el 29 de febrero pasa al 28. */
function yearBefore(day: string): string {
  const [y, m, d] = day.split('-') as [string, string, string];
  const year = String(Number(y) - 1).padStart(4, '0');
  if (m === '02' && d === '29') return `${year}-02-28`;
  return `${year}-${m}-${d}`;
}

/** Último día del mes de `day`. */
const monthEnd = (day: string): string => {
  const [y, m] = day.split('-').map(Number) as [number, number];
  return addDays(m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`, -1);
};

const shiftMonths = (day: string, months: number): string => {
  const [y, m] = day.split('-').map(Number) as [number, number];
  const total = y * 12 + (m - 1) + months;
  return `${String(Math.floor(total / 12)).padStart(4, '0')}-${String((total % 12) + 1).padStart(2, '0')}-01`;
};

/**
 * Período anterior de igual duración. Si el período son meses completos (mes, trimestre, año), el
 * anterior son los meses completos previos: diciembre se compara con noviembre.
 */
export function previousOf(from: string, to: string): [string, string] {
  if (from.endsWith('-01') && to === monthEnd(to)) {
    const [fy, fm] = from.split('-').map(Number) as [number, number];
    const [ty, tm] = to.split('-').map(Number) as [number, number];
    const months = (ty - fy) * 12 + (tm - fm) + 1;
    const start = shiftMonths(from, -months);
    return [start, monthEnd(shiftMonths(start, months - 1))];
  }
  const length = daysBetween(from, to) + 1;
  return [addDays(from, -length), addDays(to, -length)];
}

const range = (from: string, to: string, timezone: string): Range => ({
  from,
  to,
  start: startOfDay(from, timezone),
  end: startOfDay(to, timezone, 1),
});

export function buildPeriods(filters: ReportFilters, timezone: string, now: Date): Periods {
  const current = range(filters.from, filters.to, timezone);
  const today = localDate(now, timezone);
  const inProgress = now >= current.start && now < current.end;
  let compare: Range | null = null;
  if (filters.compare !== 'none') {
    const [from, to] =
      filters.compare === 'year'
        ? [yearBefore(filters.from), yearBefore(filters.to)]
        : previousOf(filters.from, filters.to);
    compare = range(from, to, timezone);
    if (inProgress) {
      // 1–14 de diciembre contra 1–14 de noviembre, nunca contra noviembre completo.
      const end = new Date(compare.start.getTime() + (now.getTime() - current.start.getTime()));
      compare = { ...compare, end, to: localDate(new Date(end.getTime() - 1), timezone) };
    }
  }
  // Stock a t = min(fin, ahora): en vivo si el período no terminó.
  const stockDay = now < current.end ? null : filters.to;
  const compareStockDay = compare
    ? inProgress
      ? addDays(localDate(compare.end, timezone), -1)
      : compare.to
    : null;
  return { current, compare, inProgress, stockDay, compareStockDay, today, now, timezone };
}

/** Semanas (hasta 13) o meses, cortados al período. */
export function buckets(
  period: Range,
  weekStart: number,
): { from: string; to: string; unit: 'week' | 'month' }[] {
  const days = daysBetween(period.from, period.to) + 1;
  const out: { from: string; to: string; unit: 'week' | 'month' }[] = [];
  if (days <= 92) {
    // weekStart: 1 = lunes … 7 = domingo (ISO).
    let from = period.from;
    while (from <= period.to) {
      const iso = ((new Date(`${from}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
      const toEnd = (weekStart - iso + 6) % 7;
      const to = addDays(from, toEnd);
      out.push({ from, to: to > period.to ? period.to : to, unit: 'week' });
      from = addDays(to, 1);
    }
    return out;
  }
  let from = period.from;
  while (from <= period.to) {
    const [y, m] = from.split('-').map(Number) as [number, number];
    const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
    const to = addDays(next, -1);
    out.push({ from, to: to > period.to ? period.to : to, unit: 'month' });
    from = next;
  }
  return out;
}
