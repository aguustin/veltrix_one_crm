import {
  ACTIVITY_FILTERS,
  ACTIVITY_SORTS,
  ActivityPriority,
  ActivityStatus,
  ActivityType,
  ErrorCode,
  flatConditions,
  FILTER_ME,
  type ActivityTab,
  type FilterItem,
  type FilterType,
  type Sort,
} from '@crm/contracts';
import type { Prisma } from '@crm/db';
import {
  assertIds,
  assertOp,
  dateWhere,
  enumWhere,
  filterError,
  selectWhere,
} from '../../core/db/filter-where';
import { withGroups } from '../../core/db/custom-field-where';
import type { KeysetColumn } from '../../core/db/keyset';
import { AppError } from '../../core/errors/app-error';

type Where = Prisma.ActivityWhereInput;

export interface FilterContext {
  memberId: string;
  now: Date;
  timezone: string;
}

export function activityWhere(conditions: readonly FilterItem[], ctx: FilterContext): Where[] {
  return withGroups(conditions, (c, i): Where => {
    const type = (ACTIVITY_FILTERS as Record<string, FilterType>)[c.field];
    if (!type) throw filterError(i, 'unknown_field');
    assertOp(type, c.op, i);
    const values = [c.value ?? []].flat().map((v) => (v === FILTER_ME ? ctx.memberId : v));
    return fieldWhere(c.field as keyof typeof ACTIVITY_FILTERS, c.op, values, ctx, i);
  });
}

function fieldWhere(
  field: keyof typeof ACTIVITY_FILTERS,
  op: string,
  values: string[],
  ctx: FilterContext,
  i: number,
): Where {
  switch (field) {
    case 'type':
      return enumWhere(field, op, values, ActivityType.options, i);
    case 'status':
      return enumWhere(field, op, values, ActivityStatus.options, i);
    case 'priority':
      return enumWhere(field, op, values, ActivityPriority.options, i);
    case 'customerId':
      assertIds(values, i);
      if (op === 'empty') return { links: { none: {} } };
      if (op === 'not_empty') return { links: { some: {} } };
      return { links: { [op === 'eq' ? 'some' : 'none']: { partyId: { in: values } } } };
    case 'leadId':
      assertIds(values, i);
      if (op === 'empty') return { links: { none: { leadId: { not: null } } } };
      if (op === 'not_empty') return { links: { some: { leadId: { not: null } } } };
      return { links: { [op === 'eq' ? 'some' : 'none']: { leadId: { in: values } } } };
    case 'opportunityId':
      assertIds(values, i);
      if (op === 'empty') return { links: { none: { opportunityId: { not: null } } } };
      if (op === 'not_empty') return { links: { some: { opportunityId: { not: null } } } };
      return { links: { [op === 'eq' ? 'some' : 'none']: { opportunityId: { in: values } } } };
    case 'dueAt':
    case 'completedAt':
      return dateWhere(field, op, values[0], ctx, i, true);
    default:
      assertIds(values, i);
      return selectWhere(field, op, values, field !== 'ownerId');
  }
}

/**
 * Filtros rápidos. Todos menos "Completadas" muestran sólo pendientes, salvo que se filtre por
 * estado.
 */
export function tabWhere(tab: ActivityTab, conditions: readonly FilterItem[], ctx: FilterContext) {
  const byTab: Record<ActivityTab, Where> = {
    all: {},
    mine: { ownerId: ctx.memberId },
    assigned_by_me: { assignedBy: ctx.memberId, ownerId: { not: ctx.memberId } },
    // El alcance de quien consulta ya limita a su equipo.
    team: { ownerId: { not: ctx.memberId } },
    overdue: { dueAt: { lt: ctx.now } },
    completed: { status: 'completed' },
  };
  const pending =
    tab !== 'completed' && !flatConditions(conditions).some((c) => c.field === 'status')
      ? { status: 'planned' as const }
      : {};
  return [byTab[tab], pending];
}

const SORT_COLUMNS: Record<(typeof ACTIVITY_SORTS)[number], Omit<KeysetColumn, 'dir'>> = {
  dueAt: { field: 'dueAt', date: true, nullable: true },
  completedAt: { field: 'completedAt', date: true, nullable: true },
  createdAt: { field: 'createdAt', date: true },
  subject: { field: 'subject' },
};

export function activitySort(sort: Sort[], tab: ActivityTab): KeysetColumn[] {
  const byDefault: Sort =
    tab === 'completed' ? { field: 'completedAt', dir: 'desc' } : { field: 'dueAt', dir: 'asc' };
  const wanted = sort.length > 0 ? sort : [byDefault];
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
