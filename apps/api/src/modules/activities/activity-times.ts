import {
  ALL_DAY_REMINDER_HOUR,
  ErrorCode,
  type ActivityStatus,
  type ActivityType,
} from '@crm/contracts';
import { localDate, startOfDay, zonedTime } from '@crm/shared';
import { AppError } from '../../core/errors/app-error';

const MINUTE_MS = 60_000;
const DEFAULT_MEETING_MINUTES = 60;

const invalid = (path: string, code: string) =>
  new AppError(ErrorCode.validationFailed, undefined, [{ path, code }]);

export interface TimeInput {
  type: ActivityType;
  at: Date | null;
  allDay: boolean;
  timezone: string;
  durationMinutes: number | null;
}

export interface Times {
  dueAt: Date | null;
  startAt: Date | null;
  endAt: Date | null;
}

/**
 * Fechas de una actividad programada. `dueAt` es siempre el momento desde el que está vencida: el
 * fin de una reunión, la hora de una llamada o el final del día si es de día completo.
 */
export function plannedTimes(input: TimeInput): Times {
  const { at, timezone } = input;
  if (!at) {
    if (input.type !== 'task') throw invalid('at', 'required');
    return { dueAt: null, startAt: null, endAt: null };
  }
  const day = localDate(at, timezone);
  const endOfDay = new Date(startOfDay(day, timezone, 1).getTime() - 1000);
  if (input.type !== 'meeting') {
    return { dueAt: input.allDay ? endOfDay : at, startAt: null, endAt: null };
  }
  const startAt = input.allDay ? startOfDay(day, timezone) : at;
  const endAt = input.allDay
    ? endOfDay
    : new Date(at.getTime() + (input.durationMinutes ?? DEFAULT_MEETING_MINUTES) * MINUTE_MS);
  return { dueAt: endAt, startAt, endAt };
}

/** Fechas de algo que ya ocurrió: no tiene vencimiento. */
export function loggedTimes(at: Date, durationMinutes: number | null): Times {
  return {
    dueAt: null,
    startAt: at,
    endAt: new Date(at.getTime() + (durationMinutes ?? 0) * MINUTE_MS),
  };
}

/** Momento que ve y edita el usuario: el inicio de una reunión, el vencimiento de lo demás. */
export function mainTime(a: Times): Date | null {
  return a.startAt ?? a.dueAt;
}

export function isOverdue(a: { status: ActivityStatus; dueAt: Date | null }, now: Date): boolean {
  return a.status === 'planned' && a.dueAt !== null && a.dueAt < now;
}

export function reminderTime(
  a: Times & { allDay: boolean; timezone: string },
  minutesBefore: number,
): Date | null {
  const main = mainTime(a);
  if (!main) return null;
  const base = a.allDay
    ? zonedTime(
        localDate(main, a.timezone),
        `${String(ALL_DAY_REMINDER_HOUR).padStart(2, '0')}:00`,
        a.timezone,
      )
    : main;
  return new Date(base.getTime() - minutesBefore * MINUTE_MS);
}
