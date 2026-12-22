'use client';

import type { ProposalRow, ProposalTab } from '@crm/contracts';
import {
  Button,
  DataTable,
  EmptyState,
  Input,
  PageHeader,
  Segmented,
  type ColumnDef,
} from '@crm/ui';
import { FileText, SearchX } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CustomerLink, Member, When } from '@/components/customers/bits';
import { ExportButton } from '@/components/export-button';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { opportunityHref } from '@/lib/opportunities';
import { proposalHref, useProposalCounts, useProposals } from '@/lib/proposals';
import { useDebounced } from '@/lib/use-debounced';
import { useFormat } from '@/lib/use-format';
import { Money, ProposalLink, ProposalStatusBadge } from './bits';
import { HelpButton } from '@/components/help/help';

const TABS: ProposalTab[] = [
  'all',
  'draft',
  'pending_approval',
  'sent',
  'expiring',
  'accepted',
  'closed',
];
const SORTABLE = new Set(['number', 'total', 'validUntil', 'sentAt', 'updatedAt']);
type SortField = 'number' | 'total' | 'validUntil' | 'sentAt' | 'updatedAt';

function useColumns(): ColumnDef<ProposalRow>[] {
  const t = useTranslations('proposals.columns');
  const format = useFormat();
  return useMemo(() => {
    const column = (
      id: string,
      cell: (r: ProposalRow) => React.ReactNode,
      size: number,
    ): ColumnDef<ProposalRow> => ({
      id,
      header: t(id),
      size,
      enableSorting: SORTABLE.has(id),
      cell: ({ row }) => cell(row.original),
      meta: { label: t(id) },
    });
    return [
      column('number', (r) => <ProposalLink proposal={r} />, 140),
      column('title', (r) => <span className="truncate">{r.title}</span>, 240),
      column('party', (r) => <CustomerLink customer={r.party} />, 200),
      column(
        'opportunity',
        (r) =>
          r.opportunity.restricted ? (
            <span className="text-ink-3">{r.opportunity.name}</span>
          ) : (
            <Link href={opportunityHref(r.opportunity.id)} className="truncate hover:underline">
              {r.opportunity.name}
            </Link>
          ),
        200,
      ),
      column('versionNumber', (r) => `v${r.versionNumber}`, 80),
      column('status', (r) => <ProposalStatusBadge status={r.status} />, 160),
      column('total', (r) => <Money value={r.total} currency={r.currency} />, 140),
      column('validUntil', (r) => format.day(r.validUntil), 130),
      column('owner', (r) => <Member member={r.owner} />, 170),
      column('sentAt', (r) => (r.sentAt ? format.date(r.sentAt) : null), 130),
      column('updatedAt', (r) => <When iso={r.updatedAt} />, 150),
    ];
  }, [t, format]);
}

/** Listado de propuestas (docs/ux-ui.md §7.6). */
export function ProposalsPage() {
  const t = useTranslations('proposals');
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { can } = useSession();
  const raw = params.get('tab') as ProposalTab | null;
  const tab: ProposalTab = raw && TABS.includes(raw) ? raw : 'all';
  const mine = params.get('mine') === 'true';
  const [sort, setSort] = useState<{ field: SortField; dir: 'asc' | 'desc' }>({
    field: 'updatedAt',
    dir: 'desc',
  });
  const [text, setText] = useState(params.get('q') ?? '');
  const q = useDebounced(text.trim());

  const set = useCallback(
    (next: Record<string, string | null>) => {
      const search = new URLSearchParams(window.location.search);
      for (const [k, v] of Object.entries(next)) {
        if (v === null) search.delete(k);
        else search.set(k, v);
      }
      const s = search.toString();
      router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
    },
    [pathname, router],
  );
  useEffect(() => {
    if (q !== (new URLSearchParams(window.location.search).get('q') ?? '')) set({ q: q || null });
  }, [q, set]);

  const query = useMemo(
    () => ({
      tab,
      sort: sort.field,
      dir: sort.dir,
      ...(q ? { q } : {}),
      ...(tab === 'pending_approval' && mine ? { mine: 'true' as const } : {}),
    }),
    [tab, sort, q, mine],
  );
  const list = useProposals(query);
  const counts = useProposalCounts(can('proposals.approve'));
  const pendingMine = counts.data?.pendingMine ?? 0;
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const columns = useColumns();

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        help={<HelpButton />}
        title={t('title')}
        description={t('newHint')}
        actions={<ExportButton entity="proposals" query={query} />}
      />
      <div className="mb-3 flex flex-wrap items-center gap-3 overflow-x-auto">
        <Segmented
          label={t('tabsLabel')}
          value={tab}
          onChange={(v) => set({ tab: v === 'all' ? null : v, mine: null })}
          options={TABS.map((x) => ({
            value: x,
            label:
              x === 'pending_approval' && pendingMine > 0
                ? `${t(`tabs.${x}`)} (${pendingMine})`
                : t(`tabs.${x}`),
          }))}
        />
        {tab === 'pending_approval' && can('proposals.approve') ? (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={mine}
              onChange={(e) => set({ mine: e.target.checked ? 'true' : null })}
            />
            {t('onlyMine')}
          </label>
        ) : null}
      </div>
      <div className="mb-3 max-w-80">
        <Input
          type="search"
          aria-label={t('search')}
          placeholder={t('search')}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </div>
      {list.error && !list.data ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : (
        <DataTable<ProposalRow>
          caption={t('title')}
          columns={columns}
          data={rows}
          getRowId={(r) => r.id}
          loading={list.isPending}
          fill
          keyboard
          sort={[sort]}
          onSortChange={(next) => {
            const first = next[0];
            if (first && SORTABLE.has(first.field))
              setSort({ field: first.field as SortField, dir: first.dir });
            else setSort({ field: 'updatedAt', dir: 'desc' });
          }}
          onRowClick={(r) => router.push(proposalHref(r.id))}
          hasMore={list.hasNextPage}
          loadingMore={list.isFetchingNextPage}
          onLoadMore={() => void list.fetchNextPage()}
          empty={
            q ? (
              <EmptyState
                icon={SearchX}
                title={t('emptyFiltered')}
                actions={<Button onClick={() => setText('')}>{t('clearSearch')}</Button>}
              />
            ) : (
              <EmptyState
                icon={FileText}
                title={t(`empty.${tab}`)}
                description={tab === 'all' ? t('newHint') : undefined}
              />
            )
          }
        />
      )}
    </div>
  );
}
