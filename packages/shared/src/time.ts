/**
 * Fechas de calendario en una zona horaria. Un vencimiento "el martes a las 10" conserva su hora
 * local aunque cambie el horario de verano.
 */
const DAY_MS = 24 * 60 * 60 * 1000;

const formatters = new Map<string, Intl.DateTimeFormat>();
function wallClock(at: Date, timeZone: string) {
  let format = formatters.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(timeZone, format);
  }
  const p = Object.fromEntries(
    format.formatToParts(at).map((x) => [x.type, Number(x.value)]),
  ) as Record<string, number>;
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!);
}

/** Diferencia entre la hora local y UTC en ese instante, en milisegundos. */
const offset = (at: number, timeZone: string) =>
  wallClock(new Date(at), timeZone) - Math.floor(at / 1000) * 1000;

/**
 * Instante de una fecha (AAAA-MM-DD) y hora (HH:MM) locales. Una hora que no existe por el cambio
 * de horario se corre a la siguiente válida; una repetida es la primera.
 */
export function zonedTime(date: string, time: string, timeZone: string): Date {
  const wall = new Date(`${date}T${time}:00Z`).getTime();
  // Los dos desfases posibles alrededor del cambio.
  const [before, after] = [offset(wall - DAY_MS, timeZone), offset(wall + DAY_MS, timeZone)];
  for (const candidate of [wall - before, wall - after]) {
    if (candidate + offset(candidate, timeZone) === wall) return new Date(candidate);
  }
  return new Date(wall - before);
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Instante en que empieza el día `date` (AAAA-MM-DD) en la zona indicada. */
export function startOfDay(date: string, timeZone: string, plusDays = 0): Date {
  return zonedTime(addDays(date, plusDays), '00:00', timeZone);
}

/** Fecha local (AAAA-MM-DD) de un instante. */
export function localDate(at: Date, timeZone: string): string {
  return new Date(wallClock(at, timeZone)).toISOString().slice(0, 10);
}

/** Hora local (HH:MM) de un instante. */
export function localTime(at: Date, timeZone: string): string {
  return new Date(wallClock(at, timeZone)).toISOString().slice(11, 16);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}
