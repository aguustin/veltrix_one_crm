import {
  CUSTOMER_FILTERS,
  CUSTOMER_SORTS,
  ErrorCode,
  FILTER_ME,
  FILTER_OPS,
  RelationshipStatus,
  type CustomFieldDto,
  type FilterItem,
  type FilterType,
  type Sort,
} from '@crm/contracts';
import { Prisma } from '@crm/db';
import {
  assertIds,
  assertOp,
  dateWhere,
  enumWhere,
  filterError,
  selectWhere,
} from '../../core/db/filter-where';
import { customFieldWhere, customFilterType, withGroups } from '../../core/db/custom-field-where';
import type { KeysetColumn } from '../../core/db/keyset';
import { AppError } from '../../core/errors/app-error';

type Where = Prisma.PartyWhereInput;

export interface FilterContext {
  memberId: string;
  now: Date;
  /** Zona de quien consulta: "desde el 3 de mayo" empieza en su medianoche. */
  timezone: string;
  /** Campos personalizados que puede ver. */
  fields: CustomFieldDto[];
}

export { customFilterType };

/** Traduce el DSL de filtros a condiciones de Prisma. Rechaza campos y operadores desconocidos. */
export function customerWhere(conditions: readonly FilterItem[], ctx: FilterContext): Where[] {
  return withGroups(conditions, (condition, i): Where => {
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
        OR: usable.map((d) => ({
          // El campo pertenece a un solo tipo de registro.
          AND: [
            { kind: d.entityType },
            customFieldWhere(d, customFilterType(d.fieldType), condition.op, values, ctx, i),
          ],
        })),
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
