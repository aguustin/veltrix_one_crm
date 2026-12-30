import {
  ErrorCode,
  OPPORTUNITY_FILTERS,
  OPPORTUNITY_SORTS,
  type FilterItem,
  type CustomFieldDto,
  type FilterType,
  type OpportunityTab,
  type Sort,
} from '@crm/contracts';
import { Prisma } from '@crm/db';
import { addDays } from '@crm/shared';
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
import { dayDate } from './money';

type Where = Prisma.OpportunityWhereInput;

export interface FilterContext {
  /** Campos personalizados filtrables que puede ver quien consulta. */
  fields?: CustomFieldDto[];
  memberId: string;
  now: Date;
  timezone: string;
  /** Hoy en la zona de la organización (AAAA-MM-DD). */
  today: string;
}

/** Traduce el DSL de filtros. Rechaza campos y operadores desconocidos. */
export function opportunityWhere(conditions: readonly FilterItem[], ctx: FilterContext): Where[] {
  return withGroups(conditions, (c, i): Where => {
    if (c.field.startsWith('cf:')) {
      return customCondition(c, { ...ctx, fields: ctx.fields ?? [] }, i) as Where;
    }
    const type = (OPPORTUNITY_FILTERS as Record<string, FilterType>)[c.field];
    if (!type) throw filterError(i, 'unknown_field');
    assertOp(type, c.op, i);
    const values = conditionValues(c, ctx.memberId);
    return fieldWhere(c.field as keyof typeof OPPORTUNITY_FILTERS, c.op, values, ctx, i);
  });
}

function fieldWhere(
  field: keyof typeof OPPORTUNITY_FILTERS,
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
    case 'dealType':
    case 'currency':
      return selectWhere(field, op, values, field === 'currency');
    case 'atRisk': {
      const v = values[0];
      if (v !== 'true' && v !== 'false') throw filterError(i, 'invalid_value');
      return { atRisk: v === 'true', status: 'open' };
    }
    case 'amount': {
      if (op === 'empty') return { amount: null };
      if (op === 'not_empty') return { amount: { not: null } };
      const raw = values[0] ?? '';
      if (!/^\d{1,16}(\.\d{1,2})?$/.test(raw)) throw filterError(i, 'invalid_value');
      const value = new Prisma.Decimal(raw);
      return { amount: op === 'gte' ? { gte: value } : op === 'lte' ? { lte: value } : value };
    }
    case 'expectedCloseDate':
      return dayWhere(op, values[0], ctx, i);
    case 'createdAt':
    case 'stageEnteredAt':
      return dateWhere(field, op, values[0], ctx, i, false);
    case 'closedAt':
    case 'lastInteractionAt':
    case 'nextActivityAt':
      return dateWhere(field, op, values[0], ctx, i, true);
    default:
      assertIds(values, i);
      return selectWhere(
        field,
        op,
        values,
        field === 'teamId' || field === 'sourceId' || field === 'lostReasonId',
      );
  }
}

/** La fecha de cierre estimada es un día, no un instante: se compara sin zona horaria. */
function dayWhere(op: string, value: string | undefined, ctx: FilterContext, i: number): Where {
  if (op === 'empty') return { expectedCloseDate: null };
  if (op === 'not_empty') return { expectedCloseDate: { not: null } };
  if (op === 'within_days' || op === 'not_within_days') {
    const days = Number(value);
    if (!Number.isInteger(days) || days < 0) throw filterError(i, 'invalid_value');
    const range = { gte: dayDate(ctx.today), lte: dayDate(addDays(ctx.today, days)) };
    return op === 'within_days'
      ? { expectedCloseDate: range }
      : { NOT: { expectedCloseDate: range } };
  }
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw filterError(i, 'invalid_value');
  return {
    expectedCloseDate: op === 'on_or_after' ? { gte: dayDate(value) } : { lte: dayDate(value) },
  };
}

/** Primer y último día del mes en curso. */
export function currentMonth(today: string): { start: string; end: string } {
  const start = `${today.slice(0, 7)}-01`;
  const next = new Date(dayDate(start));
  next.setUTCMonth(next.getUTCMonth() + 1);
  return { start, end: addDays(next.toISOString().slice(0, 10), -1) };
}

/** Pestañas rápidas (docs/ux-ui.md §7.4). Estancada y sin próxima actividad son independientes (V06). */
export function tabWhere(tab: OpportunityTab, ctx: FilterContext): Where {
  const open = { status: 'open' } satisfies Where;
  switch (tab) {
    case 'open':
      return open;
    case 'mine':
      return { ...open, ownerId: ctx.memberId };
    case 'stalled':
      return { ...open, isStalled: true };
    case 'closing_this_month': {
      const { start, end } = currentMonth(ctx.today);
      return { ...open, expectedCloseDate: { gte: dayDate(start), lte: dayDate(end) } };
    }
    case 'no_next_activity':
      return { ...open, nextActivityAt: null };
    case 'won':
      return { status: 'won' };
    case 'lost':
      return { status: 'lost' };
    default:
      return {};
  }
}

const SORT_COLUMNS: Record<(typeof OPPORTUNITY_SORTS)[number], Omit<KeysetColumn, 'dir'>> = {
  name: { field: 'nameKey' },
  amount: { field: 'amount', nullable: true },
  expectedCloseDate: { field: 'expectedCloseDate', date: true, nullable: true },
  closedAt: { field: 'closedAt', date: true, nullable: true },
  createdAt: { field: 'createdAt', date: true },
  updatedAt: { field: 'updatedAt', date: true },
  stageEnteredAt: { field: 'stageEnteredAt', date: true },
  nextActivityAt: { field: 'nextActivityAt', date: true, nullable: true },
  lastInteractionAt: { field: 'lastInteractionAt', date: true, nullable: true },
};

/** Por defecto, las más recientes primero. */
export function opportunitySort(sort: Sort[]): KeysetColumn[] {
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
