import {
  CUSTOMER_FILTERS,
  CUSTOMER_SORTS,
  ErrorCode,
  FILTER_ME,
  FILTER_OPS,
  RelationshipStatus,
  type CustomFieldDto,
  type FieldType,
  type FilterCondition,
  type FilterType,
  type Sort,
} from '@crm/contracts';
import { Prisma } from '@crm/db';
import { startOfDay } from '@crm/shared';
import {
  assertIds,
  assertOp,
  dateWhere,
  dayCount,
  enumWhere,
  filterError,
  isDay,
  selectWhere,
} from '../../core/db/filter-where';
import type { KeysetColumn } from '../../core/db/keyset';
import { AppError } from '../../core/errors/app-error';

const DAY_MS = 24 * 60 * 60 * 1000;
type Where = Prisma.PartyWhereInput;

export interface FilterContext {
  memberId: string;
  now: Date;
  /** Zona de quien consulta: "desde el 3 de mayo" empieza en su medianoche. */
  timezone: string;
  /** Campos personalizados que puede ver. */
  fields: CustomFieldDto[];
}

export function customFilterType(type: FieldType): FilterType {
  if (type === 'number' || type === 'currency' || type === 'percent') return 'number';
  if (type === 'date' || type === 'datetime') return 'date';
  if (type === 'boolean') return 'boolean';
  return ['select', 'multiselect', 'member', 'record_ref'].includes(type) ? 'select' : 'text';
}

/** Traduce el DSL de filtros a condiciones de Prisma. Rechaza campos y operadores desconocidos. */
export function customerWhere(conditions: FilterCondition[], ctx: FilterContext): Where[] {
  return conditions.map((condition, i) => {
    const values = [condition.value ?? []].flat().map((v) => (v === FILTER_ME ? ctx.memberId : v));
    if (condition.field.startsWith('cf:')) {
      // Empresas y personas pueden tener un campo con la misma clave: se filtra por ambos.
      const defs = ctx.fields.filter((f) => f.key === condition.field.slice(3) && f.isFilterable);
      if (defs.length === 0) throw filterError(i, 'unknown_field');
      const usable = defs.filter((d) =>
        (FILTER_OPS[customFilterType(d.fieldType)] as readonly string[]).includes(condition.op),
      );
      if (usable.length === 0) throw filterError(i, 'invalid_operator');
      return {
        OR: usable.map((d) =>
          customWhere(d, customFilterType(d.fieldType), condition.op, values, ctx, i),
        ),
      };
    }
    const type = (CUSTOMER_FILTERS as Record<string, FilterType>)[condition.field];
    if (!type) throw filterError(i, 'unknown_field');
    assertOp(type, condition.op, i);
    return nativeWhere(
      condition.field as keyof typeof CUSTOMER_FILTERS,
      condition.op,
      values,
      ctx,
      i,
    );
  });
}

function nativeWhere(
  field: keyof typeof CUSTOMER_FILTERS,
  op: string,
  values: string[],
  ctx: FilterContext,
  i: number,
): Where {
  switch (field) {
    case 'relationshipStatus':
      return enumWhere(field, op, values, RelationshipStatus.options, i);
    case 'ownerId':
    case 'teamId':
    case 'industryId':
    case 'segmentId':
      assertIds(values, i);
      return selectWhere(field, op, values, field !== 'ownerId');
    case 'sizeId': {
      assertIds(values, i);
      const company = selectWhere('sizeId', op, values, true) as Prisma.CompanyWhereInput;
      return op === 'empty' || op === 'neq'
        ? { OR: [{ company: null }, { company }] }
        : { company };
    }
    case 'tagId':
      assertIds(values, i);
      if (op === 'empty') return { tags: { none: {} } };
      if (op === 'not_empty') return { tags: { some: {} } };
      return { tags: { [op === 'eq' ? 'some' : 'none']: { tagId: { in: values } } } };
    case 'city':
      if (op === 'empty') return { addresses: { none: { city: { not: null } } } };
      if (op === 'not_empty') return { addresses: { some: { city: { not: null } } } };
      return {
        addresses: {
          some:
            op === 'eq'
              ? { city: { in: values, mode: 'insensitive' } }
              : {
                  OR: values.map((v) => ({ city: { contains: v, mode: 'insensitive' as const } })),
                },
        },
      };
    case 'countryCode':
      if (op === 'empty') return { addresses: { none: { countryCode: { not: null } } } };
      if (op === 'not_empty') return { addresses: { some: { countryCode: { not: null } } } };
      return { addresses: { [op === 'eq' ? 'some' : 'none']: { countryCode: { in: values } } } };
    case 'lastInteractionAt':
    case 'nextActivityAt':
      return dateWhere(field, op, values[0], ctx, i, true);
    case 'createdAt':
    case 'updatedAt':
      return dateWhere(field, op, values[0], ctx, i, false);
  }
}

