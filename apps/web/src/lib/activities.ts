'use client';

import type {
  ActivityCounts,
  ActivityDto,
  ActivityPage,
  ActivityQuery,
  ActivityRow,
  ActivityTemplateDto,
  ActivityType,
  CalendarDto,
  CalendarQuery,
  MemberRef,
  MyDay,
  SeriesScope,
  SetActivityStatus,
  UpdateActivity,
} from '@crm/contracts';
import { localDate, localTime, zonedTime } from '@crm/shared/time';
import { toast } from '@crm/ui';
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { useSession } from '@/components/session';
import { api } from './client-api';
import { knownNames } from './customers';
import { useErrors } from './use-errors';

type Items<T> = { items: T[] };

const remember = (rows: ActivityRow[]) => {
  for (const a of rows) {
    knownNames.set(a.owner.id, a.owner.name);
    for (const c of a.customers) knownNames.set(c.id, c.name);
  }
};

// ── Lectura ────────────────────────────────────────────────────
export const useMyDay = () =>
  useQuery({
    queryKey: ['activities', 'my-day'],
    queryFn: () => api<MyDay>('activities/my-day'),
    // Con el paso del tiempo, lo de hoy vence.
    refetchInterval: 5 * 60_000,
  });

export const useActivityCounts = () => {
  const { can } = useSession();
  return useQuery({
    queryKey: ['activities', 'counts'],
    enabled: can('activities.view'),
    queryFn: () => api<ActivityCounts>('activities/counts'),
    refetchInterval: 5 * 60_000,
  });
};

export type ActivityListQuery = Omit<ActivityQuery, 'cursor' | 'limit'>;

export const useActivities = (query: ActivityListQuery, limit = 50, enabled = true) =>
  useInfiniteQuery({
    queryKey: ['activities', 'list', query, limit],
    enabled,
    queryFn: async ({ pageParam }) => {
      const page = await api<ActivityPage>('activities/query', {
        method: 'POST',
        body: { ...query, limit, ...(pageParam ? { cursor: pageParam } : {}) },
      });
      remember(page.items);
      return page;
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (previous) => previous,
  });

export const useActivity = (id: string) =>
  useQuery({
    queryKey: ['activities', 'one', id],
    queryFn: async () => {
      const activity = await api<ActivityDto>(`activities/${id}`);
      remember([activity]);
      for (const { member, person } of activity.participants) {
        const ref = member ?? person;
        if (ref) knownNames.set(ref.id, ref.name);
      }
      return activity;
    },
  });

export const useCalendar = (query: CalendarQuery | null) =>
  useQuery({
    queryKey: ['activities', 'calendar', query],
    enabled: query !== null,
    queryFn: () => api<CalendarDto>('activities/calendar', { method: 'POST', body: query }),
    placeholderData: (previous) => previous,
  });

/** Personas cuyo calendario se puede superponer al propio. */
export const useCalendarMembers = () =>
  useQuery({
    queryKey: ['activities', 'calendar-members'],
    queryFn: () => api<Items<MemberRef>>('activities/calendar/members'),
    select: (d) => d.items,
    staleTime: 5 * 60_000,
  });

/**
 * Plantillas de actividad. E13: `localized` muestra el nombre y el asunto en el idioma de quien usa
 * el CRM cuando la plantilla tiene traducción; la configuración edita los originales.
 */
export const useActivityTemplates = (localized = false) => {
  const locale = useLocale();
  return useQuery({
    queryKey: ['activity-templates'],
    queryFn: () => api<Items<ActivityTemplateDto>>('activity-templates'),
    select: (d) =>
      localized
        ? d.items.map((x) => {
            const tr = x.translations[locale];
            return tr ? { ...x, name: tr.name, subject: tr.subject } : x;
          })
        : d.items,
  });
};

// ── Cambios ────────────────────────────────────────────────────
/** Una actividad cambia la agenda, la ficha de sus registros, los listados de clientes y las sugerencias. */
export function refreshActivities(client: QueryClient): Promise<unknown> {
  return Promise.all(
    [['activities'], ['customer'], ['customers'], ['suggestions']].map((queryKey) =>
      client.invalidateQueries({ queryKey }),
    ),
  );
}

export function useActivityActions() {
  const t = useTranslations();
  const client = useQueryClient();
  const { showError } = useErrors();
  const refresh = () => refreshActivities(client);

  const { mutate: restore } = useMutation({
    mutationFn: (id: string) => api(`activities/${id}/restore`, { method: 'POST' }),
    onError: showError,
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: ({ id, scope = 'this' }: { id: string; scope?: SeriesScope }) =>
      api(`activities/${id}?scope=${scope}`, { method: 'DELETE' }),
    onSuccess: (_, { id, scope }) =>
      toast({
        title: t(scope && scope !== 'this' ? 'activities.seriesDeleted' : 'activities.deleted'),
        action: { label: t('common.undo'), onClick: () => restore(id) },
      }),
    onError: showError,
    onSettled: refresh,
  });
  const { mutate: revertStatus } = useMutation({
    mutationFn: (before: ActivityRow) =>
      api<ActivityDto>(`activities/${before.id}/status`, {
        method: 'POST',
        body: {
          status: before.status,
          ...(before.status === 'completed'
            ? { completedAt: before.completedAt, outcomeId: before.outcomeId }
            : {}),
        },
      }),
    onError: showError,
    onSettled: refresh,
  });
  const setStatus = useMutation({
    mutationFn: ({ activity, ...body }: { activity: ActivityRow } & SetActivityStatus) =>
      api<ActivityDto>(`activities/${activity.id}/status`, { method: 'POST', body }),
    onSuccess: (_, { activity, status }) =>
      toast({
        title: t(`activities.statusChanged.${status}`),
        action: {
          label: t('common.undo'),
          onClick: () => revertStatus(activity),
        },
      }),
    onError: showError,
    onSettled: refresh,
  });
  const reschedule = useMutation({
    mutationFn: ({
      activity,
      ...body
    }: { activity: ActivityRow } & Omit<UpdateActivity, 'version'>) =>
      api<ActivityDto>(`activities/${activity.id}`, {
        method: 'PATCH',
        body: { ...body, version: activity.version },
      }),
    onSuccess: () => toast({ title: t('activities.rescheduled') }),
    onError: showError,
    onSettled: refresh,
  });
  return { refresh, remove, setStatus, reschedule };
}

// ── Fechas ─────────────────────────────────────────────────────
/** Momento que ve y edita el usuario: cuándo ocurrió, o para cuándo está programada. */
export const shownAt = (a: ActivityRow): string | null =>
  a.status === 'completed' ? a.completedAt : (a.startAt ?? a.dueAt);

/** Las de día completo conservan el día de su zona; las demás, se muestran en la del usuario. */
export const zoneOf = (a: ActivityRow, userZone: string) => (a.allDay ? a.timezone : userZone);

export const toLocal = (iso: string, timeZone: string) => {
  const at = new Date(iso);
  return { date: localDate(at, timeZone), time: localTime(at, timeZone) };
};
export const toInstant = (date: string, time: string, timeZone: string): string =>
  zonedTime(date, time || '00:00', timeZone).toISOString();

/** Al completar una llamada o reunión se pide el resultado. */
export const asksOutcome = (type: ActivityType) => type === 'call' || type === 'meeting';

export const useTimezone = () => useSession().me.effective.timezone;
