'use client';

import { Button } from '@crm/ui';
import { useTranslations } from 'next-intl';
import { useActivities } from '@/lib/activities';
import type { RecordTarget } from '@/lib/records';
import { ActivityItem } from './item';

/** Lo pendiente con un cliente o un lead. No ocupa lugar si no hay. */
export function UpcomingActivities({
  record,
  exclude,
}: {
  record: Pick<RecordTarget, 'type' | 'id'>;
  exclude?: string;
}) {
  const t = useTranslations();
  const query = useActivities(
    {
      tab: 'all',
      filters: [
        {
          field:
            record.type === 'customer'
              ? 'customerId'
              : record.type === 'lead'
                ? 'leadId'
                : 'opportunityId',
          op: 'eq',
          value: record.id,
        },
        { field: 'status', op: 'eq', value: 'planned' },
      ],
      sort: [{ field: 'dueAt', dir: 'asc' }],
    },
    5,
  );
  const items = (query.data?.pages.flatMap((p) => p.items) ?? []).filter((a) => a.id !== exclude);
  if (items.length === 0) return null;
  return (
    <section>
      <h3 className="mb-2 text-sm font-semibold">{t('activities.pending')}</h3>
      <ul className="border-line-strong divide-line divide-y rounded-md border">
        {items.map((a) => (
          <ActivityItem key={a.id} activity={a} showRecords={false} showOwner />
        ))}
      </ul>
      {query.hasNextPage ? (
        <Button
          variant="tertiary"
          size="sm"
          loading={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {t('ui.loadMore')}
        </Button>
      ) : null}
    </section>
  );
}
