import type { Recurrence } from '@crm/contracts';
import { RRule, type Options, type Weekday } from 'rrule';

const FREQ = {
  daily: RRule.DAILY,
  weekly: RRule.WEEKLY,
  monthly: RRule.MONTHLY,
  yearly: RRule.YEARLY,
} as const;
const WEEKDAYS: Weekday[] = [RRule.MO, RRule.TU, RRule.WE, RRule.TH, RRule.FR, RRule.SA, RRule.SU];

/**
 * Las reglas se calculan sobre fechas de calendario, sin hora ni zona: la hora local se agrega
 * después (`zonedTime`). Así "todos los martes a las 10" sigue siendo a las 10 tras un cambio de
 * horario.
 */
const utc = (date: string) => new Date(`${date}T00:00:00Z`);
const iso = (date: Date) => date.toISOString().slice(0, 10);
/** ISO-8601: 1 = lunes … 7 = domingo. */
export const isoWeekday = (date: string) => utc(date).getUTCDay() || 7;

/** Días de la semana de la regla; siempre incluye el de la primera ocurrencia. */
const weekdaysOf = (r: Recurrence, start: string) =>
  [...new Set([...r.weekdays, isoWeekday(start)])].sort((a, b) => a - b);

/** Regla RFC 5545 (sin DTSTART ni fin) a partir de la fecha de la primera ocurrencia. */
export function toRRule(r: Recurrence, start: string): string {
  const [, month, day] = start.split('-').map(Number) as [number, number, number];
  const options: Partial<Options> = { freq: FREQ[r.freq], interval: r.interval };
  // Del 29 al 31: en los meses más cortos, el último día.
  const monthDay =
    day > 28
      ? { bymonthday: [28, 29, 30, 31].filter((d) => d <= day), bysetpos: -1 }
      : { bymonthday: day };
  if (r.freq === 'weekly') {
    options.byweekday = weekdaysOf(r, start).map((d) => WEEKDAYS[d - 1] as Weekday);
  } else if (r.freq === 'monthly' && r.monthlyBy === 'weekday') {
    const week = Math.ceil(day / 7);
    options.byweekday = (WEEKDAYS[isoWeekday(start) - 1] as Weekday).nth(week === 5 ? -1 : week);
  } else if (r.freq === 'monthly') {
    Object.assign(options, monthDay);
  } else if (r.freq === 'yearly') {
    Object.assign(options, { bymonth: month, ...monthDay });
  }
  return RRule.optionsToString(options).replace(/^RRULE:/, '');
}

export function fromRRule(row: {
  rrule: string;
  until: Date | null;
  count: number | null;
}): Recurrence {
  const o = RRule.parseString(row.rrule);
  const freq = (Object.keys(FREQ) as (keyof typeof FREQ)[]).find((k) => FREQ[k] === o.freq);
  const byweekday = [o.byweekday ?? []].flat() as Weekday[];
  return {
    freq: freq ?? 'weekly',
    interval: o.interval ?? 1,
    weekdays: freq === 'weekly' ? byweekday.map((d) => d.weekday + 1) : [],
    monthlyBy: freq === 'monthly' && byweekday.length > 0 ? 'weekday' : 'day',
    until: row.until ? iso(row.until) : null,
    count: row.count,
  };
}

export interface SeriesRule {
  rrule: string;
  /** Fecha de la primera ocurrencia. */
  start: string;
  until: string | null;
  count: number | null;
}

const expand = (rule: SeriesRule) =>
  new RRule({
    ...RRule.parseString(rule.rrule),
    dtstart: utc(rule.start),
    ...(rule.count ? { count: rule.count } : {}),
  });

/** Fechas de la serie entre dos días, ambos incluidos. */
export function occurrences(rule: SeriesRule, from: string, to: string): string[] {
  const last = rule.until && rule.until < to ? rule.until : to;
  if (last < from || last < rule.start) return [];
  return expand(rule).between(utc(from), utc(last), true).map(iso);
}

/** Al mover una serie a otra fecha, los días de la semana se corren lo mismo. */
export function shiftRule(r: Recurrence, days: number): Recurrence {
  if (r.freq !== 'weekly' || days % 7 === 0) return r;
  return { ...r, weekdays: r.weekdays.map((d) => ((((d - 1 + days) % 7) + 7) % 7) + 1) };
}

/** La serie tiene alguna ocurrencia a partir de `from`. */
export function continuesFrom(rule: SeriesRule, from: string): boolean {
  const next = expand(rule).after(utc(from), true);
  return next !== null && (!rule.until || iso(next) <= rule.until);
}
