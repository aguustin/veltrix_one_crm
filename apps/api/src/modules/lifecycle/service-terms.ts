import type { ProductRecurrence, ServiceStatus } from '@crm/contracts';
import { Prisma } from '@crm/db';

const Decimal = Prisma.Decimal;
type Decimal = Prisma.Decimal;

/** Meses de cada frecuencia del importe recurrente. `one_time`: un pago por período. */
const RECURRENCE_MONTHS: Record<ProductRecurrence, number | null> = {
  one_time: null,
  monthly: 1,
  quarterly: 3,
  semiannual: 6,
  yearly: 12,
};

export const day = (d: Date): string => d.toISOString().slice(0, 10);
export const dayDate = (d: string): Date => new Date(`${d}T00:00:00Z`);

export function addDays(d: string, days: number): string {
  const x = dayDate(d);
  x.setUTCDate(x.getUTCDate() + days);
  return day(x);
}

/** Suma meses; si el día no existe en el mes de destino, el último del mes (31/01 + 1 = 28/02). */
export function addMonths(d: string, months: number): string {
  const [y, m, dd] = d.split('-').map(Number) as [number, number, number];
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(dd, last));
  return day(target);
}

/** Último día de un período que empieza en `start` y dura `months` meses. */
export const termEnd = (start: string, months: number): string =>
  addDays(addMonths(start, months), -1);

/** Meses completos entre el inicio y el fin (inclusive), al menos 1. */
export function monthsBetween(start: string, end: string): number {
  const [y1, m1, d1] = start.split('-').map(Number) as [number, number, number];
  const next = addDays(end, 1);
  const [y2, m2, d2] = next.split('-').map(Number) as [number, number, number];
  const months = (y2 - y1) * 12 + (m2 - m1) + (d2 >= d1 ? 0 : -1);
  return Math.max(1, months);
}

/**
 * Importe del período completo: el recurrente por la cantidad de veces que se cobra en el período.
 * Con `one_time`, o un período indefinido, es el recurrente.
 */
export function termAmount(
  recurringAmount: Decimal | string,
  recurrence: ProductRecurrence,
  months: number | null,
): Decimal {
  const amount = new Decimal(recurringAmount);
  const every = RECURRENCE_MONTHS[recurrence];
  if (!every || !months) return amount.toDecimalPlaces(2);
  return amount.mul(months).div(every).toDecimalPlaces(2);
}

/** Al revés: el importe recurrente que corresponde a un período (al renovar por oportunidad). */
export function recurringFrom(
  amount: Decimal | string,
  recurrence: ProductRecurrence,
  months: number | null,
): Decimal {
  const total = new Decimal(amount);
  const every = RECURRENCE_MONTHS[recurrence];
  if (!every || !months) return total.toDecimalPlaces(2);
  return total.mul(every).div(months).toDecimalPlaces(2);
}

export interface StatusInput {
  status: ServiceStatus;
  noticeDays: number;
  /** Fin del período en curso; null = indefinido. */
  endDate: string | null;
  /** Estado de la renovación del período en curso. */
  renewal: 'upcoming' | 'in_progress' | 'renewed' | 'not_renewed' | 'cancelled' | null;
}

/**
 * Estado del servicio a una fecha. `cancelled` y `not_renewed` son decisiones: no cambian solos.
 * Vencido = terminó el período y la renovación sigue sin decidir.
 */
export function serviceStatus(s: StatusInput, today: string): ServiceStatus {
  if (s.status === 'cancelled' || s.status === 'not_renewed') return s.status;
  if (s.renewal === 'not_renewed') return 'not_renewed';
  if (!s.endDate) return 'active';
  if (s.endDate < today) return 'expired';
  if (addDays(today, s.noticeDays) >= s.endDate) return 'expiring';
  return 'active';
}

/**
 * Vigente para la salud y la regla de ex cliente: activo, por vencer, vencido con la renovación
 * pendiente, o no renovado mientras dure el período pagado.
 */
export function isLive(status: ServiceStatus, endDate: string | null, today: string): boolean {
  if (status === 'active' || status === 'expiring' || status === 'expired') return true;
  return status === 'not_renewed' && endDate !== null && endDate >= today;
}
