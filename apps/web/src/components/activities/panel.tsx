'use client';

import type { ActivityDto, CustomerDto, TimelinePage } from '@crm/contracts';
import { localDate } from '@crm/shared/time';
import {
  Button,
  buttonClass,
  EmptyState,
  IconButton,
  Menu,
  MenuItem,
  MenuSeparator,
  RichText,
  Skeleton,
  Tabs,
} from '@crm/ui';
import { useQuery } from '@tanstack/react-query';
import {
  Ban,
  Check,
  Ellipsis,
  Mail,
  Pencil,
  Phone,
  RotateCcw,
  SearchX,
  Trash2,
} from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import {
  contactHref,
  CustomerLink,
  Member,
  StatusBadge as CustomerStatus,
  When,
} from '@/components/customers/bits';
import { History } from '@/components/customers/history';
import { PinnedNotes } from '@/components/customers/notes';
import { threadHref } from '@/lib/communication';
import { customerRef } from '@/lib/records';
import { useListValues } from '@/components/customers/pickers';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { shownAt, useActivity, useActivityActions } from '@/lib/activities';
import { api, ApiError } from '@/lib/client-api';
import { useCustomer } from '@/lib/customers';
import { useFormat } from '@/lib/use-format';
import { useLabel } from '@/lib/use-label';
import {
  ActivityLink,
  OpportunityLink,
  PriorityBadge,
  StatusBadge,
  TypeIcon,
  useActivityWhen,
  useOutcome,
} from './bits';
import { useReminderText } from './form';
import { useRecurrenceText } from './recurrence';
import { useActivityUi, type PanelTab } from './ui-context';
import { UpcomingActivities } from './upcoming';
import { Comments } from '@/components/customers/comments';

/** Panel de una actividad: en un lateral o como página propia. */
export function ActivityPanel({
  id,
  initialTab = 'details',
  onClose,
}: {
  id: string;
  initialTab?: PanelTab;
  /** Al eliminarla. */
  onClose: () => void;
}) {
  const t = useTranslations('activities');
  const { can } = useSession();
  const activity = useActivity(id);
  const [tab, setTab] = useState<PanelTab>(initialTab);
  const { data } = activity;
  if (activity.error && !data) {
    if (activity.error instanceof ApiError && activity.error.status === 404)
      return <EmptyState icon={SearchX} title={t('notFound')} description={t('notFoundBody')} />;
    return <LoadError error={activity.error} retry={activity.refetch} />;
  }
  if (!data)
    return (
      <div aria-busy className="flex flex-col gap-3">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className={i % 2 ? 'w-2/3' : 'w-5/6'} />
        ))}
      </div>
    );
  const record = data.customers.find((c) => !c.restricted);
  return (
    <div className="flex flex-col gap-4">
      <PanelHeader activity={data} onClose={onClose} />
      <Tabs
        label={t('panelTabs')}
        value={tab}
        onChange={(v) => setTab(v as PanelTab)}
        items={[
          { value: 'details', label: t('tabs.details'), content: <Details activity={data} /> },
          {
            value: 'comments',
            label: t('tabs.comments'),
            content: <Comments target="activity" id={id} />,
          },
          ...(record
            ? [
                {
                  value: 'context',
                  label: t('tabs.context'),
                  content: <Context customerId={record.id} activityId={id} />,
                },
              ]
            : []),
          ...(can('audit.view')
            ? [
                {
                  value: 'history',
                  label: t('tabs.history'),
                  content: (
                    <History path={`activities/${id}`} queryKey={['activities', 'one', id]} />
                  ),
                },
              ]
            : []),
        ]}
      />
    </div>
  );
}

