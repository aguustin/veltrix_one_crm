import {
  FILTER_ME,
  isFilterGroup,
  type CustomFieldDto,
  type FieldType,
  type FilterCondition,
  type FilterItem,
  type FilterType,
} from '@crm/contracts';
import { Prisma } from '@crm/db';
import { startOfDay } from '@crm/shared';
import { assertOp, dayCount, filterError, isDay } from './filter-where';

const DAY_MS = 24 * 60 * 60 * 1000;
type Where = Record<string, unknown>;

export interface CustomFilterContext {
  memberId: string;
  now: Date;
  timezone: string;
  /** Campos personalizados que puede ver quien consulta. */
  fields: CustomFieldDto[];
}

export function customFilterType(type: FieldType): FilterType {
  if (type === 'number' || type === 'currency' || type === 'percent') return 'number';
  if (type === 'date' || type === 'datetime') return 'date';
  if (type === 'boolean') return 'boolean';
  return ['select', 'multiselect', 'member', 'record_ref'].includes(type) ? 'select' : 'text';
}

/**
 * Traduce los filtros a condiciones: cada grupo O (`any`) se vuelve un OR de sus condiciones.
 * `one` traduce una condición; `i` es la posición en la lista, para los errores.
 */
export function withGroups<W>(
  items: readonly FilterItem[],
  one: (condition: FilterCondition, i: number) => W,
): W[] {
  return items.map((item, i) =>
    isFilterGroup(item) ? ({ OR: item.any.map((c) => one(c, i)) } as W) : one(item, i),
  );
}

/** Valores de la condición, con "yo" resuelto. */
export const conditionValues = (c: FilterCondition, memberId: string): string[] =>
  [c.value ?? []].flat().map((v) => (v === FILTER_ME ? memberId : v));

/** `cf:<clave>` de un campo filtrable de la entidad. */
export function customCondition(
  condition: FilterCondition,
  ctx: CustomFilterContext,
  i: number,
): Where {
  const def = ctx.fields.find((f) => f.key === condition.field.slice(3) && f.isFilterable);
  if (!def) throw filterError(i, 'unknown_field');
  const type = customFilterType(def.fieldType);
  assertOp(type, condition.op, i);
  return customFieldWhere(
    def,
    type,
    condition.op,
    conditionValues(condition, ctx.memberId),
    ctx,
    i,
  );
}

/**
 * Condición sobre un campo personalizado (`custom_fields` jsonb). Los valores vacíos no se guardan: la
 * clave no existe.
 */
export function customFieldWhere(
  def: CustomFieldDto,
  type: FilterType,
  op: string,
  values: string[],
  ctx: Pick<CustomFilterContext, 'now' | 'timezone'>,
  i: number,
): Where {
  const path = [def.key];
  const on = (filter: Omit<Prisma.JsonFilter, 'path'>): Where => ({
    customFields: { path, ...filter } as Prisma.JsonFilter,
  });
  const empty = on({ equals: Prisma.DbNull });
  if (op === 'empty') return empty;
  if (op === 'not_empty') return { NOT: empty };

  switch (type) {
    case 'boolean': {
      const yes = values[0] === 'true';
      const match = on({ equals: yes });
      // Sin valor equivale a "No".
      return yes ? match : { OR: [match, empty] };
    }
    case 'number': {
      const n = Number(values[0]);
      if (values[0]?.trim() === '' || !Number.isFinite(n)) throw filterError(i, 'invalid_number');
      return on({ [op === 'eq' ? 'equals' : op]: n });
    }
    case 'text':
      return {
        OR: values.map((v) =>
          op === 'eq'
            ? on({ equals: v })
            : on({ string_contains: v, mode: 'insensitive' } as Prisma.JsonFilter),
        ),
      };
    case 'select': {
      const match: Where = {
        OR: values.map((v) =>
          def.fieldType === 'multiselect' ? on({ array_contains: [v] }) : on({ equals: v }),
        ),
      };
      return op === 'eq' ? match : { OR: [empty, { NOT: match }] };
    }
    case 'date': {
      // Fechas e instantes ISO se comparan bien como texto.
      const format = (d: Date) =>
        def.fieldType === 'date' ? d.toISOString().slice(0, 10) : d.toISOString();
      if (op === 'within_days' || op === 'not_within_days') {
        const since = format(new Date(ctx.now.getTime() - dayCount(values[0], i) * DAY_MS));
        return op === 'within_days' ? on({ gte: since }) : { OR: [on({ lt: since }), empty] };
      }
      const day = values[0];
      if (!isDay(day)) throw filterError(i, 'invalid_date');
      if (def.fieldType === 'date') {
        return on(op === 'on_or_after' ? { gte: day } : { lte: day });
      }
      return on(
        op === 'on_or_after'
          ? { gte: format(startOfDay(day, ctx.timezone)) }
          : { lt: format(startOfDay(day, ctx.timezone, 1)) },
      );
    }
  }
}
