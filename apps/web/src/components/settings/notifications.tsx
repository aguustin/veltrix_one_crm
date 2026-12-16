'use client';

import {
  NotificationChannel,
  NotificationType,
  type NotificationPreferences,
  type UpdateNotificationPreferences,
} from '@crm/contracts';
import { Button, Card, PageHeader, Skeleton, Switch, toast } from '@crm/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RotateCcw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { LoadError } from '@/components/load-error';
import { api } from '@/lib/client-api';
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
                      <Switch
                        checked={find(type, channel)?.frequency === 'immediate'}
                        disabled={save.isPending}
                        aria-label={`${t(`notifications.types.${type}`)} · ${t(`notifications.channels.${channel}`)}`}
                        onCheckedChange={(on) =>
                          save.mutate([{ type, channel, frequency: on ? 'immediate' : 'off' }])
                        }
                        className="inline-block align-middle"
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}
