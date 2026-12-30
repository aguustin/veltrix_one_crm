'use client';

import { GROUP_FIELDS, type LeadRow, type LeadTab, type Sort } from '@crm/contracts';
import { Button, DataTable, EmptyState, PageHeader, Segmented, type TableColumn } from '@crm/ui';
import { Columns3, Plus, SearchX, Table2, Target } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { ExportButton } from '@/components/export-button';
import { ImportLink } from '@/components/imports/new';
import { GroupBySelect, GroupedTable, groupFilter } from '@/components/grouped-table';
import { LoadError } from '@/components/load-error';
import { SavedViews } from '@/components/saved-views';
import { useSession } from '@/components/session';
import { leadHref, useLeads } from '@/lib/leads';
import { useDebounced } from '@/lib/use-debounced';
import { useFormat } from '@/lib/use-format';
import { useListState, type ListOptions } from '@/lib/use-list-state';
import { QuickCaptureDialog } from './create';
import { LeadKanban } from './kanban';
import { LeadBulkActions, LeadFilters, useLeadColumns, useLeadFilterFields } from './list-parts';
import { HelpButton } from '@/components/help/help';

const TABS = ['open', 'mine', 'uncontacted', 'converted', 'disqualified', 'all'] as const;

const LEAD_LIST: ListOptions<LeadTab> = {
  path: '/leads',
  tabs: TABS,
  columnsKey: 'crm.leads.columns',
  layouts: ['table', 'board'],
  columns: [
    { id: 'name' },
    { id: 'companyName' },
    { id: 'email' },
    { id: 'phone' },
    { id: 'sourceId' },
    { id: 'statusId' },
    { id: 'score' },
    { id: 'owner' },
    { id: 'createdAt' },
    { id: 'lastInteractionAt' },
    { id: 'nextActivityAt' },
    { id: 'daysInStatus' },
  ],
};
/** El tablero muestra hasta esta cantidad; el resto, en la tabla. */
const BOARD_LIMIT = 200;

