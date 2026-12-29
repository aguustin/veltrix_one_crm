'use client';

import type { NotificationDto } from '@crm/contracts';
import { addDays, localDate } from '@crm/shared/time';
import {
  Button,
  buttonClass,
  cn,
  EmptyState,
  IconButton,
  Menu,
  MenuItem,
  MenuSeparator,
  Segmented,
  Skeleton,
} from '@crm/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlarmClock,
  Bell,
  CalendarClock,
  CalendarPlus,
  CheckCheck,
  RefreshCw,
  CircleAlert,
  Handshake,
  Hourglass,
  Mail,
  MailOpen,
  MailWarning,
  MessageCircle,
  Settings,
  Workflow,
  OctagonAlert,
  AtSign,
  BellOff,
  BellRing,
  ShieldAlert,
  Webhook,
  UserRoundPen,
  type LucideIcon,
  FileCheck,
  FileDown,
  FileClock,
} from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { LoadError } from '@/components/load-error';
import { toInstant, useTimezone } from '@/lib/activities';
import { api } from '@/lib/client-api';
import {
  notificationHref,
  useMarkNotification,
  useNotifications,
  useNotificationText,
  useSnoozeNotification,
  useUnread,
  type NotificationFilter,
} from '@/lib/notifications';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';

const FILTERS: NotificationFilter[] = ['all', 'unread', 'assignments', 'snoozed'];
const ICON: Record<NotificationDto['type'], LucideIcon> = {
  record_assigned: UserRoundPen,
  activity_assigned: CalendarPlus,
  activity_reminder: AlarmClock,
  activity_overdue: CircleAlert,
  team_activity_overdue: CircleAlert,
  opportunity_stalled: Hourglass,
  team_opportunity_closed: Handshake,
  proposal_approval_requested: FileClock,
  proposal_approval_decided: FileCheck,
  import_finished: FileDown,
  renewal_due: CalendarClock,
  renewal_auto_renewed: RefreshCw,
  email_received: MailOpen,
  email_failed: MailWarning,
  automation_errored: OctagonAlert,
  automation_notice: Workflow,
  mention: AtSign,
  security_alert: ShieldAlert,
  webhook_disabled: Webhook,
  mailbox_disconnected: MailWarning,
  whatsapp_received: MessageCircle,
};

