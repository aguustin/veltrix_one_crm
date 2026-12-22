'use client';

import { GROUP_FIELDS, type CustomerPage, type CustomerRow, type Sort } from '@crm/contracts';
import {
  Button,
  buttonClass,
  DataTable,
  EmptyState,
  PageHeader,
  Segmented,
  type TableColumn,
} from '@crm/ui';
import { Building2, Plus, SearchX, UserPlus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { ExportButton } from '@/components/export-button';
import { ImportLink } from '@/components/imports/new';
import { GroupBySelect, GroupedTable, groupFilter } from '@/components/grouped-table';
import { LoadError } from '@/components/load-error';
import { SavedViews } from '@/components/saved-views';
import { useSession } from '@/components/session';
import { rememberList, useCustomers, type ListQuery } from '@/lib/customers';
import { useDebounced } from '@/lib/use-debounced';
import { useFormat } from '@/lib/use-format';
import { useListState } from '@/lib/use-list-state';
import { customerHref } from './bits';
import { BulkActions } from './bulk-actions';
import { CreateCustomerDialog } from './create';
import { CustomerFilters, useCustomerFilterFields } from './filters';
import { CustomerPreview } from './preview';
import { useColumns } from './use-columns';
import { CUSTOMER_LIST, LIST_TABS, toQuery } from './use-list-state';
import { HelpButton } from '@/components/help/help';

const NO_REFS: CustomerPage['refs'] = { members: {}, customers: {} };

export function CustomersPage() {
  const t = useTranslations('customers');
  const router = useRouter();
  const format = useFormat();
  const { can } = useSession();
  const state = useListState(CUSTOMER_LIST);
  const { tab, filters, sort, set } = state;

  // Lo escrito se ve al instante; la búsqueda espera a que se termine de escribir.
  const [text, setText] = useState(state.q);
  const search = useDebounced(text);
  useEffect(() => setText(state.q), [state.q]);
  useEffect(() => {
    if (search !== new URLSearchParams(window.location.search).get('q')) set({ q: search || null });
  }, [search, set]);

  const query = useMemo(() => toQuery(tab, state.q, filters, sort), [tab, state.q, filters, sort]);
  const fields = useCustomerFilterFields();
  const groupBy = GROUP_FIELDS.customers.find((f) => f === state.groupBy) ?? null;
  const customers = useCustomers(query, groupBy === null);
  const groupLabel = (f: string) =>
    f === 'kind' ? t('columns.kind') : (fields.find((x) => x.field === f)?.label ?? f);
  const pages = customers.data?.pages;
  const rows = useMemo(() => pages?.flatMap((p) => p.items) ?? [], [pages]);
  const refs = useMemo(
    () =>
      (pages ?? []).reduce(
        (all, p) => ({
          members: { ...all.members, ...p.refs.members },
          customers: { ...all.customers, ...p.refs.customers },
        }),
        NO_REFS,
      ),
    [pages],
  );
  const columns = useColumns(refs);

  const remember = () =>
    rememberList({
      href: `${window.location.pathname}${window.location.search}`,
      ids: rows.map((r) => r.id),
    });
  const openIndex = rows.findIndex((r) => r.id === state.open);
  const filtered = filters.length > 0 || Boolean(state.q) || tab === 'mine';
  const creating = state.creating === 'company' || state.creating === 'person';
  const canCreate = can('customers.create');
  const total = pages?.[0]?.total;

  const create = (
    <>
      <Button icon={UserPlus} onClick={() => set({ new: 'person' })}>
        {t('newPerson')}
      </Button>
      <Button variant="primary" icon={Plus} onClick={() => set({ new: 'company' })}>
        {t('newCompany')}
      </Button>
    </>
  );

  return (
    // La captura registra la posición antes de salir hacia una ficha por cualquier enlace.
    <div onClickCapture={remember} onAuxClickCapture={remember}>
      <PageHeader
        help={<HelpButton />}
        title={t('title')}
        breadcrumbs={
          <div className="-ml-3">
            <SavedViews
              entity="customers"
              current={state.view}
              config={state.config}
              onApply={state.applyView}
            />
          </div>
        }
        actions={
          <>
            <GroupBySelect
              fields={GROUP_FIELDS.customers.map((f) => ({ value: f, label: groupLabel(f) }))}
              value={groupBy}
              onChange={(v) => set({ group: v })}
            />
            {can('customers.merge') ? (
              <Link href="/customers/duplicates" className={buttonClass('tertiary')}>
                {t('duplicates')}
              </Link>
            ) : null}
            {/* En pantallas chicas se crea desde el botón flotante. */}
            <ImportLink entity="companies" />
            <ExportButton
              entity="customers"
              query={query}
              visible={state.columns.map((c) => c.id)}
            />
            {canCreate ? <span className="contents max-md:hidden">{create}</span> : null}
          </>
        }
      />
      <div className="mb-3">
        <Segmented
          label={t('tabsLabel')}
          value={tab}
          onChange={(v) => set({ tab: v === 'all' ? null : v })}
          options={LIST_TABS.map((x) => ({ value: x, label: t(`tabs.${x}`) }))}
        />
      </div>
      <CustomerFilters q={text} onSearch={setText} filters={filters} onChange={state.setFilters} />
      {customers.error && !customers.data ? (
        <LoadError error={customers.error} retry={customers.refetch} />
      ) : groupBy ? (
        <GroupedTable
          path="customers"
          query={{ ...query, sort: undefined }}
          groupBy={groupBy}
          field={fields.find((f) => f.field === groupBy)}
          label={groupBy === 'kind' ? (key) => t(`kinds.${key}`) : undefined}
        >
          {(key) => (
            <CustomerGroupRows
              query={
                groupBy === 'kind'
                  ? { ...query, kind: key as 'company' | 'person' }
                  : { ...query, filters: [...(query.filters ?? []), groupFilter(groupBy, key)] }
              }
              view={state.columns}
              onViewChange={state.setColumns}
              onSortChange={(next) => state.setSort(next)}
              onOpen={(id) => {
                if (window.matchMedia('(max-width: 767px)').matches) router.push(customerHref(id));
                else set({ open: id });
              }}
            />
          )}
        </GroupedTable>
      ) : (
        <DataTable<CustomerRow>
          caption={t('title')}
          columns={columns}
          data={rows}
          getRowId={(r) => r.id}
          loading={customers.isPending}
          fill
          keyboard
          columnMenu
          view={state.columns}
          onViewChange={state.setColumns}
          sort={sort}
          onSortChange={(next) => state.setSort(next as Sort[])}
          onRowClick={(r) => {
            remember();
            // En pantallas chicas no hay lugar para un panel: se abre la ficha.
            if (window.matchMedia('(max-width: 767px)').matches) router.push(customerHref(r.id));
            else set({ open: r.id });
          }}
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
          bulkActions={(selected, clear) => <BulkActions rows={selected} clear={clear} />}
          hasMore={customers.hasNextPage}
          loadingMore={customers.isFetchingNextPage}
          onLoadMore={() => void customers.fetchNextPage()}
          empty={
            filtered ? (
              <EmptyState
                icon={SearchX}
                title={t('emptyFiltered')}
                actions={
                  <Button
                    onClick={() => {
                      setText('');
                      set({ q: null, filters: null, tab: null });
                    }}
                  >
                    {t('clearFilters')}
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon={Building2}
                title={t('empty')}
                description={t(canCreate ? 'emptyBody' : 'emptyBodyReadOnly')}
                actions={canCreate ? create : null}
              />
            )
          }
        />
      )}
      {state.open ? (
        <CustomerPreview
          key={state.open}
          id={state.open}
          onClose={() => set({ open: null })}
          onPrevious={openIndex > 0 ? () => set({ open: rows[openIndex - 1]!.id }) : null}
          onNext={
            openIndex >= 0 && openIndex < rows.length - 1
              ? () => set({ open: rows[openIndex + 1]!.id })
              : null
          }
        />
      ) : null}
      {creating && canCreate ? (
        <CreateCustomerDialog
          key={state.creating}
          kind={state.creating as 'company' | 'person'}
          onClose={() => set({ new: null })}
        />
      ) : null}
    </div>
  );
}

/** Filas de un grupo de la tabla agrupada. */
function CustomerGroupRows({
  query,
  view,
  onViewChange,
  onSortChange,
  onOpen,
}: {
  query: ListQuery;
  view: TableColumn[];
  onViewChange: (view: TableColumn[]) => void;
  onSortChange: (sort: Sort[]) => void;
  onOpen: (id: string) => void;
}) {
  const t = useTranslations('customers');
  const customers = useCustomers(query);
  const pages = customers.data?.pages;
  const rows = useMemo(() => pages?.flatMap((p) => p.items) ?? [], [pages]);
  const refs = useMemo(
    () =>
      (pages ?? []).reduce(
        (all, p) => ({
          members: { ...all.members, ...p.refs.members },
          customers: { ...all.customers, ...p.refs.customers },
        }),
        NO_REFS,
      ),
    [pages],
  );
  const columns = useColumns(refs);
  return (
    <DataTable<CustomerRow>
      caption={t('title')}
      columns={columns}
      data={rows}
      getRowId={(r) => r.id}
      loading={customers.isPending}
      view={view}
      onViewChange={onViewChange}
      sort={query.sort ?? []}
      onSortChange={(next) => onSortChange(next as Sort[])}
      onRowClick={(r) => onOpen(r.id)}
      bulkActions={(selected, clear) => <BulkActions rows={selected} clear={clear} />}
      hasMore={customers.hasNextPage}
      loadingMore={customers.isFetchingNextPage}
      onLoadMore={() => void customers.fetchNextPage()}
      empty={null}
    />
  );
}
