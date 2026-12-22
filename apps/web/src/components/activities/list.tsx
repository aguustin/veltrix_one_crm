'use client';

import {
  ACTIVITY_FILTERS,
  GROUP_FIELDS,
  type ActivityTab,
  type ActivityPriority,
  type ActivityRow,
  type ActivityStatus,
  type ActivityType,
  isFilterGroup,
  type FilterCondition,
  type FilterItem,
  type ListKey,
  type Sort,
} from '@crm/contracts';
import {
  Button,
  cn,
  DataTable,
  EmptyState,
  FilterBar,
  MultiSelect,
  Segmented,
  type ColumnDef,
  type FilterFieldDef,
  type TableColumn,
} from '@crm/ui';
import { CalendarDays, SearchX } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Member, When } from '@/components/customers/bits';
import { GroupBySelect, GroupedTable, groupFilter } from '@/components/grouped-table';
import { OwnerFacet, useFilterTools } from '@/components/customers/filters';
import { ExportButton } from '@/components/export-button';
import { ImportLink } from '@/components/imports/new';
import { LoadError } from '@/components/load-error';
import { SavedViews } from '@/components/saved-views';
import { useActivities } from '@/lib/activities';
import { useLookups } from '@/lib/customers';
import { useDebounced } from '@/lib/use-debounced';
import { useFormat } from '@/lib/use-format';
import { useLabel } from '@/lib/use-label';
import { useListState, type ListOptions } from '@/lib/use-list-state';
import {
  ActivityLink,
  ActivityRecords,
  CompleteCheckbox,
  PriorityBadge,
  RecurringIcon,
  StatusBadge,
  TypeIcon,
  useActivityWhen,
} from './bits';
import { useActivityUi } from './ui-context';

const TABS = ['mine', 'assigned_by_me', 'team', 'overdue', 'completed', 'all'] as const;
const ACTIVITY_LIST: ListOptions<ActivityTab> = {
  path: '/activities',
  tabs: TABS,
  columnsKey: 'crm.activities.columns',
  columns: [
    { id: 'subject' },
    { id: 'customer' },
    { id: 'dueAt' },
    { id: 'status' },
    { id: 'owner' },
    { id: 'priority' },
  ],
};
const TYPES: ActivityType[] = ['call', 'meeting', 'email', 'task'];
const STATUSES: ActivityStatus[] = ['planned', 'completed', 'cancelled'];
const PRIORITIES: ActivityPriority[] = ['high', 'normal', 'low'];

const FACETS = ['type', 'status', 'ownerId'];
const isFacet = (c: FilterItem): c is FilterCondition =>
  !isFilterGroup(c) && c.op === 'eq' && FACETS.includes(c.field);

