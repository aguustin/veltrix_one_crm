'use client';

import type { CustomerDto, TimelineEntryDto, TimelinePage } from '@crm/contracts';
import { Button, EmptyState, Segmented, Skeleton, Switch } from '@crm/ui';
import { useInfiniteQuery } from '@tanstack/react-query';
import {
  CircleDot,
  Link2,
  Link2Off,
  Merge,
  MessageSquareText,
  Paperclip,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  UserRoundPen,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { ActivityCard } from '@/components/activities/card';
import { TYPE_ICON } from '@/components/activities/bits';
import { Composer } from '@/components/activities/composer';
import { UpcomingActivities } from '@/components/activities/upcoming';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { useFormat } from '@/lib/use-format';
import { customerHref } from './bits';
import { FileRow } from './files';
import { NoteCard } from './notes';

const ICON: Record<string, LucideIcon> = {
  note_added: MessageSquareText,
  file_added: Paperclip,
  created: Plus,
  updated_key_fields: Pencil,
  status_changed: CircleDot,
  owner_changed: UserRoundPen,
  relationship_added: Link2,
  relationship_ended: Link2Off,
  merged: Merge,
  merge_reverted: RotateCcw,
  deleted: Trash2,
  restored: RotateCcw,
};
const GROUPS = ['all', 'activities', 'notes', 'files', 'changes'] as const;
type Group = (typeof GROUPS)[number];

/** Línea de tiempo de la ficha, con el compositor y lo pendiente. */
export function Timeline({ customer }: { customer: CustomerDto }) {
  const t = useTranslations('timeline');
  const ui = useTranslations('ui');
  const format = useFormat();
  const { can } = useSession();
  const [group, setGroup] = useState<Group>('all');
  const [related, setRelated] = useState(false);
  const timeline = useInfiniteQuery({
    queryKey: ['customer', customer.id, 'timeline', { group, related }],
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '30' });
      if (group !== 'all') params.set('group', group);
      if (related) params.set('related', 'true');
      if (pageParam) params.set('cursor', pageParam);
      return api<TimelinePage>(`customers/${customer.id}/timeline?${params}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (previous) => previous,
  });
  const entries = timeline.data?.pages.flatMap((p) => p.items) ?? [];
  const days: { day: string; entries: TimelineEntryDto[] }[] = [];
  for (const entry of entries) {
    const day = format.longDate(entry.occurredAt);
    const last = days.at(-1);
    if (last?.day === day) last.entries.push(entry);
    else days.push({ day, entries: [entry] });
  }

  return (
    <div className="flex flex-col gap-4">
      <Composer customer={customer} />
      {can('activities.view') ? <UpcomingActivities customerId={customer.id} /> : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented
          label={t('filter')}
          value={group}
          onChange={setGroup}
          options={GROUPS.map((g) => ({
            value: g,
            label: t(`groups.${g}`),
          }))}
        />
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={related} onCheckedChange={setRelated} />
          {t(customer.kind === 'company' ? 'relatedCompany' : 'relatedPerson')}
        </label>
      </div>
      {timeline.error && !timeline.data ? (
        <LoadError error={timeline.error} retry={timeline.refetch} />
      ) : timeline.isPending ? (
        <div aria-busy className="flex flex-col gap-3">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className={i % 2 ? 'w-2/3' : 'w-5/6'} />
          ))}
        </div>
      ) : entries.length === 0 ? (
        <EmptyState icon={MessageSquareText} title={t('empty')} />
      ) : (
        days.map(({ day, entries: list }) => (
          <section key={day} aria-label={day}>
            <h3 className="text-ink-3 mb-2 text-xs font-medium">{day}</h3>
            <ol className="flex flex-col gap-3">
              {list.map((entry) => (
                <Entry key={entry.id} entry={entry} customer={customer} />
              ))}
            </ol>
          </section>
        ))
      )}
      {timeline.hasNextPage ? (
        <div className="flex justify-center">
          <Button
            loading={timeline.isFetchingNextPage}
            onClick={() => void timeline.fetchNextPage()}
          >
            {ui('loadMore')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function Entry({ entry, customer }: { entry: TimelineEntryDto; customer: CustomerDto }) {
  const format = useFormat();
  const Icon = entry.activity ? TYPE_ICON[entry.activity.type] : (ICON[entry.type] ?? CircleDot);
  const source = entry.customer ? (
    <Link href={customerHref(entry.customer.id)} className="text-accent-ink hover:underline">
      {entry.customer.name}
    </Link>
  ) : null;
  let detail: ReactNode = null;
  if (entry.note)
    detail = <NoteCard key={entry.note.version} note={entry.note} customerId={customer.id} />;
  else if (entry.activity) detail = <ActivityCard activity={entry.activity} />;
  else if (entry.file) detail = <FileRow file={entry.file} customerId={customer.id} />;

  return (
    <li className="flex gap-3">
      <span className="bg-muted text-ink-2 grid size-7 shrink-0 place-items-center rounded-full">
        <Icon size={14} strokeWidth={1.5} aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="py-1 text-sm">
          <EntryText entry={entry} />
          <span className="text-ink-3 ml-2 text-xs">
            {format.time(entry.occurredAt)}
            {source ? (
              <>
                {' · '}
                {source}
              </>
            ) : null}
          </span>
        </p>
        {detail}
      </div>
    </li>
  );
}

function EntryText({ entry }: { entry: TimelineEntryDto }) {
  const t = useTranslations();
  const { payload, type } = entry;
  const actor = entry.actor?.name ?? t('timeline.system');
  const text = (key: string) => (typeof payload[key] === 'string' ? payload[key] : '');
  const status = (key: string) =>
    t.has(`customers.statuses.${text(key)}`) ? t(`customers.statuses.${text(key)}`) : text(key);
  switch (type) {
    case 'status_changed':
      return t('timeline.entries.status_changed', {
        actor,
        from: status('from'),
        to: status('to'),
      });
    case 'owner_changed':
      return t('timeline.entries.owner_changed', { actor, from: text('from'), to: text('to') });
    case 'updated_key_fields': {
      const fields = Array.isArray(payload.fields) ? payload.fields.map(String) : [];
      return t('timeline.entries.updated_key_fields', {
        actor,
        fields: fields
          .map((f) => (t.has(`customers.fields.${f}`) ? t(`customers.fields.${f}`) : f))
          .join(', '),
      });
    }
    case 'relationship_added':
    case 'relationship_ended':
      return t(`timeline.entries.${type}`, {
        actor,
        person: text('person'),
        company: text('company'),
      });
    case 'activity_logged':
    case 'activity_completed':
      return t(`timeline.entries.${type}`, { actor, type: entry.activity?.type ?? 'task' });
    case 'merged':
    case 'merge_reverted':
      return t(`timeline.entries.${type}`, { actor, name: text('name') });
    case 'file_added':
      return entry.file
        ? t('timeline.entries.file_added', { actor })
        : t('timeline.entries.file_removed', { actor, name: text('filename') });
    default:
      return t.has(`timeline.entries.${type}`)
        ? t(`timeline.entries.${type}`, { actor })
        : t('timeline.entries.other', { actor });
  }
}