function PanelHeader({ activity, onClose }: { activity: ActivityDto; onClose: () => void }) {
  const t = useTranslations();
  const ui = useActivityUi();
  const when = useActivityWhen();
  const { setStatus } = useActivityActions();
  const { can, status } = activity;
  // Lo registrado ya ocurrido nunca estuvo pendiente: no se puede reabrir.
  const canReopen = activity.dueAt !== null || activity.type === 'task';
  return (
    <header className="flex flex-col gap-3">
      <div className="flex items-start gap-2">
        <span className="pt-1">
          <TypeIcon type={activity.type} size={20} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-md font-semibold break-words">{activity.subject}</h2>
          <p className="text-ink-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <span>{when(activity)}</span>
            <StatusBadge activity={activity} />
            <PriorityBadge activity={activity} />
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {can.edit && status === 'planned' ? (
          <Button
            variant="primary"
            icon={Check}
            loading={setStatus.isPending}
            onClick={() => ui.toggle(activity)}
          >
            {t('activities.complete.action')}
          </Button>
        ) : null}
        {can.edit && status !== 'planned' && canReopen ? (
          <Button
            icon={RotateCcw}
            loading={setStatus.isPending}
            onClick={() => setStatus.mutate({ activity, status: 'planned' })}
          >
            {t('activities.reopen')}
          </Button>
        ) : null}
        {can.edit ? (
          <Button icon={Pencil} onClick={() => ui.edit(activity)}>
            {t('common.edit')}
          </Button>
        ) : null}
        {can.delete || (can.edit && status === 'planned') ? (
          <Menu
            trigger={
              <IconButton
                icon={Ellipsis}
                variant="secondary"
                label={t('common.moreActions', { name: activity.subject })}
                tooltip={false}
              />
            }
          >
            {can.edit && status === 'planned' ? (
              <MenuItem
                icon={Ban}
                onSelect={() => setStatus.mutate({ activity, status: 'cancelled' })}
              >
                {t('activities.cancelActivity')}
              </MenuItem>
            ) : null}
            {can.delete ? (
              <>
                <MenuSeparator />
                <MenuItem icon={Trash2} danger onSelect={() => ui.remove(activity, onClose)}>
                  {t('common.delete')}
                </MenuItem>
              </>
            ) : null}
          </Menu>
        ) : null}
      </div>
    </header>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  if (children === null || children === undefined || children === '') return null;
  return (
    <div className="grid gap-x-3 py-1.5 sm:grid-cols-[150px_minmax(0,1fr)]">
      <dt className="text-ink-3">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function Details({ activity: a }: { activity: ActivityDto }) {
  const t = useTranslations('activities');
  const format = useFormat();
  const label = useLabel();
  const outcome = useOutcome(a);
  const reminderText = useReminderText();
  const recurrenceText = useRecurrenceText();
  const category = useListValues('activity_category').find((v) => v.id === a.categoryId);
  const main = shownAt(a);
  const date = main ? localDate(new Date(main), a.timezone) : null;
  return (
    <div className="flex flex-col gap-4">
      {a.description ? <RichText doc={a.description} /> : null}
      {a.emailThreadId ? (
        <Link href={threadHref(a.emailThreadId)} className={buttonClass('secondary', 'sm')}>
          <Mail size={14} aria-hidden />
          {t('viewEmail')}
        </Link>
      ) : null}
      <dl className="divide-line divide-y text-sm">
        <Row label={t('fields.customerIds')}>
          {a.customers.length > 0 ? (
            <ul className="flex flex-col gap-1">
              {a.customers.map((c) => (
                <li key={c.id}>
                  <CustomerLink customer={c} icon />
                </li>
              ))}
            </ul>
          ) : (
            t('personal')
          )}
        </Row>
        {a.opportunities.length > 0 ? (
          <Row label={t('fields.opportunityIds')}>
            <ul className="flex flex-col gap-1">
              {a.opportunities.map((o) => (
                <li key={o.id}>
                  <OpportunityLink opportunity={o} />
                </li>
              ))}
            </ul>
          </Row>
        ) : null}
        <Row label={t('fields.ownerId')}>
          <Member member={a.owner} />
        </Row>
        {a.assignedBy ? (
          <Row label={t('fields.assignedBy')}>
            <Member member={a.assignedBy} />
          </Row>
        ) : null}
        <Row label={t('fields.outcomeId')}>{outcome}</Row>
        <Row label={t('fields.direction')}>
          {a.direction ? t(`directions.${a.direction}`) : null}
        </Row>
        <Row label={t('fields.durationMinutes')}>
          {a.durationMinutes ? t('minutes', { count: a.durationMinutes }) : null}
        </Row>
        <Row label={t('fields.location')}>{a.location}</Row>
        <Row label={t('fields.categoryId')}>{category ? label(category.label) : null}</Row>
        <Row label={t('fields.participants')}>
          {a.participants.length > 0 ? (
            <ul className="flex flex-col gap-1">
              {a.participants.map((p) => (
                <li key={p.id}>
                  {p.member ? (
                    <Member member={p.member} />
                  ) : p.person ? (
                    <CustomerLink customer={p.person} icon />
                  ) : (
                    p.email
                  )}
                </li>
              ))}
            </ul>
          ) : null}
        </Row>
        <Row label={t('fields.recurrence')}>
          {a.recurrence ? recurrenceText(a.recurrence, date) : null}
        </Row>
        <Row label={t('fields.reminders')}>
          {a.reminders.length > 0 && a.status === 'planned'
            ? a.reminders.map((m) => reminderText(m, a.allDay)).join(' · ')
            : null}
        </Row>
        {a.status === 'completed' && a.dueAt ? (
          <Row label={t('fields.dueAt')}>
            {a.allDay
              ? format.day(localDate(new Date(a.dueAt), a.timezone))
              : format.dateTime(a.startAt ?? a.dueAt)}
          </Row>
        ) : null}
        <Row label={t('fields.completedBy')}>
          {a.completedBy ? <Member member={a.completedBy} /> : null}
        </Row>
        <Row label={t('fields.createdAt')}>
          {`${format.dateTime(a.createdAt)}${a.createdBy ? ` · ${a.createdBy.name}` : ''}`}
        </Row>
      </dl>
    </div>
  );
}

/** Preparación de la reunión: lo que hay que saber del cliente, en una sola pantalla. */
function Context({ customerId, activityId }: { customerId: string; activityId: string }) {
  const t = useTranslations('activities');
  const customer = useCustomer(customerId);
  const recent = useQuery({
    queryKey: ['customer', customerId, 'timeline', { context: true }],
    queryFn: () => api<TimelinePage>(`customers/${customerId}/timeline?limit=5&group=activities`),
  });
  if (customer.error) return <LoadError error={customer.error} retry={customer.refetch} />;
  if (!customer.data) return <Skeleton className="h-24 w-full" />;
  const c = customer.data;
  const items = (recent.data?.items ?? []).flatMap((e) => (e.activity ? [e.activity] : []));
  return (
    <div className="flex flex-col gap-4 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="text-md font-medium">
          <CustomerLink customer={{ ...c, restricted: false }} icon />
        </span>
        <CustomerStatus status={c.relationshipStatus} />
        <Member member={c.owner} />
      </div>
      <ContextContact customer={c} />
      <PinnedNotes record={customerRef(customerId)} />
      <section>
        <h3 className="mb-2 text-sm font-semibold">{t('recent')}</h3>
        {items.length === 0 ? (
          <p className="text-ink-3">{t('noRecent')}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {items.map((a) => (
              <li key={a.id} className="flex items-start gap-2">
                <TypeIcon type={a.type} />
                <span className="min-w-0 flex-1">
                  <ActivityLink id={a.id} className="font-medium">
                    {a.subject}
                  </ActivityLink>
                  {a.description ? (
                    <RichText doc={a.description} className="text-ink-2 line-clamp-3" />
                  ) : null}
                </span>
                <span className="text-ink-3 shrink-0 text-xs">
                  {a.completedAt ? <When iso={a.completedAt} /> : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <UpcomingActivities record={customerRef(customerId)} exclude={activityId} />
    </div>
  );
}

function ContextContact({ customer }: { customer: CustomerDto }) {
  const t = useTranslations('customers');
  const ui = useActivityUi();
  if (!customer.phone && !customer.email) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {customer.phone ? (
        <a
          href={contactHref('phone', customer.phone) ?? undefined}
          onClick={() => ui.called(customer)}
          className={buttonClass()}
        >
          <Phone size={16} strokeWidth={1.5} aria-hidden />
          {t('call')}
        </a>
      ) : null}
      {customer.email ? (
        <a href={contactHref('email', customer.email) ?? undefined} className={buttonClass()}>
          <Mail size={16} strokeWidth={1.5} aria-hidden />
          {t('write')}
        </a>
      ) : null}
    </div>
  );
}
