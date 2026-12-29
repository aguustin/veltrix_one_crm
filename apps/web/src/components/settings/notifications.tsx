'use client';

import {
  CHANNEL_FREQUENCIES,
  NotificationChannel,
  NotificationType,
  type NotificationFrequency,
  type NotificationPreferences,
  type NotificationSchedule,
  type UpdateNotificationPreferences,
} from '@crm/contracts';
import {
  Banner,
  Button,
  Card,
  Checkbox,
  Field,
  Input,
  PageHeader,
  Select,
  Skeleton,
  Switch,
  toast,
} from '@crm/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, RotateCcw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { api } from '@/lib/client-api';
import { usePush } from '@/lib/push';
import { useErrors } from '@/lib/use-errors';

const TYPES = NotificationType.options;
const CHANNELS = NotificationChannel.options;

/** Qué avisos llegan y por dónde: los propios, o los valores iniciales de la organización. */
export function NotificationSettingsPage({ scope }: { scope: 'me' | 'organization' }) {
  const t = useTranslations();
  const client = useQueryClient();
  const { showError } = useErrors();
  const path = scope === 'me' ? 'me/notification-preferences' : 'settings/notifications';
  const queryKey = ['notification-preferences', scope];
  const preferences = useQuery({
    queryKey,
    queryFn: () => api<NotificationPreferences>(path),
  });
  const save = useMutation({
    mutationFn: (items: UpdateNotificationPreferences['items']) =>
      api<NotificationPreferences>(path, { method: 'PUT', body: { items } }),
    onSuccess: (data) => {
      client.setQueryData(queryKey, data);
      if (scope === 'organization')
        void client.invalidateQueries({ queryKey: ['notification-preferences', 'me'] });
      toast({ title: t('common.saved') });
    },
    onError: showError,
  });
  const items = preferences.data?.items ?? [];
  const find = (type: NotificationType, channel: NotificationChannel) =>
    items.find((i) => i.type === type && i.channel === channel);
  const changed = items.filter((i) => !i.isDefault);

  return (
    <>
      <PageHeader
        title={t(scope === 'me' ? 'settings.notifications' : 'settings.orgNotifications')}
        description={t(`notifications.settings.${scope}`)}
      />
      {preferences.error ? (
        <LoadError error={preferences.error} retry={preferences.refetch} />
      ) : !preferences.data ? (
        <Card className="max-w-180">
          <Skeleton className="h-48 w-full" />
        </Card>
      ) : (
        <Card
          className="max-w-180"
          {...(changed.length > 0
            ? {
                footer: (
                  <Button
                    icon={RotateCcw}
                    loading={save.isPending}
                    onClick={() =>
                      save.mutate(
                        changed.map(({ type, channel }) => ({ type, channel, frequency: null })),
                      )
                    }
                  >
                    {t('notifications.settings.reset')}
                  </Button>
                ),
              }
            : {})}
        >
          <table className="w-full text-sm">
            <caption className="sr-only">{t('settings.notifications')}</caption>
            <thead>
              <tr className="border-line border-b">
                <th scope="col" className="pb-2 text-left font-medium">
                  {t('notifications.settings.type')}
                </th>
                {CHANNELS.map((c) => (
                  <th key={c} scope="col" className="w-20 pb-2 text-center font-medium sm:w-28">
                    {t(`notifications.channels.${c}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-line divide-y">
              {TYPES.map((type) => (
                <tr key={type}>
                  <th scope="row" className="py-3 pr-3 text-left font-normal">
                    <span className="block font-medium">{t(`notifications.types.${type}`)}</span>
                    <span className="text-ink-3 block text-xs">
                      {t(`notifications.typeHints.${type}`)}
                    </span>
                  </th>
                  {CHANNELS.map((channel) => (
                    <td key={channel} className="py-3 text-center align-middle">
                      {CHANNEL_FREQUENCIES[channel].length > 2 ? (
                        <Select
                          value={find(type, channel)?.frequency ?? 'off'}
                          disabled={save.isPending}
                          aria-label={`${t(`notifications.types.${type}`)} · ${t(`notifications.channels.${channel}`)}`}
                          onChange={(e) =>
                            save.mutate([
                              { type, channel, frequency: e.target.value as NotificationFrequency },
                            ])
                          }
                          className="w-auto"
                        >
                          {CHANNEL_FREQUENCIES[channel].map((f) => (
                            <option key={f} value={f}>
                              {t(`notifications.frequencies.${f}`)}
                            </option>
                          ))}
                        </Select>
                      ) : (
                        <Switch
                          checked={find(type, channel)?.frequency === 'immediate'}
                          disabled={save.isPending}
                          aria-label={`${t(`notifications.types.${type}`)} · ${t(`notifications.channels.${channel}`)}`}
                          onCheckedChange={(on) =>
                            save.mutate([{ type, channel, frequency: on ? 'immediate' : 'off' }])
                          }
                          className="inline-block align-middle"
                        />
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {scope === 'me' && preferences.data?.schedule ? (
        <>
          <PushCard />
          <ScheduleCard schedule={preferences.data.schedule} />
        </>
      ) : null}
    </>
  );
}

/** E13: avisos push en este navegador. */
function PushCard() {
  const t = useTranslations('notifications.push');
  const { showError } = useErrors();
  const push = usePush();
  return (
    <Card className="mt-4 max-w-180" title={t('title')}>
      <p className="text-ink-2 mb-3 text-sm">{t('description')}</p>
      {push.state === 'on' || push.state === 'off' ? (
        <Button
          icon={BellRing}
          loading={push.busy}
          variant={push.state === 'on' ? 'secondary' : 'primary'}
          onClick={() => (push.state === 'on' ? push.disable() : push.enable()).catch(showError)}
        >
          {t(push.state === 'on' ? 'disable' : 'enable')}
        </Button>
      ) : (
        <Banner tone="info">{t(`state.${push.state}`)}</Banner>
      )}
    </Card>
  );
}

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7];

/** E13: hora local de los resúmenes y horario silencioso. */
function ScheduleCard({ schedule }: { schedule: NotificationSchedule }) {
  const t = useTranslations('notifications.schedule');
  const client = useQueryClient();
  const { showError } = useErrors();
  const [draft, setDraft] = useState(schedule);
  useEffect(() => setDraft(schedule), [schedule]);
  const quiet = draft.quietStart !== null;
  const save = useMutation({
    mutationFn: () =>
      api<NotificationSchedule>('me/notification-schedule', { method: 'PUT', body: draft }),
    onSuccess: (data) => {
      client.setQueryData<NotificationPreferences>(['notification-preferences', 'me'], (old) =>
        old ? { ...old, schedule: data } : old,
      );
      toast({ title: t('saved') });
    },
    onError: showError,
  });
  const dirty = JSON.stringify(draft) !== JSON.stringify(schedule);
  const invalid = quiet && draft.quietStart === draft.quietEnd;
  return (
    <Card
      className="mt-4 max-w-180"
      title={t('title')}
      footer={
        <Button
          variant="primary"
          disabled={!dirty || invalid}
          loading={save.isPending}
          onClick={() => save.mutate()}
        >
          {t('save')}
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('digestHour')} hint={t('digestHourHint')}>
          <Select
            value={draft.digestHour}
            onChange={(e) => setDraft({ ...draft, digestHour: Number(e.target.value) })}
          >
            {HOURS.map((h) => (
              <option key={h} value={h}>{`${String(h).padStart(2, '0')}:00`}</option>
            ))}
          </Select>
        </Field>
        <Field label={t('digestWeekday')}>
          <Select
            value={draft.digestWeekday}
            onChange={(e) => setDraft({ ...draft, digestWeekday: Number(e.target.value) })}
          >
            {WEEKDAYS.map((d) => (
              <option key={d} value={d}>
                {t(`weekdays.${d}`)}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <label className="mt-4 flex items-center gap-2 text-sm">
        <Checkbox
          checked={quiet}
          onCheckedChange={(on) =>
            setDraft({
              ...draft,
              quietStart: on === true ? '22:00' : null,
              quietEnd: on === true ? '07:00' : null,
            })
          }
        />
        {t('quiet')}
      </label>
      <p className="text-ink-3 mt-1 text-xs">{t('quietHint')}</p>
      {quiet ? (
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <Field label={t('quietStart')}>
            <Input
              type="time"
              value={draft.quietStart ?? ''}
              onChange={(e) => setDraft({ ...draft, quietStart: e.target.value || '00:00' })}
            />
          </Field>
          <Field label={t('quietEnd')} {...(invalid ? { error: t('quietSame') } : {})}>
            <Input
              type="time"
              value={draft.quietEnd ?? ''}
              onChange={(e) => setDraft({ ...draft, quietEnd: e.target.value || '00:00' })}
            />
          </Field>
        </div>
      ) : null}
    </Card>
  );
}
