'use client';

import { GROUP_FIELDS, type OpportunityRow, type OpportunityTab, type Sort } from '@crm/contracts';
import {
  Button,
  DataTable,
  EmptyState,
  PageHeader,
  Segmented,
  Select,
  buttonClass,
  type TableColumn,
} from '@crm/ui';
import {
  ChartNoAxesCombined,
  Columns3,
  Handshake,
  Plus,
  SearchX,
  Table2,
  Workflow,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { ExportButton } from '@/components/export-button';
import { ImportLink } from '@/components/imports/new';
import { GroupBySelect, GroupedTable, groupFilter } from '@/components/grouped-table';
import { LoadError } from '@/components/load-error';
import { SavedViews } from '@/components/saved-views';
import { useSession } from '@/components/session';
import { opportunityHref, useOpportunities, usePipelines } from '@/lib/opportunities';
import { useDebounced } from '@/lib/use-debounced';
import { useFormat } from '@/lib/use-format';
import { useLabel } from '@/lib/use-label';
import { useListState, type ListOptions } from '@/lib/use-list-state';
import { CreateOpportunityDialog } from './create';
import { OpportunityKanban } from './kanban';
import { TotalsLine } from './bits';
import {
  OpportunityBulkActions,
  OpportunityFilters,
  useOpportunityColumns,
  useOpportunityFilterFields,
} from './list-parts';
import { PipelineView } from './summary';
import { HelpButton } from '@/components/help/help';

const TABS = [
  'open',
  'mine',
  'stalled',
  'closing_this_month',
  'no_next_activity',
  'won',
  'lost',
  'all',
] as const;
/** El tablero y la vista Pipeline sólo muestran abiertas. */
const OPEN_TABS: readonly OpportunityTab[] = [
  'open',
  'mine',
  'stalled',
  'closing_this_month',
  'no_next_activity',
];

const LIST: ListOptions<OpportunityTab> = {
  path: '/opportunities',
  tabs: TABS,
  columnsKey: 'crm.opportunities.columns',
  layouts: ['board', 'table', 'pipeline'],
  columns: [
    { id: 'name' },
    { id: 'party' },
    { id: 'stageId' },
    { id: 'amount' },
    { id: 'probability' },
    { id: 'expectedCloseDate' },
    { id: 'owner' },
    { id: 'nextActivityAt' },
    { id: 'daysInStage' },
  ],
};

type Mode = 'board' | 'table' | 'pipeline';
const ALL = 'all';

export function OpportunitiesPage() {
  const t = useTranslations('opportunities');
  const label = useLabel();
  const router = useRouter();
  const format = useFormat();
  const params = useSearchParams();
  const { can } = useSession();
  const state = useListState(LIST);
  const { filters, sort, set } = state;
  const mode: Mode =
    state.layout === 'table' || state.layout === 'pipeline' ? state.layout : 'board';
  const tab = mode === 'table' || OPEN_TABS.includes(state.tab) ? state.tab : 'open';

  const pipelines = usePipelines().filter((p) => !p.isArchived);
  const requested = params.get('pipeline');
  const fallback = pipelines.find((p) => p.isDefault) ?? pipelines[0];
  // "Todos" sólo en la tabla: el tablero y la vista Pipeline son de un pipeline.
  const pipelineId =
    requested === ALL && mode === 'table'
      ? null
      : (pipelines.find((p) => p.id === requested)?.id ?? fallback?.id ?? null);
  const pipeline = pipelines.find((p) => p.id === pipelineId);

  const [text, setText] = useState(state.q);
  const search = useDebounced(text);
  useEffect(() => setText(state.q), [state.q]);
  useEffect(() => {
    if (search !== new URLSearchParams(window.location.search).get('q')) set({ q: search || null });
  }, [search, set]);
  const q = state.q.trim();

  const query = useMemo(
    () => ({
      tab,
      filters,
      sort,
      ...(pipelineId ? { pipelineId } : {}),
      ...(q ? { q } : {}),
    }),
    [tab, filters, sort, pipelineId, q],
  );
  const fields = useOpportunityFilterFields(pipelineId);
  const groupBy = GROUP_FIELDS.opportunities.find((f) => f === state.groupBy) ?? null;
  const grouped = mode === 'table' && groupBy !== null;
  const list = useOpportunities(query, 50, mode === 'table' && !grouped);
  const pages = list.data?.pages;
  const rows = useMemo(() => pages?.flatMap((p) => p.items) ?? [], [pages]);
  const columns = useOpportunityColumns();
  const total = pages?.[0]?.total;
  const canCreate = can('opportunities.create');
  const filtered = filters.length > 0 || Boolean(q);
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
              entity="opportunities"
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
                fields={GROUP_FIELDS.opportunities.map((f) => ({
                  value: f,
                  label: fields.find((x) => x.field === f)?.label ?? f,
                }))}
                value={groupBy}
                onChange={(v) => set({ group: v })}
              />
            ) : null}
            <Select
              aria-label={t('fields.pipeline')}
              className="w-auto"
              value={pipelineId ?? ALL}
              onChange={(e) =>
                set({ pipeline: e.target.value === fallback?.id ? null : e.target.value })
              }
            >
              {pipelines.map((p) => (
                <option key={p.id} value={p.id}>
                  {label(p.name)}
                </option>
              ))}
              {mode === 'table' && pipelines.length > 1 ? (
                <option value={ALL}>{t('allPipelines')}</option>
              ) : null}
            </Select>
            <Segmented
              label={t('viewMode')}
              value={mode}
              onChange={(m) => set({ mode: m === 'board' ? null : m })}
              options={[
                { value: 'board', label: t('board'), icon: Columns3 },
                { value: 'table', label: t('table'), icon: Table2 },
                { value: 'pipeline', label: t('pipelineView'), icon: Workflow },
              ]}
            />
            <Link href="/opportunities/forecast" className={buttonClass()}>
              <ChartNoAxesCombined size={16} strokeWidth={1.5} aria-hidden />
              {t('forecast.title')}
            </Link>
            <ImportLink entity="opportunities" />
            <ExportButton
              entity="opportunities"
              query={query}
              visible={state.columns.map((c) => c.id)}
            />
            {canCreate ? <span className="contents max-md:hidden">{create}</span> : null}
          </>
        }
      />
      <div className="mb-3 overflow-x-auto">
        <Segmented
          label={t('tabsLabel')}
          value={tab}
          onChange={(v) => set({ tab: v === 'open' ? null : v })}
          options={(mode === 'table' ? TABS : OPEN_TABS).map((x) => ({
            value: x,
            label: t(`tabs.${x}`),
          }))}
        />
      </div>
      <OpportunityFilters
        pipelineId={pipelineId}
        q={text}
        onSearch={setText}
        filters={filters}
        onChange={state.setFilters}
      />
      {pipelines.length === 0 ? (
        <EmptyState icon={Workflow} title={t('noPipelines')} />
      ) : mode === 'board' && pipeline ? (
        <OpportunityKanban
          pipeline={pipeline}
          query={{ pipelineId: pipeline.id, tab, filters, ...(q ? { q } : {}) }}
        />
      ) : mode === 'pipeline' && pipeline ? (
        <PipelineView pipeline={pipeline} q={q} filters={filters} />
      ) : grouped ? (
        <GroupedTable
          path="opportunities"
          query={{
            tab,
            filters,
            ...(pipelineId ? { pipelineId } : {}),
            ...(q ? { q } : {}),
          }}
          groupBy={groupBy}
          field={fields.find((f) => f.field === groupBy)}
          totals={(g) => (
            <TotalsLine
              totals={{
                count: g.count,
                amountBase: g.amountBase ?? '0',
                weightedBase: g.weightedBase ?? '0',
                withoutAmount: g.withoutAmount ?? 0,
                withoutRate: g.withoutRate ?? 0,
              }}
            />
          )}
        >
          {(key) => (
            <OpportunityGroupRows
              query={{ ...query, filters: [...filters, groupFilter(groupBy, key)] }}
              columns={columns}
              view={state.columns}
              onViewChange={state.setColumns}
              onSortChange={(next) => state.setSort(next)}
            />
          )}
        </GroupedTable>
      ) : list.error && !list.data ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : (
        <DataTable<OpportunityRow>
          caption={t('title')}
          columns={columns}
          data={rows}
          getRowId={(r) => r.id}
          loading={list.isPending}
          fill
          keyboard
          columnMenu
          view={state.columns}
          onViewChange={state.setColumns}
          sort={sort}
          onSortChange={(next) => state.setSort(next as Sort[])}
          onRowClick={(r) => router.push(opportunityHref(r.id))}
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
          bulkActions={(selected, clear) => (
            <OpportunityBulkActions rows={selected} clear={clear} />
          )}
          hasMore={list.hasNextPage}
          loadingMore={list.isFetchingNextPage}
          onLoadMore={() => void list.fetchNextPage()}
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
                icon={Handshake}
                title={t(`empty.${tab}`)}
                description={tab === 'open' && canCreate ? t('emptyBody') : undefined}
                actions={tab === 'open' && canCreate ? create : null}
              />
            )
          }
        />
      )}
      {state.creating && canCreate ? (
        <CreateOpportunityDialog
          {...(pipelineId ? { defaultPipelineId: pipelineId } : {})}
          onClose={() => set({ new: null })}
        />
      ) : null}
    </div>
  );
}

/** Filas de un grupo de la tabla agrupada. */
function OpportunityGroupRows({
  query,
  columns,
  view,
  onViewChange,
  onSortChange,
}: {
  query: Parameters<typeof useOpportunities>[0];
  columns: ReturnType<typeof useOpportunityColumns>;
  view: TableColumn[];
  onViewChange: (view: TableColumn[]) => void;
  onSortChange: (sort: Sort[]) => void;
}) {
  const t = useTranslations('opportunities');
  const router = useRouter();
  const list = useOpportunities(query, 50);
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  return (
    <DataTable<OpportunityRow>
      caption={t('title')}
      columns={columns}
      data={rows}
      getRowId={(r) => r.id}
      loading={list.isPending}
      view={view}
      onViewChange={onViewChange}
      sort={query.sort}
      onSortChange={(next) => onSortChange(next as Sort[])}
      onRowClick={(r) => router.push(opportunityHref(r.id))}
      bulkActions={(selected, clear) => <OpportunityBulkActions rows={selected} clear={clear} />}
      hasMore={list.hasNextPage}
      loadingMore={list.isFetchingNextPage}
      onLoadMore={() => void list.fetchNextPage()}
      empty={null}
    />
  );
}
