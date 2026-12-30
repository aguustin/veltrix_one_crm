'use client';

import type { ActivityDto, ActivityRow, SetActivityStatus } from '@crm/contracts';
import { addDays } from '@crm/shared/time';
import { Button, Dialog, Field, IconButton, Input, RichTextEditor, Skeleton, toast } from '@crm/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CalendarPlus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ListSelect } from '@/components/customers/pickers';
import {
  refreshActivities,
  toInstant,
  toLocal,
  useActivity,
  useActivityActions,
  useTimezone,
} from '@/lib/activities';
import { api } from '@/lib/client-api';
import { useErrors } from '@/lib/use-errors';
import { defaultReminders } from './draft';
import { useActivityUi } from './ui-context';
import { useDraftDefaults } from './use-draft-defaults';
import { track } from '@/lib/usage';

/** Resultado de una llamada o reunión programada. */
export function CompleteDialog({
  activity: row,
  onClose,
  onDone,
}: {
  activity: ActivityRow;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useTranslations();
  const timezone = useTimezone();
  const { data } = useActivity(row.id);
  const { setStatus } = useActivityActions();
  const [outcomeId, setOutcome] = useState<string | null>(null);
  const [when, setWhen] = useState(() => toLocal(new Date().toISOString(), timezone));
  const [duration, setDuration] = useState(String(row.durationMinutes ?? ''));
  const [description, setDescription] = useState<SetActivityStatus['description']>(null);
  const submit = () =>
    setStatus.mutate(
      {
        activity: row,
        status: 'completed',
        outcomeId,
        ...(when.date ? { completedAt: toInstant(when.date, when.time, timezone) } : {}),
        durationMinutes: duration ? Number(duration) : null,
        ...(description ? { description } : {}),
      },
      { onSuccess: onDone },
    );
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t(`activities.complete.${row.type === 'meeting' ? 'meeting' : 'call'}`)}
      description={row.subject}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button type="submit" form="complete" variant="primary" loading={setStatus.isPending}>
            {t('activities.complete.action')}
          </Button>
        </>
      }
    >
      <form
        id="complete"
        noValidate
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Field label={t('activities.fields.outcomeId')} className="sm:col-span-2">
          <ListSelect
            autoFocus
            list={row.type === 'call' ? 'call_outcome' : 'meeting_outcome'}
            value={outcomeId}
            onChange={setOutcome}
          />
        </Field>
        <Field label={t('activities.fields.completedAt')}>
          <span className="flex gap-2">
            <Input
              type="date"
              aria-label={t('activities.fields.date')}
              className="min-w-0 flex-1"
              value={when.date}
              onChange={(e) => setWhen((w) => ({ ...w, date: e.target.value }))}
            />
            <Input
              type="time"
              aria-label={t('activities.fields.time')}
              className="w-26 shrink-0"
              value={when.time}
              onChange={(e) => setWhen((w) => ({ ...w, time: e.target.value }))}
            />
          </span>
        </Field>
        <Field label={t('activities.fields.durationMinutes')}>
          <Input
            type="number"
            min={1}
            inputMode="numeric"
            value={duration}
            onChange={(e) => setDuration(e.target.value)}
          />
        </Field>
        <div className="flex flex-col gap-1 sm:col-span-2">
          <span className="text-sm font-medium">{t('activities.fields.description')}</span>
          {data ? (
            <RichTextEditor
              label={t('activities.fields.description')}
              {...(data.description ? { initial: data.description } : {})}
              onChange={(doc, isEmpty) =>
                setDescription(isEmpty ? null : (doc as SetActivityStatus['description']))
              }
              onSubmit={submit}
            />
          ) : (
            <Skeleton className="h-28 w-full" />
          )}
        </div>
      </form>
    </Dialog>
  );
}

const QUICK = [
  { id: 'tomorrow', days: 1 },
  { id: 'threeDays', days: 3 },
  { id: 'nextWeek', days: 7 },
] as const;

/** Fechas rápidas para el seguimiento de una interacción (docs/ux-ui.md §6.4). */
export function FollowUp({ activity, onClose }: { activity: ActivityRow; onClose: () => void }) {
  const t = useTranslations('activities.followUp');
  const ui = useActivityUi();
  const client = useQueryClient();
  const { showError } = useErrors();
  const defaults = useDraftDefaults();
  const records = activity.customers.filter((c) => !c.restricted);
  const subject = t('subject', { subject: activity.subject }).slice(0, 300);
  const today = toLocal(defaults.now.toISOString(), defaults.timezone).date;
  const create = useMutation({
    mutationFn: (days: number) =>
      api<ActivityDto>('activities', {
        method: 'POST',
        body: {
          type: 'task',
          subject,
          at: toInstant(addDays(today, days), '00:00', defaults.timezone),
          allDay: true,
          customerIds: records.map((c) => c.id),
          reminders: defaultReminders(true, defaults.reminder),
        },
      }),
    onSuccess: (saved) => {
      track('activity_created');
      toast({
        title: t('created'),
        action: { label: t('open'), onClick: () => ui.open(saved.id) },
      });
      onClose();
    },
    onError: showError,
    onSettled: () => refreshActivities(client),
  });
  return (
    <div className="flex flex-wrap items-center gap-2">
      {QUICK.map(({ id, days }) => (
        <Button key={id} disabled={create.isPending} onClick={() => create.mutate(days)}>
          {t(id)}
        </Button>
      ))}
      <Button
        icon={CalendarPlus}
        onClick={() => {
          onClose();
          ui.create({ type: 'task', subject, customers: records });
        }}
      >
        {t('other')}
      </Button>
    </div>
  );
}

/** La misma sugerencia, dentro del compositor. */
export function FollowUpBanner(props: { activity: ActivityRow; onClose: () => void }) {
  const t = useTranslations();
  return (
    <div
      role="status"
      className="bg-accent-subtle flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md px-3 py-2"
    >
      <p className="text-sm font-medium">{t('activities.followUp.title')}</p>
      <FollowUp {...props} />
      <span className="ml-auto">
        <IconButton icon={X} size="sm" label={t('ui.close')} onClick={props.onClose} />
      </span>
    </div>
  );
}
