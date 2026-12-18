'use client';

import type { HistoryEntry, ListKey } from '@crm/contracts';
import { Button, Skeleton } from '@crm/ui';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { LoadError } from '@/components/load-error';
import { api } from '@/lib/client-api';
import { knownNames, useLookups } from '@/lib/customers';
import { useFormat } from '@/lib/use-format';
import { useLabel } from '@/lib/use-label';
import { useCustomFields } from './custom-fields';

interface HistoryPage {
  items: HistoryEntry[];
  nextCursor: string | null;
}
interface Change {
  from?: unknown;
  to?: unknown;
  masked?: boolean;
}
const LISTS: Record<string, ListKey> = {
  industryId: 'industry',
  segmentId: 'segment',
  sizeId: 'company_size',
  paymentTermsId: 'payment_terms',
  roleIds: 'contact_role',
  categoryId: 'activity_category',
  sourceId: 'lead_source',
  disqualifyReasonId: 'disqualify_reason',
};

/** Auditoría de un registro: qué cambió, quién y cuándo. */
export function History({ path, queryKey }: { path: string; queryKey: string[] }) {
  const t = useTranslations('history');
  const ui = useTranslations('ui');
  const format = useFormat();
  const history = useInfiniteQuery({
    queryKey: [...queryKey, 'history'],
    queryFn: ({ pageParam }) =>
      api<HistoryPage>(
        `${path}/history?limit=50${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  if (history.error && !history.data)
    return <LoadError error={history.error} retry={history.refetch} />;
  if (history.isPending) return <Skeleton className="w-2/3" />;
  const entries = history.data.pages.flatMap((p) => p.items);
  if (entries.length === 0)
    return <p className="text-ink-3 py-6 text-center text-sm">{t('empty')}</p>;
  return (
    <div className="flex flex-col gap-3">
      <ol className="border-line-strong divide-line divide-y rounded-md border">
        {entries.map((e) => (
          <li key={e.id} className="px-3 py-2.5 text-sm">
            <p className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span>
                <span className="font-medium">{e.actor?.name ?? t('system')}</span>
                {' · '}
                {t.has(`actions.${e.action.replace('.', '_')}`)
                  ? t(`actions.${e.action.replace('.', '_')}`)
                  : e.action}
              </span>
              <time dateTime={e.occurredAt} className="text-ink-3 text-xs">
                {format.dateTime(e.occurredAt)}
              </time>
            </p>
            <Changes changes={e.changes} />
          </li>
        ))}
      </ol>
      {history.hasNextPage ? (
        <div className="flex justify-center">
          <Button loading={history.isFetchingNextPage} onClick={() => void history.fetchNextPage()}>
            {ui('loadMore')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function Changes({ changes }: { changes: HistoryEntry['changes'] }) {
  const t = useTranslations();
  const label = useLabel();
  const format = useFormat();
  const { data: lookups } = useLookups();
  const customFields = useCustomFields();

  const fieldName = (key: string) => {
    if (key.startsWith('customFields.')) {
      const field = customFields.find((f) => f.key === key.slice('customFields.'.length));
      return field ? label(field.label) : key.slice('customFields.'.length);
    }
    for (const space of ['history.fields', 'customers.fields', 'customers.columns', 'leads.fields'])
      if (t.has(`${space}.${key}`)) return t(`${space}.${key}`);
    return key;
  };
  const hidden = t('history.deletedValue');
  const one = (key: string, value: unknown): string => {
    if (value === null || value === undefined || value === '') return '';
    if (typeof value === 'boolean') return t(value ? 'common.yes' : 'common.no');
    if (typeof value === 'object') {
      // Contactos y direcciones: alcanza con sus datos legibles.
      const item = value as Record<string, unknown>;
      if (typeof item.value === 'string') return item.value;
      const participant = item.memberId ?? item.personId;
      if (typeof participant === 'string') return knownNames.get(participant) ?? hidden;
      if (typeof item.email === 'string') return item.email;
      return ['line1', 'line2', 'city', 'region', 'postalCode', 'countryCode']
        .map((k) => item[k])
        .filter(Boolean)
        .join(', ');
    }
    const text = String(value);
    if (key === 'at') return format.dateTime(text);
    if (key === 'reminders') return t('activities.minutes', { count: Number(value) });
    if (key === 'customerIds') return knownNames.get(text) ?? hidden;
    const named = { type: 'types', priority: 'priorities', direction: 'directions' }[key];
    if (named && t.has(`activities.${named}.${text}`)) return t(`activities.${named}.${text}`);
    if (key === 'relationshipStatus' || key === 'kind' || key === 'structureType') {
      const space = { relationshipStatus: 'statuses', kind: 'kinds', structureType: 'structures' }[
        key
      ];
      return t.has(`customers.${space}.${text}`) ? t(`customers.${space}.${text}`) : text;
    }
    const list = LISTS[key] && lookups?.lists[LISTS[key]]?.find((v) => v.id === text);
    if (list) return label(list.label);
    if (key === 'statusId') {
      const status = lookups?.leadStatuses.find((x) => x.id === text);
      if (status) return label(status.name);
    }
    if (key === 'tagIds') return lookups?.tags.find((x) => x.id === text)?.name ?? hidden;
    if (key === 'teamId') return lookups?.teams.find((x) => x.id === text)?.name ?? hidden;
    const field = customFields.find((f) => key === `customFields.${f.key}`);
    const option = field?.options.find((o) => o.id === text);
    if (option) return label(option.label);
    return knownNames.get(text) ?? text;
  };
  const show = (key: string, value: unknown): string =>
    (Array.isArray(value) ? value.map((v) => one(key, v)).join('; ') : one(key, value)) ||
    t('history.none');

  // Al crear se registra todo, también lo que quedó vacío: eso no aporta.
  const none = t('history.none');
  const entries = (Object.entries(changes) as [string, Change][]).filter(
    ([key, c]) =>
      !(
        c &&
        typeof c === 'object' &&
        'to' in c &&
        !c.masked &&
        show(key, c.from) === none &&
        show(key, c.to) === none
      ),
  );
  if (entries.length === 0) return null;
  return (
    <dl className="text-ink-2 mt-1 flex flex-col gap-0.5">
      {entries.map(([key, change]) => (
        <div key={key} className="flex flex-wrap gap-x-2">
          <dt className="text-ink-3">{fieldName(key)}</dt>
          <dd className="min-w-0 break-words">
            {change && typeof change === 'object' && change.masked
              ? t('history.masked')
              : change && typeof change === 'object' && 'to' in change
                ? t('history.change', { from: show(key, change.from), to: show(key, change.to) })
                : show(key, change)}
          </dd>
        </div>
      ))}
    </dl>
  );
}
