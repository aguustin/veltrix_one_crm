import { addDays, localDate, localTime, zonedTime } from '@crm/shared';

/** "HH:MM" ↔ minutos desde medianoche. */
export const toMinutes = (clock: string): number => {
  const [h, m] = clock.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};
export const toClock = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/**
 * Fin del horario silencioso si `now` cae dentro (E13); null si no hay horario o está fuera. El
 * horario puede cruzar la medianoche (22:00–07:00).
 */
export function quietUntil(
  now: Date,
  timeZone: string,
  start: number | null,
  end: number | null,
): Date | null {
  if (start === null || end === null || start === end) return null;
  const minutes = toMinutes(localTime(now, timeZone));
  const day = localDate(now, timeZone);
  const crosses = start > end;
  const inside = crosses ? minutes >= start || minutes < end : minutes >= start && minutes < end;
  if (!inside) return null;
  const endDay = crosses && minutes >= start ? addDays(day, 1) : day;
  return zonedTime(endDay, toClock(end), timeZone);
}

/** Día de la semana ISO (1 = lunes … 7 = domingo) de una fecha AAAA-MM-DD. */
export const isoWeekday = (day: string): number => {
  const d = new Date(`${day}T12:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
};
