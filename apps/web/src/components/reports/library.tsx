'use client';

import { Badge, Button, EmptyState, PageHeader, Skeleton } from '@crm/ui';
import { BookMarked, Plus } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { LoadError } from '@/components/load-error';
import { useSavedReports } from '@/lib/reports';
import { useFormat } from '@/lib/use-format';
import { useColumnLabel } from './bits';

/** Mis reportes / Biblioteca (docs/ux-ui.md §7.11): propios, del equipo y de la organización. */
export function LibraryPage() {
  const t = useTranslations('reports.library');
  const column = useColumnLabel();
  const format = useFormat();
  const reports = useSavedReports();
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t('title')}
        description={t('subtitle')}
        actions={
          <Link href="/reports/library/new">
            <Button icon={Plus} variant="primary">
              {t('new')}
            </Button>
          </Link>
        }
      />
      {reports.error && !reports.data ? (
        <LoadError error={reports.error} retry={reports.refetch} />
      ) : !reports.data ? (
        <Skeleton className="h-48" />
      ) : reports.data.length === 0 ? (
        <EmptyState icon={BookMarked} title={t('empty')} description={t('emptyHint')} />
      ) : (
        <ul className="divide-line border-line bg-surface divide-y rounded-lg border">
          {reports.data.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <Link href={`/reports/library/${r.id}`} className="font-medium hover:underline">
                  {r.name}
                </Link>
                <p className="text-ink-3 truncate text-xs">
                  {r.definition.indicator} · {column(r.definition.indicator)}
                  {r.definition.dimensions.length
                    ? ` · ${r.definition.dimensions.map((d) => t(`dimensions.${d}`)).join(', ')}`
                    : ''}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2 text-xs">
                <Badge>
                  {r.visibility === 'team' && r.team
                    ? r.team.name
                    : t(`visibility.${r.visibility}`)}
                </Badge>
                <span className="text-ink-3">{r.owner.name}</span>
                <span className="text-ink-3">{format.date(r.updatedAt)}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
