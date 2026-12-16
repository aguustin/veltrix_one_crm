'use client';

import type { ActivityRow, CalendarQuery, SeriesScope } from '@crm/contracts';
import { localDate } from '@crm/shared/time';
import { Avatar, Banner, Button, IconButton, MultiSelect, Segmented } from '@crm/ui';
import type { EventContentArg, EventInput } from '@fullcalendar/core';
import enLocale from '@fullcalendar/core/locales/en-gb';
import esLocale from '@fullcalendar/core/locales/es';
import dayGridPlugin from '@fullcalendar/daygrid';
import interactionPlugin from '@fullcalendar/interaction';
import FullCalendar from '@fullcalendar/react';
import timeGridPlugin from '@fullcalendar/timegrid';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import {
  shownAt,
  toInstant,
  toLocal,
  useActivityActions,
  useCalendar,
  useCalendarMembers,
} from '@/lib/activities';
import { useFormat } from '@/lib/use-format';
import { TYPE_COLOR, TYPE_ICON } from './bits';
import { ScopeDialog } from './scope-dialog';
import { useActivityUi } from './ui-context';

const VIEWS = { day: 'timeGridDay', week: 'timeGridWeek', month: 'dayGridMonth' } as const;
type View = keyof typeof VIEWS;
const MINUTE = 60_000;
/** Largo con que se dibuja lo que no tiene duración. */
const DEFAULT_MINUTES = 30;

/**
 * El calendario trabaja con la hora de reloj del usuario, escrita como si fuera UTC: así respeta la
 * zona elegida en el CRM aunque no sea la del navegador.
 */
const wall = (iso: string, zone: string) => {
  const { date, time } = toLocal(iso, zone);
  return `${date}T${time}:00Z`;
};
const fromWall = (at: Date, zone: string) => {
  const iso = at.toISOString();
  return toInstant(iso.slice(0, 10), iso.slice(11, 16), zone);
};

interface Move {
  activity: ActivityRow;
  at: string;
  allDay: boolean;
  durationMinutes?: number;
  revert: () => void;
}

