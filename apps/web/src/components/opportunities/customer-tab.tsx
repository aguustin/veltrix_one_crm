'use client';

import { Button, EmptyState, Skeleton } from '@crm/ui';
import { Handshake, Plus } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { opportunityHref, useOpportunities } from '@/lib/opportunities';
import { useFormat } from '@/lib/use-format';
import { Amount, Signals, StageBadge, StatusBadge } from './bits';
import { CreateOpportunityDialog } from './create';

/** Oportunidades del cliente: abiertas primero, luego las cerradas. */
export function CustomerOpportunities({
  customer,
}: {
  customer: { id: string; name: string; canEdit: boolean };
}) {
  const t = useTranslations('opportunities');
  const format = useFormat();
  const { can } = useSession();
  const [creating, setCreating] = useState(false);
  const query = useMemo(
    () => ({
      tab: 'all' as const,
      filters: [{ field: 'partyId', op: 'eq' as const, value: [customer.id] }],
      sort: [],
    }),
    [customer.id],
  );
  const list = useOpportunities(query, 100);
  const rows = useMemo(() => {
    const all = list.data?.pages.flatMap((p) => p.items) ?? [];
    return [...all.filter((r) => r.status === 'open'), ...all.filter((r) => r.status !== 'open')];
  }, [list.data]);
  const canCreate = can('opportunities.create');
  const create = canCreate ? (
    <Button icon={Plus} onClick={() => setCreating(true)}>
      {t('new')}
    </Button>
  ) : null;

  let body: React.ReactNode;
  if (list.error && !list.data) body = <LoadError error={list.error} retry={list.refetch} />;
  else if (list.isPending) body = <Skeleton className="h-24" />;
  else if (rows.length === 0)
    body = <EmptyState icon={Handshake} title={t('noneForCustomer')} actions={create} />;
  else
    body = (
      <>
        <div className="flex justify-end">{create}</div>
        <ul className="divide-line flex flex-col divide-y">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="flex min-w-0 flex-col gap-1">
                <Link
                  href={opportunityHref(r.id)}
                  className="hover:text-accent-ink truncate font-medium hover:underline"
                >
                  {r.name}
                </Link>
                <span className="flex flex-wrap items-center gap-2 text-sm">
                  {r.status === 'open' ? (
                    <StageBadge stageId={r.stageId} />
                  ) : (
                    <StatusBadge status={r.status} />
                  )}
                  <Signals row={r} />
                </span>
              </div>
              <div className="flex flex-col items-end gap-1 text-sm">
                <Amount row={r} />
                <span className="text-ink-2 text-xs">
                  {r.closedAt
                    ? t('closedOn', { date: format.date(r.closedAt) })
                    : r.expectedCloseDate
                      ? t('expectedOn', { date: format.day(r.expectedCloseDate) })
                      : null}
                </span>
              </div>
            </li>
          ))}
        </ul>
        {list.hasNextPage ? (
          <Button variant="tertiary" onClick={() => void list.fetchNextPage()}>
            {t('kanban.loadMore')}
          </Button>
        ) : null}
      </>
    );
  return (
    <div className="flex flex-col gap-3">
      {body}
      {creating ? (
        <CreateOpportunityDialog
          party={{ id: customer.id, name: customer.name }}
          onClose={() => setCreating(false)}
        />
      ) : null}
    </div>
  );
}