export function ActivityList() {
  const t = useTranslations('activities');
  const ui = useActivityUi();
  const format = useFormat();
  const state = useListState(ACTIVITY_LIST);
  const { tab, filters, sort, q, set } = state;
  const [text, setText] = useState(q);
  const search = useDebounced(text);
  useEffect(() => setText(q), [q]);
  useEffect(() => {
    if (search !== (new URLSearchParams(window.location.search).get('q') ?? ''))
      set({ q: search || null });
  }, [search, set]);

  const query = useMemo(
    () => ({ tab, filters, sort, ...(q.trim() ? { q: q.trim() } : {}) }),
    [tab, filters, sort, q],
  );
  const fields = useFilterFields();
  const groupBy = GROUP_FIELDS.activities.find((f) => f === state.groupBy) ?? null;
  const activities = useActivities(query, 50, groupBy === null);
  const pages = activities.data?.pages;
  const rows = useMemo(() => pages?.flatMap((p) => p.items) ?? [], [pages]);
  const columns = useColumns();
  const total = pages?.[0]?.total;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Segmented
          label={t('tabsLabel')}
          value={tab}
          onChange={(v) => set({ tab: v === TABS[0] ? null : v })}
          options={TABS.map((x) => ({ value: x, label: t(`listTabs.${x}`) }))}
        />
        <SavedViews
          entity="activities"
          current={state.view}
          config={state.config}
          onApply={state.applyView}
        />
        <GroupBySelect
          fields={GROUP_FIELDS.activities.map((f) => ({
            value: f,
            label: fields.find((x) => x.field === f)?.label ?? f,
          }))}
          value={groupBy}
          onChange={(v) => set({ group: v })}
        />
        <ImportLink entity="activities" />
        <ExportButton entity="activities" query={query} visible={state.columns.map((c) => c.id)} />
      </div>
      <Filters q={text} onSearch={setText} filters={filters} onChange={state.setFilters} />
      {activities.error && !activities.data ? (
        <LoadError error={activities.error} retry={activities.refetch} />
      ) : groupBy ? (
        <GroupedTable
          path="activities"
          query={{ tab, filters, ...(q.trim() ? { q: q.trim() } : {}) }}
          groupBy={groupBy}
          field={fields.find((f) => f.field === groupBy)}
        >
          {(key) => (
            <ActivityGroupRows
              query={{ ...query, filters: [...filters, groupFilter(groupBy, key)] }}
              columns={columns}
              view={state.columns}
              onViewChange={state.setColumns}
              onSortChange={(next) => state.setSort(next)}
              onOpen={(id) => ui.open(id)}
            />
          )}
        </GroupedTable>
      ) : (
        <DataTable<ActivityRow>
          caption={t('title')}
          columns={columns}
          data={rows}
          getRowId={(r) => r.id}
          loading={activities.isPending}
          fill
          keyboard
          columnMenu
          view={state.columns}
          onViewChange={state.setColumns}
          sort={sort}
          onSortChange={(next) => state.setSort(next as Sort[])}
          onRowClick={(r) => ui.open(r.id)}
          toolbar={
            <span className="text-ink-2 text-sm" role="status">
              {total === null || total === undefined
                ? null
                : t(pages?.[0]?.totalCapped ? 'totalCapped' : 'total', {
                    count: total,
                    value: format.number(total),
                  })}
            </span>
          }
          hasMore={activities.hasNextPage}
          loadingMore={activities.isFetchingNextPage}
          onLoadMore={() => void activities.fetchNextPage()}
          empty={
            filters.length > 0 || q ? (
              <EmptyState
                icon={SearchX}
                title={t('emptyFiltered')}
                actions={
                  <Button
                    onClick={() => {
                      setText('');
                      set({ q: null, filters: null });
                    }}
                  >
                    {t('clearFilters')}
                  </Button>
                }
              />
            ) : (
              <EmptyState icon={CalendarDays} title={t('empty')} description={t('emptyBody')} />
            )
          }
        />
      )}
    </div>
  );
}

/** Filas de un grupo de la tabla agrupada. */
function ActivityGroupRows({
  query,
  columns,
  view,
  onViewChange,
  onSortChange,
  onOpen,
}: {
  query: Parameters<typeof useActivities>[0];
  columns: ColumnDef<ActivityRow>[];
  view: TableColumn[];
  onViewChange: (view: TableColumn[]) => void;
  onSortChange: (sort: Sort[]) => void;
  onOpen: (id: string) => void;
}) {
  const t = useTranslations('activities');
  const list = useActivities(query);
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  return (
    <DataTable<ActivityRow>
      caption={t('title')}
      columns={columns}
      data={rows}
      getRowId={(r) => r.id}
      loading={list.isPending}
      view={view}
      onViewChange={onViewChange}
      sort={query.sort}
      onSortChange={(next) => onSortChange(next as Sort[])}
      onRowClick={(r) => onOpen(r.id)}
      hasMore={list.hasNextPage}
      loadingMore={list.isFetchingNextPage}
      onLoadMore={() => void list.fetchNextPage()}
      empty={null}
    />
  );
}

function useColumns(): ColumnDef<ActivityRow>[] {
  const t = useTranslations('activities');
  const label = useLabel();
  const format = useFormat();
  const when = useActivityWhen();
  const { data: lookups } = useLookups();
  return useMemo(() => {
    const listValue = (list: ListKey, id: string | null) => {
      const found = id ? lookups?.lists[list]?.find((v) => v.id === id) : undefined;
      return found ? label(found.label) : null;
    };
    const column = (
      id: string,
      cell: (row: ActivityRow) => ReactNode,
      rest: Partial<ColumnDef<ActivityRow>> = {},
    ): ColumnDef<ActivityRow> =>
      ({
        id,
        header: t(`fields.${id}`),
        enableSorting: false,
        cell: ({ row }) => cell(row.original),
        meta: { label: t(`fields.${id}`) },
        ...rest,
      }) as ColumnDef<ActivityRow>;
    return [
      column(
        'subject',
        (a) => (
          <span className="flex min-w-0 items-center gap-2.5">
            <CompleteCheckbox activity={a} />
            <TypeIcon type={a.type} />
            <ActivityLink id={a.id} className="truncate">
              {a.subject}
            </ActivityLink>
            {a.recurring ? <RecurringIcon /> : null}
          </span>
        ),
        { enableSorting: true, enableHiding: false, size: 320 },
      ),
      column('type', (a) => t(`types.${a.type}`), { size: 110 }),
      column('customer', (a) => <ActivityRecords activity={a} />, { size: 220 }),
      column(
        'dueAt',
        (a) =>
          a.dueAt ? (
            <span className={cn('tabular-nums', a.overdue && 'text-danger')}>
              {a.status === 'completed' ? format.dateTime(a.startAt ?? a.dueAt) : when(a)}
            </span>
          ) : null,
        { enableSorting: true, size: 180 },
      ),
      column('status', (a) => <StatusBadge activity={a} />, { size: 120 }),
      column('owner', (a) => <Member member={a.owner} />, { size: 180 }),
      column('priority', (a) => <PriorityBadge activity={a} />, { size: 100 }),
      column('categoryId', (a) => listValue('activity_category', a.categoryId)),
      column('outcomeId', (a) =>
        listValue(a.type === 'meeting' ? 'meeting_outcome' : 'call_outcome', a.outcomeId),
      ),
      column('completedAt', (a) => a.completedAt && format.dateTime(a.completedAt), {
        enableSorting: true,
        size: 180,
      }),
      column('assignedBy', (a) => a.assignedBy && <Member member={a.assignedBy} />, { size: 180 }),
      column('createdAt', (a) => <When iso={a.createdAt} />, { enableSorting: true }),
    ];
  }, [t, label, format, when, lookups]);
}