export function CalendarView() {
  const t = useTranslations('activities');
  const ui = useActivityUi();
  const format = useFormat();
  const { me, can } = useSession();
  const zone = me.effective.timezone;
  const calendar = useRef<FullCalendar>(null);
  // Este componente sólo se dibuja en el navegador.
  const [view, setView] = useState<View>(() =>
    window.matchMedia('(max-width: 767px)').matches ? 'day' : 'week',
  );
  const [range, setRange] = useState<Pick<CalendarQuery, 'from' | 'to'> | null>(null);
  const [title, setTitle] = useState('');
  const members = useCalendarMembers();
  const [ownerIds, setOwnerIds] = useState<string[]>([me.member.id]);
  const isOverlay = ownerIds.some((id) => id !== me.member.id);
  const query = useCalendar(range && { ...range, ownerIds });
  const { reschedule } = useActivityActions();
  const [asking, setAsking] = useState<Move | null>(null);
  const items = query.data?.items;

  const events = useMemo<EventInput[]>(
    () =>
      (items ?? []).flatMap((a) => {
        const at = shownAt(a);
        if (!at) return [];
        const isAllDay = a.allDay && a.status === 'planned';
        const isTimed = a.type === 'call' || a.type === 'meeting';
        const end = new Date(
          Date.parse(at) + Math.max(a.durationMinutes ?? 0, DEFAULT_MINUTES) * MINUTE,
        ).toISOString();
        const canMove = a.can.edit && a.status === 'planned';
        return {
          id: a.id,
          title: a.subject,
          allDay: isAllDay,
          ...(isAllDay
            ? { start: localDate(new Date(at), a.timezone) }
            : {
                start: wall(at, zone),
                end: wall(a.type === 'meeting' && a.endAt ? a.endAt : end, zone),
              }),
          startEditable: canMove,
          durationEditable: canMove && isTimed && !isAllDay,
          extendedProps: { activity: a },
        };
      }),
    [items, zone],
  );

  const commit = (move: Move, scope: SeriesScope) =>
    reschedule.mutate(
      {
        activity: move.activity,
        scope,
        at: move.at,
        allDay: move.allDay,
        ...(move.durationMinutes ? { durationMinutes: move.durationMinutes } : {}),
      },
      { onError: move.revert, onSettled: () => setAsking(null) },
    );
  const moved = (event: EventInput & { start: Date | null }, revert: () => void) => {
    const activity = (event.extendedProps as { activity: ActivityRow }).activity;
    const { start } = event;
    if (!start) return revert();
    const isAllDay = event.allDay ?? false;
    const end = event.end instanceof Date ? event.end : null;
    const resized = end && !isAllDay ? Math.round((end.getTime() - start.getTime()) / MINUTE) : 0;
    const move: Move = {
      activity,
      // Una de día completo conserva su zona: importa el día, no el instante.
      at: isAllDay
        ? toInstant(start.toISOString().slice(0, 10), '00:00', activity.timezone)
        : fromWall(start, zone),
      allDay: isAllDay,
      ...(resized && activity.durationMinutes !== null && resized !== activity.durationMinutes
        ? { durationMinutes: resized }
        : {}),
      revert,
    };
    if (activity.recurring) setAsking(move);
    else commit(move, 'this');
  };

  const go = (action: 'prev' | 'next' | 'today') => calendar.current?.getApi()[action]();
  const change = (next: View) => {
    setView(next);
    calendar.current?.getApi().changeView(VIEWS[next]);
  };
  // Las flechas del encabezado cambian de mes, semana o día: el título lo acompaña.
  const describe = useCallback(
    (start: Date, end: Date, next: View) => {
      const last = new Date(end.getTime() - 1);
      const day = (d: Date) => format.day(d.toISOString().slice(0, 10));
      if (next === 'day') return day(start);
      if (next === 'week') return `${day(start)} – ${day(last)}`;
      const middle = new Date((start.getTime() + end.getTime()) / 2);
      return new Intl.DateTimeFormat(format.locale, {
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(middle);
    },
    [format],
  );

  // El menú lateral se contrae sin que cambie el tamaño de la ventana.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!box.current) return;
    const observer = new ResizeObserver(() => calendar.current?.getApi().updateSize());
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);

  const options = (members.data ?? []).map((m) => ({
    value: m.id,
    label: m.id === me.member.id ? t('myCalendar') : m.name,
    icon: <Avatar name={m.name} src={m.avatarUrl} size={20} />,
  }));

  return (
    <div ref={box}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button onClick={() => go('today')}>{t('sections.today')}</Button>
        <span className="flex">
          <IconButton icon={ChevronLeft} label={t('previousPeriod')} onClick={() => go('prev')} />
          <IconButton icon={ChevronRight} label={t('nextPeriod')} onClick={() => go('next')} />
        </span>
        <h2 aria-live="polite" className="text-md mr-auto font-semibold first-letter:uppercase">
          {title}
        </h2>
        {options.length > 1 ? (
          <MultiSelect
            facet={t('calendars')}
            options={options}
            value={ownerIds}
            onChange={(v) => setOwnerIds(v.length > 0 ? v : [me.member.id])}
          />
        ) : null}
        <Segmented
          label={t('period')}
          value={view}
          onChange={change}
          options={(Object.keys(VIEWS) as View[]).map((v) => ({
            value: v,
            label: t(`periods.${v}`),
          }))}
        />
      </div>
      {query.data?.capped ? (
        <div className="mb-3">
          <Banner tone="warn">{t('capped')}</Banner>
        </div>
      ) : null}
      {query.error && !query.data ? (
        <LoadError error={query.error} retry={query.refetch} />
      ) : (
        <div className="border-line-strong overflow-hidden rounded-md border">
          <FullCalendar
            ref={calendar}
            plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin]}
            initialView={VIEWS[view]}
            headerToolbar={false}
            timeZone="UTC"
            now={() => wall(new Date().toISOString(), zone)}
            nowIndicator
            locale={format.locale === 'es' ? esLocale : enLocale}
            firstDay={me.organization.weekStart % 7}
            height="calc(100dvh - 260px)"
            scrollTime="08:00:00"
            slotDuration="00:30:00"
            dayMaxEvents
            displayEventEnd={false}
            navLinks
            navLinkDayClick={(date) => {
              change('day');
              calendar.current?.getApi().gotoDate(date);
            }}
            events={events}
            eventContent={(arg) => <EventBody arg={arg} showOwner={isOverlay} />}
            eventClassNames={(arg) => {
              // Al elegir una franja se dibuja un evento que todavía no es una actividad.
              const a = arg.event.extendedProps.activity as ActivityRow | undefined;
              return a?.status === 'completed' ? ['opacity-60'] : [];
            }}
            eventDidMount={({ event, el }) => {
              const a = event.extendedProps.activity as ActivityRow | undefined;
              if (a) el.style.setProperty('--event', `var(--cat-${TYPE_COLOR[a.type]})`);
            }}
            eventClick={({ event, jsEvent }) => {
              jsEvent.preventDefault();
              ui.open(event.id);
            }}
            eventDrop={({ event, revert }) => moved(event as never, revert)}
            eventResize={({ event, revert }) => moved(event as never, revert)}
            selectable={can('activities.create')}
            selectMirror
            longPressDelay={400}
            select={({ start, end, allDay }) => {
              calendar.current?.getApi().unselect();
              const iso = start.toISOString();
              ui.create({
                type: 'meeting',
                date: iso.slice(0, 10),
                allDay,
                ...(allDay
                  ? {}
                  : {
                      time: iso.slice(11, 16),
                      duration: String(Math.round((end.getTime() - start.getTime()) / MINUTE)),
                    }),
              });
            }}
            datesSet={({ start, end }) => {
              const current = calendar.current?.getApi().view.type;
              const next = (Object.keys(VIEWS) as View[]).find((v) => VIEWS[v] === current) ?? view;
              setRange({ from: fromWall(start, zone), to: fromWall(end, zone) });
              setTitle(describe(start, end, next));
            }}
          />
        </div>
      )}
      <p className="text-ink-3 mt-2 text-xs">{t('zone', { zone: zone.replaceAll('_', ' ') })}</p>
      {asking ? (
        <ScopeDialog
          title={t('scope.moveTitle')}
          confirmLabel={t('move')}
          saving={reschedule.isPending}
          onClose={() => {
            asking.revert();
            setAsking(null);
          }}
          onConfirm={(scope) => commit(asking, scope)}
        />
      ) : null}
    </div>
  );
}

function EventBody({ arg, showOwner }: { arg: EventContentArg; showOwner: boolean }) {
  const t = useTranslations('activities');
  const a = arg.event.extendedProps.activity as ActivityRow | undefined;
  // Mientras se elige una franja todavía no hay actividad.
  if (!a) return <span className="px-1 text-xs">{arg.timeText}</span>;
  const Icon = TYPE_ICON[a.type];
  return (
    <span className="flex min-w-0 items-start gap-1 overflow-hidden px-1 py-0.5 text-xs leading-4">
      <Icon size={12} aria-label={t(`types.${a.type}`)} className="mt-0.5 shrink-0" />
      <span className="min-w-0 overflow-hidden text-ellipsis">
        {arg.timeText ? <span className="tabular-nums">{`${arg.timeText} `}</span> : null}
        <span className="font-medium">{a.subject}</span>
        {showOwner ? (
          <span className="event-detail block truncate opacity-80">{a.owner.name}</span>
        ) : null}
        {a.customers[0] ? (
          <span className="event-detail block truncate opacity-80">{a.customers[0].name}</span>
        ) : null}
      </span>
    </span>
  );
}
