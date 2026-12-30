import {
  ErrorCode,
  LEAD_FILTERS,
  LEAD_SORTS,
  LEAD_UNCONTACTED_HOURS,
  type FilterItem,
  type CustomFieldDto,
  type FilterType,
  type LeadTab,
  type Sort,
} from '@crm/contracts';
import type { Prisma } from '@crm/db';
import {
  assertIds,
  assertOp,
  dateWhere,
  filterError,
  selectWhere,
} from '../../core/db/filter-where';
import { conditionValues, customCondition, withGroups } from '../../core/db/custom-field-where';
import type { KeysetColumn } from '../../core/db/keyset';
import { AppError } from '../../core/errors/app-error';

type Where = Prisma.LeadWhereInput;
const HOUR_MS = 60 * 60 * 1000;

export interface FilterContext {
  /** Campos personalizados filtrables que puede ver quien consulta. */
  fields?: CustomFieldDto[];
  memberId: string;
  now: Date;
  timezone: string;
}

/** Traduce el DSL de filtros. Rechaza campos y operadores desconocidos. */
export function leadWhere(conditions: readonly FilterItem[], ctx: FilterContext): Where[] {
  return withGroups(conditions, (c, i): Where => {
    if (c.field.startsWith('cf:')) {
      return customCondition(c, { ...ctx, fields: ctx.fields ?? [] }, i) as Where;
    }
    const type = (LEAD_FILTERS as Record<string, FilterType>)[c.field];
    if (!type) throw filterError(i, 'unknown_field');
    assertOp(type, c.op, i);
    const values = conditionValues(c, ctx.memberId);
    return fieldWhere(c.field as keyof typeof LEAD_FILTERS, c.op, values, ctx, i);
  });
}

function fieldWhere(
  field: keyof typeof LEAD_FILTERS,
  op: string,
  values: string[],
  ctx: FilterContext,
  i: number,
): Where {
  switch (field) {
    case 'tagId':
      assertIds(values, i);
      if (op === 'empty') return { tags: { none: {} } };
      if (op === 'not_empty') return { tags: { some: {} } };
      return { tags: { [op === 'eq' ? 'some' : 'none']: { tagId: { in: values } } } };
    case 'city':
      if (op === 'empty') return { city: null };
      if (op === 'not_empty') return { city: { not: null } };
      if (op === 'eq') return { city: { in: values, mode: 'insensitive' } };
      return { OR: values.map((v) => ({ city: { contains: v, mode: 'insensitive' as const } })) };
    case 'countryCode':
    case 'priority':
      return selectWhere(field, op, values, true);
    case 'score': {
      if (op === 'empty') return { score: null };
      if (op === 'not_empty') return { score: { not: null } };
      const n = Number(values[0]);
      if (!Number.isInteger(n) || n < 0 || n > 100) throw filterError(i, 'invalid_value');
      return { score: op === 'gte' ? { gte: n } : op === 'lte' ? { lte: n } : n };
    }
    case 'createdAt':
    case 'statusChangedAt':
      return dateWhere(field, op, values[0], ctx, i, false);
    case 'lastInteractionAt':
    case 'nextActivityAt':
    case 'convertedAt':
    case 'disqualifiedAt':
      return dateWhere(field, op, values[0], ctx, i, true);
    default:
      assertIds(values, i);
      return selectWhere(
        field,
        op,
        values,
        field === 'teamId' || field === 'sourceId' || field === 'disqualifyReasonId',
      );
  }
}

/**
 * Pestañas rápidas. "Abiertos" incluye a los calificados: todavía no se convirtieron ni se
 * descartaron.
 */
export function tabWhere(tab: LeadTab, ctx: FilterContext): Where {
  const active = { status: { category: { in: ['open', 'qualified'] } } } satisfies Where;
  switch (tab) {
    case 'open':
      return active;
    case 'mine':
      return { ...active, ownerId: ctx.memberId };
    case 'uncontacted':
      return {
        status: { category: 'open' },
        firstContactedAt: null,
        createdAt: { lt: new Date(ctx.now.getTime() - LEAD_UNCONTACTED_HOURS * HOUR_MS) },
      };
    case 'converted':
      return { status: { category: 'converted' } };
    case 'disqualified':
      return { status: { category: 'disqualified' } };
    default:
      return {};
  }
}

const SORT_COLUMNS: Record<(typeof LEAD_SORTS)[number], Omit<KeysetColumn, 'dir'>> = {
  name: { field: 'nameKey' },
  createdAt: { field: 'createdAt', date: true },
  updatedAt: { field: 'updatedAt', date: true },
  statusChangedAt: { field: 'statusChangedAt', date: true },
  lastInteractionAt: { field: 'lastInteractionAt', date: true, nullable: true },
  nextActivityAt: { field: 'nextActivityAt', date: true, nullable: true },
  score: { field: 'score', nullable: true },
};

/** Por defecto, los más recientes primero. */
export function leadSort(sort: Sort[]): KeysetColumn[] {
  const wanted = sort.length > 0 ? sort : [{ field: 'createdAt', dir: 'desc' as const }];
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