/** Avisos por día. Se usa en el panel del encabezado y en la página completa. */
export function Inbox({ onNavigate }: { onNavigate?: () => void }) {
  const t = useTranslations();
  const format = useFormat();
  const timezone = useTimezone();
  const client = useQueryClient();
  const { showError } = useErrors();
  const [filter, setFilter] = useState<NotificationFilter>('all');
  const inbox = useNotifications(filter);
  const { data: unread = 0 } = useUnread();
  const markAll = useMutation({
    mutationFn: () => api('notifications/read-all', { method: 'POST' }),
    onError: showError,
    onSettled: () => client.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const today = localDate(format.now, timezone);
  const days: { day: string; items: NotificationDto[] }[] = [];
  for (const n of inbox.data?.pages.flatMap((p) => p.items) ?? []) {
    const day = localDate(new Date(n.createdAt), timezone);
    const last = days.at(-1);
    if (last?.day === day) last.items.push(n);
    else days.push({ day, items: [n] });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented
          label={t('notifications.filter')}
          value={filter}
          onChange={setFilter}
          options={FILTERS.map((f) => ({ value: f, label: t(`notifications.filters.${f}`) }))}
        />
        <span className="flex items-center">
          <IconButton
            icon={CheckCheck}
            label={t('notifications.markAll')}
            disabled={unread === 0 || markAll.isPending}
            onClick={() => markAll.mutate()}
          />
          <Link
            href="/settings/me/notifications"
            onClick={onNavigate}
            aria-label={t('notifications.preferences')}
            title={t('notifications.preferences')}
            className={cn(buttonClass('tertiary'), 'aspect-square px-0')}
          >
            <Settings size={16} strokeWidth={1.5} aria-hidden />
          </Link>
        </span>
      </div>
      {inbox.error && !inbox.data ? (
        <LoadError error={inbox.error} retry={inbox.refetch} />
      ) : inbox.isPending ? (
        <div aria-busy className="flex flex-col gap-3">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      ) : days.length === 0 ? (
        <EmptyState
          icon={Bell}
          title={t(
            filter === 'unread'
              ? 'notifications.allRead'
              : filter === 'snoozed'
                ? 'notifications.snoozedEmpty'
                : 'header.notificationsEmpty',
          )}
          description={t('header.notificationsEmptyBody')}
        />
      ) : (
        days.map(({ day, items }) => (
          <section
            key={day}
            aria-label={day === today ? t('notifications.today') : format.day(day)}
          >
            <h3 className="text-ink-3 mb-1 text-xs font-medium">
              {day === today ? t('notifications.today') : format.day(day)}
            </h3>
            <ul className="-mx-2 flex flex-col">
              {items.map((n) => (
                <Item key={n.id} notification={n} onNavigate={onNavigate} />
              ))}
            </ul>
          </section>
        ))
      )}
      {inbox.hasNextPage ? (
        <div className="flex justify-center">
          <Button loading={inbox.isFetchingNextPage} onClick={() => void inbox.fetchNextPage()}>
            {t('ui.loadMore')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function Item({
  notification: n,
  onNavigate,
}: {
  notification: NotificationDto;
  onNavigate?: (() => void) | undefined;
}) {
  const t = useTranslations('notifications');
  const format = useFormat();
  const text = useNotificationText();
  const mark = useMarkNotification();
  const isRead = n.readAt !== null;
  const href = notificationHref(n);
  const Icon = ICON[n.type];
  const { subject } = n;
  const detail =
    n.count === 1 && subject?.kind === 'activity'
      ? [
          subject.at &&
            (subject.allDay
              ? format.day(localDate(new Date(subject.at), subject.timezone))
              : format.dateTime(subject.at)),
          subject.customer?.name,
        ]
          .filter(Boolean)
          .join(' · ')
      : '';
  const body = (
    <>
      <span className={cn('block break-words', !isRead && 'font-medium')}>{text(n)}</span>
      {detail ? <span className="text-ink-2 block truncate">{detail}</span> : null}
      <time dateTime={n.createdAt} className="text-ink-3 text-xs">
        {format.time(n.createdAt)}
      </time>
    </>
  );
  return (
    <li className="hover:bg-muted flex items-start gap-3 rounded-sm px-2 py-2 text-sm">
      <span
        className={cn(
          'mt-0.5 grid size-7 shrink-0 place-items-center rounded-full',
          isRead ? 'bg-muted text-ink-3' : 'bg-accent-subtle text-accent-ink',
        )}
      >
        <Icon size={14} strokeWidth={1.5} aria-hidden />
      </span>
      {href ? (
        <Link
          href={href}
          prefetch={false}
          className="min-w-0 flex-1 rounded-sm"
          onClick={() => {
            if (!isRead) mark.mutate({ id: n.id, read: true });
            onNavigate?.();
          }}
        >
          {isRead ? null : <span className="sr-only">{`${t('unread')}: `}</span>}
          {body}
        </Link>
      ) : (
        <div className="min-w-0 flex-1">{body}</div>
      )}
      <IconButton
        icon={isRead ? Mail : MailOpen}
        size="sm"
        label={t(isRead ? 'markUnread' : 'markRead')}
        onClick={() => mark.mutate({ id: n.id, read: !isRead })}
      />
      <SnoozeMenu notification={n} />
    </li>
  );
}

/** E13: posponer un aviso; vuelve arriba de la bandeja a la hora elegida. */
function SnoozeMenu({ notification: n }: { notification: NotificationDto }) {
  const t = useTranslations('notifications');
  const format = useFormat();
  const timezone = useTimezone();
  const snooze = useSnoozeNotification();
  const today = localDate(format.now, timezone);
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  const nextMonday = addDays(today, (8 - weekday) % 7 || 7);
  const options = [
    { key: 'hour', until: new Date(format.now.getTime() + 60 * 60_000).toISOString() },
    { key: 'tomorrow', until: toInstant(addDays(today, 1), '09:00', timezone) },
    { key: 'nextWeek', until: toInstant(nextMonday, '09:00', timezone) },
  ] as const;
  return (
    <Menu
      trigger={
        <IconButton
          icon={n.snoozedUntil ? BellRing : BellOff}
          size="sm"
          label={
            n.snoozedUntil
              ? t('snoozedUntil', { date: format.dateTime(n.snoozedUntil) })
              : t('snooze')
          }
        />
      }
    >
      {options.map((o) => (
        <MenuItem key={o.key} onSelect={() => snooze.mutate({ id: n.id, until: o.until })}>
          {t(`snoozeOptions.${o.key}`)}
        </MenuItem>
      ))}
      {n.snoozedUntil ? (
        <>
          <MenuSeparator />
          <MenuItem icon={BellRing} onSelect={() => snooze.mutate({ id: n.id, until: null })}>
            {t('unsnooze')}
          </MenuItem>
        </>
      ) : null}
    </Menu>
  );
}
