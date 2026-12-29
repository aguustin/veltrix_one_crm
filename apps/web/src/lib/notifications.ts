'use client';

import type {
  NotificationDto,
  NotificationPage,
  NotificationQuery,
  StreamSignal,
} from '@crm/contracts';
import { toast } from '@crm/ui';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useFormat } from './use-format';
import { useCallback, useEffect, useRef } from 'react';
import { api } from './client-api';
import { useErrors } from './use-errors';

export type NotificationFilter = NotificationQuery['filter'];

export const useUnread = () =>
  useQuery({
    queryKey: ['notifications', 'unread'],
    queryFn: () => api<{ unread: number }>('notifications/unread'),
    select: (d) => d.unread,
  });

export const useNotifications = (filter: NotificationFilter) =>
  useInfiniteQuery({
    queryKey: ['notifications', 'list', filter],
    queryFn: ({ pageParam }) =>
      api<NotificationPage>(
        `notifications?filter=${filter}${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });

export function useMarkNotification() {
  const client = useQueryClient();
  const { showError } = useErrors();
  return useMutation({
    mutationFn: ({ id, read }: { id: string; read: boolean }) =>
      api(`notifications/${id}/read`, { method: 'PUT', body: { read } }),
    onError: showError,
    onSettled: () => client.invalidateQueries({ queryKey: ['notifications'] }),
  });
}

/** E13: posponer hasta una fecha; null lo devuelve a la bandeja. */
export function useSnoozeNotification() {
  const client = useQueryClient();
  const { showError } = useErrors();
  return useMutation({
    mutationFn: ({ id, until }: { id: string; until: string | null }) =>
      api(`notifications/${id}/snooze`, { method: 'PUT', body: { until } }),
    onError: showError,
    onSettled: () => client.invalidateQueries({ queryKey: ['notifications'] }),
  });
}

/** Adónde lleva un aviso. Los que reúnen varios hechos, al listado. */
export function notificationHref(n: NotificationDto): string | null {
  // Los correos se agrupan por hilo: siempre llevan al hilo.
  if (n.subject?.kind === 'email') return `/communication?thread=${n.subject.id}`;
  if (n.subject?.kind === 'security') {
    if (n.type === 'webhook_disabled') return '/settings/integrations';
    if (n.type === 'whatsapp_received') {
      const id = n.params.conversationId;
      return typeof id === 'string' && n.count <= 1
        ? `/communication?tab=whatsapp&wa=${id}`
        : '/communication?tab=whatsapp';
    }
    return n.type === 'mailbox_disconnected' ? '/settings/me' : '/settings/audit';
  }
  if (n.subject?.kind === 'automation') {
    return n.count > 1 ? '/automations' : `/automations/rules/${n.subject.id}`;
  }
  if (n.count > 1)
    return n.type === 'record_assigned'
      ? '/customers'
      : n.type === 'opportunity_stalled'
        ? '/opportunities?tab=stalled'
        : n.type === 'renewal_due'
          ? '/renewals'
          : '/activities?mode=list&tab=mine';
  if (!n.subject) return null;
  switch (n.subject.kind) {
    case 'customer':
      return `/customers/${n.subject.customer.id}`;
    case 'lead':
      return `/leads/${n.subject.lead.id}`;
    case 'opportunity':
      return `/opportunities/${n.subject.opportunity.id}`;
    case 'proposal':
      return `/proposals/${n.subject.proposal.id}`;
    case 'import':
      return `/settings/imports/${n.subject.id}`;
    case 'service':
      return `/renewals/services/${n.subject.id}`;
    default:
      return `/activities/${n.subject.id}`;
  }
}

export function useNotificationText() {
  const t = useTranslations('notifications');
  const format = useFormat();
  const day = useCallback(
    (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? format.day(v) : ''),
    [format],
  );
  return useCallback(
    (n: NotificationDto): string => {
      const { subject } = n;
      if (!subject && n.count === 1) return t('unavailable');
      const key = `items.${n.titleKey}`;
      if (!t.has(key)) return t('unavailable');
      return t(key, {
        actor: typeof n.params.actor === 'string' ? n.params.actor : t('system'),
        owner: typeof n.params.owner === 'string' ? n.params.owner : t('system'),
        name: !subject
          ? ''
          : subject.kind === 'customer'
            ? subject.customer.name
            : subject.kind === 'lead'
              ? subject.lead.name
              : subject.kind === 'opportunity'
                ? subject.opportunity.name
                : subject.kind === 'proposal'
                  ? `${subject.proposal.number} · ${subject.proposal.title}`
                  : subject.kind === 'import'
                    ? subject.filename
                    : subject.kind === 'service'
                      ? `${subject.name} · ${subject.customer.name}`
                      : subject.kind === 'email'
                        ? subject.subject
                        : subject.kind === 'automation'
                          ? subject.name
                          : subject.kind === 'security'
                            ? (subject.member?.name ?? t('system'))
                            : subject.title,
        count: n.count,
        // Automatizaciones (E11): el texto del aviso y por qué se detuvo una regla.
        message: typeof n.params.message === 'string' ? n.params.message : '',
        reason: typeof n.params.reason === 'string' ? n.params.reason : 'other',
        // Correos (E10): quién respondió.
        from: typeof n.params.from === 'string' ? n.params.from : '',
        // Renovaciones (E9): vencimiento o fin del nuevo período.
        date: day(n.params.dueDate ?? n.params.endDate),
        // Alertas de seguridad (E13): ventana del umbral.
        minutes: typeof n.params.minutes === 'number' ? n.params.minutes : 0,
        times: typeof n.params.times === 'number' ? n.params.times : 0,
        // Webhooks (E14): fallas seguidas que lo desactivaron.
        failures: typeof n.params.failures === 'number' ? n.params.failures : 0,
        source: typeof n.params.source === 'string' ? n.params.source : 'other',
      });
    },
    [t, day],
  );
}

const RETRY_MS = 60_000;
const REMINDER_FRESH_MS = 2 * 60_000;

/**
 * Señales del servidor: indican qué volver a pedir. Se cierra con la pestaña oculta, porque el
 * navegador limita las conexiones abiertas, y al volver se actualiza todo.
 */
export function useRealtime() {
  const client = useQueryClient();
  const router = useRouter();
  const t = useTranslations('notifications');
  const text = useNotificationText();
  const shown = useRef(new Set<string>());

  /** Un recordatorio se ve en el momento, aunque no se abra la bandeja. */
  const announce = useCallback(async () => {
    const { items } = await api<NotificationPage>('notifications?filter=unread&limit=5');
    for (const n of items) {
      const isFresh = Date.now() - Date.parse(n.createdAt) < REMINDER_FRESH_MS;
      if (n.type !== 'activity_reminder' || !isFresh || shown.current.has(n.id)) continue;
      shown.current.add(n.id);
      const href = notificationHref(n);
      toast({
        title: text(n),
        ...(href ? { action: { label: t('open'), onClick: () => router.push(href) } } : {}),
      });
    }
  }, [router, t, text]);
  const latest = useRef(announce);
  latest.current = announce;

  useEffect(() => {
    let source: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const refresh = (signal: StreamSignal) => void client.invalidateQueries({ queryKey: [signal] });
    const close = () => {
      clearTimeout(retry);
      source?.close();
      source = null;
    };
    const open = () => {
      close();
      let connected = false;
      source = new EventSource('/api/stream');
      source.onopen = () => {
        // Al reconectar puede haberse perdido alguna señal.
        if (connected) {
          refresh('notifications');
          refresh('activities');
        }
        connected = true;
      };
      source.addEventListener('notifications', () => {
        refresh('notifications');
        latest.current().catch(() => undefined);
      });
      source.addEventListener('activities', () => refresh('activities'));
      source.onerror = () => {
        // Ante un rechazo el navegador no reintenta solo.
        if (source?.readyState === EventSource.CLOSED) retry = setTimeout(open, RETRY_MS);
      };
    };
    const onVisibility = () => {
      if (document.hidden) return close();
      open();
      refresh('notifications');
      refresh('activities');
    };
    if (!document.hidden) open();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      close();
    };
  }, [client]);
}
