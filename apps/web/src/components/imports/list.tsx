'use client';

import type { ImportDto } from '@crm/contracts';
import { Badge, buttonClass, DataTable, EmptyState, PageHeader, type ColumnDef } from '@crm/ui';
import { FileUp } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import { LoadError } from '@/components/load-error';
import { useImports } from '@/lib/imports';
import { useFormat } from '@/lib/use-format';
import { HelpButton } from '@/components/help/help';

const TONE: Partial<Record<ImportDto['status'], 'ok' | 'danger' | 'accent' | 'warn'>> = {
  completed: 'ok',
  failed: 'danger',
  running: 'accent',
  ready: 'warn',
  mapping: 'warn',
};

export function ImportStatusBadge({ status }: { status: ImportDto['status'] }) {
  const t = useTranslations('exchange.import');
  return <Badge tone={TONE[status] ?? 'neutral'}>{t(`statuses.${status}`)}</Badge>;
}

/** Historial de importaciones (docs/ux-ui.md §7.19). */
export function ImportsPage() {
  const t = useTranslations('exchange.import');
  const format = useFormat();
  const router = useRouter();
  const list = useImports();
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const columns = useMemo<ColumnDef<ImportDto>[]>(() => {
    const column = (
      id: string,
      label: string,
      cell: (r: ImportDto) => React.ReactNode,
      size: number,
    ): ColumnDef<ImportDto> => ({
      id,
      header: label,
      size,
      enableSorting: false,
      cell: ({ row }) => cell(row.original),
      meta: { label },
    });
    return [
      column(
        'filename',
        t('file'),
        (r) => (
          <Link href={`/settings/imports/${r.id}`} className="truncate font-medium hover:underline">
            {r.filename}
          </Link>
        ),
        260,
      ),
      column('entity', t('entity'), (r) => t(`entities.${r.entity}`), 140),
      column('status', t('status'), (r) => <ImportStatusBadge status={r.status} />, 190),
      column(
        'result',
        t('resultColumn'),
        (r) =>
          r.startedAt
            ? t('summary', {
                created: r.counts.created,
                updated: r.counts.updated,
                failed: r.counts.failed + r.counts.invalid,
              })
            : '',
        280,
      ),
      column('createdBy', t('by'), (r) => r.createdBy.name, 160),
      column('createdAt', t('date'), (r) => format.dateTime(r.createdAt), 170),
    ];
  }, [t, format]);
  const create = (
    <Link href="/settings/imports/new" className={buttonClass('primary')}>
      <FileUp size={16} aria-hidden />
      {t('new')}
    </Link>
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        help={<HelpButton />}
        title={t('title')}
        description={t('subtitle')}
        actions={create}
      />
      {list.error && !list.data ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : (
        <DataTable<ImportDto>
          caption={t('title')}
          columns={columns}
          data={rows}
          getRowId={(r) => r.id}
          loading={list.isPending}
          onRowClick={(r) => router.push(`/settings/imports/${r.id}`)}
          hasMore={list.hasNextPage}
          loadingMore={list.isFetchingNextPage}
          onLoadMore={() => void list.fetchNextPage()}
          empty={
            <EmptyState
              icon={FileUp}
              title={t('empty')}
              description={t('emptyBody')}
              actions={create}
            />
          }
        />
      )}
    </div>
  );
}