function Filters({
  q,
  onSearch,
  filters,
  onChange,
}: {
  q: string;
  onSearch: (q: string) => void;
  filters: FilterItem[];
  onChange: (filters: FilterItem[]) => void;
}) {
  const t = useTranslations();
  const fields = useFilterFields();
  const facets = filters.filter(isFacet);
  const facet = (field: string) =>
    [facets.find((c) => c.field === field)?.value ?? []].flat() as string[];
  const setFacet = (field: string) => (value: string[]) =>
    onChange([
      ...filters.filter((c) => !(isFacet(c) && c.field === field)),
      ...(value.length > 0 ? [{ field, op: 'eq' as const, value }] : []),
    ]);
  return (
    <FilterBar
      search={q}
      onSearch={onSearch}
      searchLabel={t('activities.search')}
      fields={fields}
      conditions={filters.filter((c) => !isFacet(c))}
      onChange={(next) => onChange([...facets, ...(next as FilterItem[])])}
      labels={{
        field: t('filters.field'),
        operator: t('filters.operator'),
        value: t('filters.value'),
      }}
    >
      <MultiSelect
        facet={t('activities.fields.type')}
        options={TYPES.map((x) => ({ value: x, label: t(`activities.types.${x}`) }))}
        value={facet('type')}
        onChange={setFacet('type')}
      />
      <MultiSelect
        facet={t('activities.fields.status')}
        options={STATUSES.map((x) => ({ value: x, label: t(`activities.statuses.${x}`) }))}
        value={facet('status')}
        onChange={setFacet('status')}
      />
      <OwnerFacet value={facet('ownerId')} onChange={setFacet('ownerId')} />
      {filters.length > 0 ? (
        <Button variant="tertiary" onClick={() => onChange([])}>
          {t('filters.clear')}
        </Button>
      ) : null}
    </FilterBar>
  );
}

function useFilterFields(): FilterFieldDef[] {
  const t = useTranslations('activities');
  const label = useLabel();
  const { data: lookups } = useLookups();
  const { operators, formatValue, member, customer } = useFilterTools();
  return useMemo(() => {
    const list = (...keys: ListKey[]) =>
      keys.flatMap((key) =>
        (lookups?.lists[key] ?? []).map((v) => ({ value: v.id, label: label(v.label) })),
      );
    const options: Partial<Record<keyof typeof ACTIVITY_FILTERS, FilterFieldDef['options']>> = {
      type: TYPES.map((x) => ({ value: x, label: t(`types.${x}`) })),
      status: STATUSES.map((x) => ({ value: x, label: t(`statuses.${x}`) })),
      priority: PRIORITIES.map((x) => ({ value: x, label: t(`priorities.${x}`) })),
      teamId: lookups?.teams.map((x) => ({ value: x.id, label: x.name })),
      categoryId: list('activity_category'),
      outcomeId: list('call_outcome', 'meeting_outcome'),
    };
    const people = ['ownerId', 'createdBy', 'assignedBy'];
    return Object.entries(ACTIVITY_FILTERS).map(([field, type]) => ({
      field,
      label: t(`fields.${field}`),
      operators: operators(type),
      input: type,
      options: options[field as keyof typeof ACTIVITY_FILTERS],
      format: formatValue(type),
      ...(people.includes(field) ? member : {}),
      ...(field === 'customerId' ? customer : {}),
    }));
  }, [t, label, lookups, operators, formatValue, member, customer]);
}
