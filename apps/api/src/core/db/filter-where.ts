import { ErrorCode, FILTER_OPS, type FilterType } from '@crm/contracts';
import { isUuid, startOfDay } from '@crm/shared';
import { AppError } from '../errors/app-error';

const DAY_MS = 24 * 60 * 60 * 1000;
type Where = Record<string, unknown>;

/** Piezas comunes para traducir el DSL de filtros a condiciones de Prisma. */
export const filterError = (index: number, code: string) =>
  new AppError(ErrorCode.validationFailed, undefined, [{ path: `filters.${index}`, code }]);

export function assertOp(type: FilterType, op: string, index: number): void {
  if (!(FILTER_OPS[type] as readonly string[]).includes(op)) {
    throw filterError(index, 'invalid_operator');
  }
}

export function assertIds(values: string[], index: number): void {
  if (!values.every(isUuid)) throw filterError(index, 'invalid');
}

const NONE: Where = { id: { in: [] } };

/** Filtro sobre una columna con valores de un conjunto. "No es X" incluye los que no tienen valor. */
export function selectWhere(field: string, op: string, values: string[], nullable: boolean): Where {
  if (op === 'empty') return nullable ? { [field]: null } : NONE;
  if (op === 'not_empty') return nullable ? { [field]: { not: null } } : {};
  if (op === 'eq') return { [field]: { in: values } };
  return nullable
    ? { OR: [{ [field]: { notIn: values } }, { [field]: null }] }
    : { [field]: { notIn: values } };
}

export function enumWhere(
  field: string,
  op: string,
  values: string[],
  allowed: readonly string[],
  index: number,
): Where {
  if (!values.every((v) => allowed.includes(v))) throw filterError(index, 'invalid');
  return selectWhere(field, op, values, false);
}

/** Los días se interpretan en la zona de quien consulta. */
export function dateWhere(
  field: string,
  op: string,
  value: string | undefined,
  ctx: { now: Date; timezone: string },
  index: number,
  nullable: boolean,
): Where {
  if (op === 'empty') return nullable ? { [field]: null } : NONE;
  if (op === 'not_empty') return nullable ? { [field]: { not: null } } : {};
  if (op === 'within_days' || op === 'not_within_days') {
    const since = new Date(ctx.now.getTime() - dayCount(value, index) * DAY_MS);
    if (op === 'within_days') return { [field]: { gte: since } };
    const before = { [field]: { lt: since } };
    return nullable ? { OR: [before, { [field]: null }] } : before;
  }
  if (!isDay(value)) throw filterError(index, 'invalid_date');
  return {
    [field]:
      op === 'on_or_after'
        ? { gte: startOfDay(value, ctx.timezone) }
        : { lt: startOfDay(value, ctx.timezone, 1) },
  };
}

export const isDay = (v: string | undefined): v is string =>
  v !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

export function dayCount(value: string | undefined, index: number): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 3650) throw filterError(index, 'invalid_number');
  return n;
}