function customWhere(
  def: CustomFieldDto,
  type: FilterType,
  op: string,
  values: string[],
  ctx: FilterContext,
  i: number,
): Where {
  const path = [def.key];
  const on = (filter: Omit<Prisma.JsonFilter, 'path'>): Where => ({
    customFields: { path, ...filter } as Prisma.JsonFilter,
  });
  // El campo pertenece a un solo tipo de registro.
  const ofKind = (where: Where): Where => ({ AND: [{ kind: def.entityType }, where] });
  // Los valores vacíos no se guardan: la clave no existe.
  const empty = on({ equals: Prisma.DbNull });
  if (op === 'empty') return ofKind(empty);
  if (op === 'not_empty') return ofKind({ NOT: empty });

  switch (type) {
    case 'boolean': {
      const yes = values[0] === 'true';
      const match = on({ equals: yes });
      // Sin valor equivale a "No".
      return ofKind(yes ? match : { OR: [match, empty] });
    }
    case 'number': {
      const n = Number(values[0]);
      if (values[0]?.trim() === '' || !Number.isFinite(n)) throw filterError(i, 'invalid_number');
      return ofKind(on({ [op === 'eq' ? 'equals' : op]: n }));
    }
    case 'text':
      return ofKind({
        OR: values.map((v) =>
          op === 'eq'
            ? on({ equals: v })
            : on({ string_contains: v, mode: 'insensitive' } as Prisma.JsonFilter),
        ),
      });
    case 'select': {
      const match: Where = {
        OR: values.map((v) =>
          def.fieldType === 'multiselect' ? on({ array_contains: [v] }) : on({ equals: v }),
        ),
      };
      return ofKind(op === 'eq' ? match : { OR: [empty, { NOT: match }] });
    }
    case 'date': {
      // Fechas e instantes ISO se comparan bien como texto.
      const format = (d: Date) =>
        def.fieldType === 'date' ? d.toISOString().slice(0, 10) : d.toISOString();
      if (op === 'within_days' || op === 'not_within_days') {
        const since = format(new Date(ctx.now.getTime() - dayCount(values[0], i) * DAY_MS));
        return ofKind(
          op === 'within_days' ? on({ gte: since }) : { OR: [on({ lt: since }), empty] },
        );
      }
      const day = values[0];
      if (!isDay(day)) throw filterError(i, 'invalid_date');
      if (def.fieldType === 'date') {
        return ofKind(on(op === 'on_or_after' ? { gte: day } : { lte: day }));
      }
      return ofKind(
        on(
          op === 'on_or_after'
            ? { gte: format(startOfDay(day, ctx.timezone)) }
            : { lt: format(startOfDay(day, ctx.timezone, 1)) },
        ),
      );
    }
  }
}

const SORT_COLUMNS: Record<(typeof CUSTOMER_SORTS)[number], Omit<KeysetColumn, 'dir'>> = {
  name: { field: 'nameKey' },
  createdAt: { field: 'createdAt', date: true },
  updatedAt: { field: 'updatedAt', date: true },
  lastInteractionAt: { field: 'lastInteractionAt', date: true, nullable: true },
  nextActivityAt: { field: 'nextActivityAt', date: true, nullable: true },
};

export function customerSort(sort: Sort[]): KeysetColumn[] {
  const wanted: Sort[] = sort.length > 0 ? sort : [{ field: 'name', dir: 'asc' }];
  return wanted.map(({ field, dir }, i) => {
    const column = SORT_COLUMNS[field as keyof typeof SORT_COLUMNS];
    if (!column || wanted.findIndex((s) => s.field === field) !== i) {
      throw new AppError(ErrorCode.validationFailed, undefined, [
        { path: `sort.${i}`, code: 'unknown_field' },
      ]);
    }
    return { ...column, dir };
  });
}
