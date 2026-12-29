'use client';

import type { TimelineEntryDto, TimelinePage } from '@crm/contracts';
import { Button, EmptyState, Segmented, Skeleton, Switch } from '@crm/ui';
import { useInfiniteQuery } from '@tanstack/react-query';
import {
  ArrowRightLeft,
  Ban,
  CalendarClock,
  CalendarX,
  ChevronsRight,
  CircleDot,
  FileCheck,
  FileClock,
  FileText,
  FileX,
  Handshake,
  Send,
  Link2,
  Link2Off,
  Merge,
  MessageSquareText,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  ThumbsDown,
  Trash2,
  Trophy,
  UserRoundPen,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { ActivityCard } from '@/components/activities/card';
import { TYPE_ICON } from '@/components/activities/bits';
import { UpcomingActivities } from '@/components/activities/upcoming';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { useLookups } from '@/lib/customers';
import { recordKey, recordPath, type RecordTarget } from '@/lib/records';
import { useFormat } from '@/lib/use-format';
import { useLabel } from '@/lib/use-label';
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
  disqualified: Ban,
  reopened: RotateCcw,
  converted: ArrowRightLeft,
  created_from_lead: ArrowRightLeft,
  opportunity_added: Handshake,
  stage_changed: ChevronsRight,
  pipeline_changed: Workflow,
  won: Trophy,
  lost: ThumbsDown,
  proposal_created: FileText,
  proposal_sent: Send,
  proposal_accepted: FileCheck,
  proposal_declined: FileX,
  proposal_withdrawn: FileX,
  proposal_expired: FileClock,
  service_added: CalendarClock,
  service_renewed: RefreshCw,
  service_not_renewed: CalendarX,
  service_cancelled: CalendarX,
};
const GROUPS = ['all', 'activities', 'notes', 'files', 'changes'] as const;
type Group = (typeof GROUPS)[number];

/**
 * Línea de tiempo de la ficha, con el compositor y lo pendiente. `links`: lo que se vincula a una
 * actividad nueva (un cliente y su empresa, o el lead).
 */
export function Timeline({ record, composer }: { record: RecordTarget; composer?: ReactNode }) {
  const t = useTranslations('timeline');
  const ui = useTranslations('ui');
  const format = useFormat();
  const { can } = useSession();
  const [group, setGroup] = useState<Group>('all');
  const [related, setRelated] = useState(false);
  const timeline = useInfiniteQuery({
    queryKey: [...recordKey(record), 'timeline', { group, related }],
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '30' });
      if (group !== 'all') params.set('group', group);
      if (related) params.set('related', 'true');
      if (pageParam) params.set('cursor', pageParam);
      return api<TimelinePage>(`${recordPath(record)}/timeline?${params}`);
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
      {composer}
      {can('activities.view') ? <UpcomingActivities record={record} /> : null}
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
        {record.kind ? (
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={related} onCheckedChange={setRelated} />
            {t(record.kind === 'company' ? 'relatedCompany' : 'relatedPerson')}
          </label>
        ) : null}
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
                <Entry key={entry.id} entry={entry} record={record} />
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

function Entry({ entry, record }: { entry: TimelineEntryDto; record: RecordTarget }) {
  const format = useFormat();
  const Icon = entry.activity ? TYPE_ICON[entry.activity.type] : (ICON[entry.type] ?? CircleDot);
  const source = entry.customer ? (
    <Link href={customerHref(entry.customer.id)} className="text-accent-ink hover:underline">
      {entry.customer.name}
    </Link>
  ) : null;
  let detail: ReactNode = null;
  if (entry.note) detail = <NoteCard key={entry.note.version} note={entry.note} record={record} />;
  else if (entry.activity) detail = <ActivityCard activity={entry.activity} />;
  else if (entry.file) detail = <FileRow file={entry.file} record={record} />;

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
  const actor = entry.automation
    ? t('timeline.automation', { name: entry.automation.name })
    : (entry.actor?.name ?? t('timeline.system'));
  const text = (key: string) => (typeof payload[key] === 'string' ? payload[key] : '');
  const label = useLabel();
  const format = useFormat();
  const { data: lookups } = useLookups();
  // Clientes guardan la clave del estado; leads, el nombre configurable del estado ({ es, en }).
  const status = (key: string) => {
    const value = payload[key];
    if (value && typeof value === 'object' && 'es' in value) {
      return label(value as { es: string; en?: string });
    }
    return t.has(`customers.statuses.${text(key)}`)
      ? t(`customers.statuses.${text(key)}`)
      : text(key);
  };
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
    case 'converted':
    case 'created_from_lead':
      return t(`timeline.entries.${type}`, {
        actor,
        lead: text('lead'),
        records: [text('person'), text('company')].filter(Boolean).join(' · '),
      });
    case 'disqualified':
      return t('timeline.entries.disqualified', { actor });
    case 'stage_changed':
    case 'pipeline_changed':
      return t(`timeline.entries.${type}`, { actor, from: status('from'), to: status('to') });
    case 'proposal_created':
    case 'proposal_sent':
    case 'proposal_accepted':
    case 'proposal_declined':
    case 'proposal_withdrawn':
    case 'proposal_expired':
      return t(`timeline.entries.${type}`, {
        actor,
        number: text('number'),
        version: String(payload.version ?? payload.versionNumber ?? ''),
      });
    case 'opportunity_added':
      return t('timeline.entries.opportunity_added', { actor, name: text('name') });
    case 'service_added':
      return t('timeline.entries.service_added', { actor, name: text('name') });
    case 'service_renewed':
      return t(
        payload.automatic
          ? 'timeline.entries.service_renewed_auto'
          : 'timeline.entries.service_renewed',
        {
          actor,
          name: text('name'),
          date: text('endDate') ? format.day(text('endDate')) : '—',
        },
      );
    case 'service_not_renewed':
    case 'service_cancelled': {
      const list =
        type === 'service_cancelled' ? 'service_cancel_reason' : 'service_not_renewed_reason';
      const reason =
        lookups?.lists[list]?.find((v) => v.id === text('reasonId')) ??
        lookups?.lists.lost_reason?.find((v) => v.id === text('reasonId'));
      return t(`timeline.entries.${type}`, {
        actor,
        name: text('name'),
        reason: reason ? label(reason.label) : '—',
      });
    }
    case 'won': {
      const amount = text('amount');
      return amount
        ? t('timeline.entries.won_amount', {
            actor,
            name: text('name'),
            amount: format.money(amount, text('currency') || null),
          })
        : t('timeline.entries.won', { actor, name: text('name') });
    }
    case 'lost': {
      const reason = lookups?.lists.lost_reason?.find((v) => v.id === text('reasonId'));
      return reason
        ? t('timeline.entries.lost_reason', {
            actor,
            name: text('name'),
            reason: label(reason.label),
          })
        : t('timeline.entries.lost', { actor, name: text('name') });
    }
    case 'reopened':
      return typeof payload.from === 'string'
        ? t('timeline.entries.reopened_opportunity', { actor })
        : t('timeline.entries.reopened', { actor });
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