export function LeadsPage() {
  const t = useTranslations('leads');
  const router = useRouter();
  const format = useFormat();
  const { can } = useSession();
  const state = useListState(LEAD_LIST);
  const { tab, filters, sort, set } = state;
  const mode = state.layout === 'board' ? 'board' : 'table';
  const fields = useLeadFilterFields();
  const groupBy = GROUP_FIELDS.leads.find((f) => f === state.groupBy) ?? null;
  const grouped = mode === 'table' && groupBy !== null;

  const [text, setText] = useState(state.q);
  const search = useDebounced(text);
  useEffect(() => setText(state.q), [state.q]);
  useEffect(() => {
    if (search !== new URLSearchParams(window.location.search).get('q')) set({ q: search || null });
  }, [search, set]);

  const query = useMemo(
    () => ({ tab, filters, sort, ...(state.q.trim() ? { q: state.q.trim() } : {}) }),
    [tab, filters, sort, state.q],
  );
  const leads = useLeads(query, mode === 'board' ? BOARD_LIMIT : 50, !grouped);
  const pages = leads.data?.pages;
  const rows = useMemo(() => pages?.flatMap((p) => p.items) ?? [], [pages]);
  const columns = useLeadColumns();
  const total = pages?.[0]?.total;
  const canCreate = can('leads.create');
  const filtered = filters.length > 0 || Boolean(state.q);
  const create = (
    <Button variant="primary" icon={Plus} onClick={() => set({ new: '1' })}>
      {t('new')}
    </Button>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        help={<HelpButton />}
        title={t('title')}
        breadcrumbs={
          <div className="-ml-3">
            <SavedViews
              entity="leads"
              current={state.view}
              config={state.config}
              onApply={state.applyView}
              layouts
            />
          </div>
        }
        actions={
          <>
            {mode === 'table' ? (
              <GroupBySelect
                fields={GROUP_FIELDS.leads.map((f) => ({
                  value: f,
                  label: fields.find((x) => x.field === f)?.label ?? f,
                }))}
                value={groupBy}
                onChange={(v) => set({ group: v })}
              />
            ) : null}
            <Segmented
              label={t('viewMode')}
              value={mode}
              onChange={(m) => set({ mode: m === 'board' ? 'board' : null })}
              options={[
                { value: 'table', label: t('table'), icon: Table2 },
                { value: 'board', label: t('board'), icon: Columns3 },
              ]}
            />
            <ImportLink entity="leads" />
            <ExportButton entity="leads" query={query} visible={state.columns.map((c) => c.id)} />
            {canCreate ? <span className="contents max-md:hidden">{create}</span> : null}
          </>
        }
      />
      <div className="mb-3">
        <Segmented
          label={t('tabsLabel')}
          value={tab}
          onChange={(v) => set({ tab: v === 'open' ? null : v })}
          options={TABS.map((x) => ({ value: x, label: t(`tabs.${x}`) }))}
        />
      </div>
      <LeadFilters q={text} onSearch={setText} filters={filters} onChange={state.setFilters} />
      {leads.error && !leads.data ? (
        <LoadError error={leads.error} retry={leads.refetch} />
      ) : mode === 'board' ? (
        <LeadKanban rows={rows} loading={leads.isPending} />
      ) : grouped ? (
        <GroupedTable
          path="leads"
          query={{ tab, filters, ...(state.q.trim() ? { q: state.q.trim() } : {}) }}
          groupBy={groupBy}
          field={fields.find((f) => f.field === groupBy)}
        >
          {(key) => (
            <LeadGroupRows
              query={{ ...query, filters: [...filters, groupFilter(groupBy, key)] }}
              columns={columns}
              view={state.columns}
              onViewChange={state.setColumns}
              onSortChange={(next) => state.setSort(next)}
            />
          )}
        </GroupedTable>
      ) : (
        <DataTable<LeadRow>
          caption={t('title')}
          columns={columns}
          data={rows}
          getRowId={(r) => r.id}
          loading={leads.isPending}
          fill
          keyboard
          columnMenu
          view={state.columns}
          onViewChange={state.setColumns}
          sort={sort}
          onSortChange={(next) => state.setSort(next as Sort[])}
          onRowClick={(r) => router.push(leadHref(r.id))}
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
          bulkActions={(selected, clear) => <LeadBulkActions rows={selected} clear={clear} />}
          hasMore={leads.hasNextPage}
          loadingMore={leads.isFetchingNextPage}
          onLoadMore={() => void leads.fetchNextPage()}
          empty={
            filtered ? (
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
              <EmptyState
                icon={Target}
                title={t(`empty.${tab}`)}
                description={tab === 'open' && canCreate ? t('emptyBody') : undefined}
                actions={tab === 'open' && canCreate ? create : null}
              />
            )
          }
        />
      )}
      {state.creating && canCreate ? (
        <QuickCaptureDialog onClose={() => set({ new: null })} />
      ) : null}
    </div>
  );
}

/** Filas de un grupo de la tabla agrupada. */
function LeadGroupRows({
  query,
  columns,
  view,
  onViewChange,
  onSortChange,
}: {
  query: Parameters<typeof useLeads>[0];
  columns: ReturnType<typeof useLeadColumns>;
  view: TableColumn[];
  onViewChange: (view: TableColumn[]) => void;
  onSortChange: (sort: Sort[]) => void;
}) {
  const t = useTranslations('leads');
  const router = useRouter();
  const leads = useLeads(query, 50);
  const rows = useMemo(() => leads.data?.pages.flatMap((p) => p.items) ?? [], [leads.data]);
  return (
    <DataTable<LeadRow>
      caption={t('title')}
      columns={columns}
      data={rows}
      getRowId={(r) => r.id}
      loading={leads.isPending}
      view={view}
      onViewChange={onViewChange}
      sort={query.sort}
      onSortChange={(next) => onSortChange(next as Sort[])}
      onRowClick={(r) => router.push(leadHref(r.id))}
      bulkActions={(selected, clear) => <LeadBulkActions rows={selected} clear={clear} />}
      hasMore={leads.hasNextPage}
      loadingMore={leads.isFetchingNextPage}
      onLoadMore={() => void leads.fetchNextPage()}
      empty={null}
    />
  );
}
