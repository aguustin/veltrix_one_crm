import { FILTER_ME, type FilterCondition, type Sort } from '@crm/contracts';
import type { ListQuery } from '@/lib/customers';
import type { ListOptions } from '@/lib/use-list-state';

export const LIST_TABS = ['all', 'companies', 'people', 'mine'] as const;
export type ListTab = (typeof LIST_TABS)[number];

export const CUSTOMER_LIST: ListOptions<ListTab> = {
  path: '/customers',
  tabs: LIST_TABS,
  columnsKey: 'crm.customers.columns',
  columns: [
    { id: 'name' },
    { id: 'relationshipStatus' },
    { id: 'company' },
    { id: 'owner' },
    { id: 'team' },
    { id: 'tags' },
    { id: 'lastInteractionAt' },
    { id: 'nextActivityAt' },
  ],
};

/** La pestaña se traduce en condiciones; "Mis clientes" son los que tengo a cargo y ya compraron. */
export function toQuery(tab: ListTab, q: string, filters: FilterCondition[], sort: Sort[]) {
  const query: ListQuery = {
    filters: [
      ...filters,
      ...(tab === 'mine'
        ? [
            { field: 'ownerId', op: 'eq' as const, value: FILTER_ME },
            { field: 'relationshipStatus', op: 'eq' as const, value: 'customer' },
          ]
        : []),
    ],
    sort,
    ...(tab === 'companies' ? { kind: 'company' as const } : {}),
    ...(tab === 'people' ? { kind: 'person' as const } : {}),
    ...(q.trim() ? { q: q.trim() } : {}),
  };
  return query;
}
