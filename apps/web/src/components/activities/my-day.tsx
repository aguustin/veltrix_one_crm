'use client';

import type { MyDay } from '@crm/contracts';
import { Button, cn, EmptyState, Skeleton } from '@crm/ui';
import { CircleCheck, Plus } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { useMyDay } from '@/lib/activities';
import { useFormat } from '@/lib/use-format';
import { ActivityItem } from './item';
import { useActivityUi } from './ui-context';
import { track } from '@/lib/usage';

const SECTIONS = ['overdue', 'today', 'upcoming', 'undated'] as const;

/** Lo pendiente de quien usa el CRM, en el orden en que conviene atenderlo. */
export function MyDayView() {
  const t = useTranslations('activities');
  const format = useFormat();
  const ui = useActivityUi();
  const { can } = useSession();
  const day = useMyDay();
  useEffect(() => track('my_day_opened'), []);
  if (day.error && !day.data) return <LoadError error={day.error} retry={day.refetch} />;
  if (!day.data)
    return (
      <div aria-busy className="flex flex-col gap-3">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-12 w-full" />
        ))}
      </div>
    );
  const { counts } = day.data;
  const isEmpty = SECTIONS.every((s) => counts[s] === 0);
  return (
    <div className="flex max-w-220 flex-col gap-6">
      <p className="text-ink-2 text-sm">
        <span className="first-letter:uppercase">{format.longDate(format.now.toISOString())}</span>
        {' · '}
        {t('completedToday', { count: counts.completedToday })}
      </p>
      {isEmpty ? (
        <EmptyState
          icon={CircleCheck}
          title={t('dayEmpty')}
          description={t('dayEmptyBody')}
          actions={
            can('activities.create') ? (
              <Button variant="primary" icon={Plus} onClick={() => ui.create()}>
                {t('new')}
              </Button>
            ) : null
          }
        />
      ) : (
        SECTIONS.map((s) => <Section key={s} section={s} day={day.data} />)
      )}
    </div>
  );
}

function Section({ section, day }: { section: (typeof SECTIONS)[number]; day: MyDay }) {
  const t = useTranslations('activities');
  const items = day[section];
  const count = day.counts[section];
  // "Hoy" se muestra aunque esté vacío: es la respuesta a qué falta hacer.
  if (count === 0 && section !== 'today') return null;
  return (
    <section aria-labelledby={`day-${section}`}>
      <h2 id={`day-${section}`} className="mb-2 flex items-center gap-2 text-sm font-semibold">
        <span className={cn(section === 'overdue' && 'text-danger')}>
          {t(`sections.${section}`)}
        </span>
        <span className="text-ink-3 font-normal tabular-nums">{count}</span>
      </h2>
      {items.length === 0 ? (
        <p className="text-ink-3 border-line-strong rounded-md border px-3 py-4 text-sm">
          {t('nothingToday')}
        </p>
      ) : (
        <ul className="border-line-strong divide-line divide-y rounded-md border">
          {items.map((a) => (
            <ActivityItem key={a.id} activity={a} timeOnly={section === 'today'} />
          ))}
        </ul>
      )}
      {count > items.length ? (
        <Link
          href="/activities?mode=list&tab=mine"
          className="text-accent-ink mt-2 inline-block text-sm hover:underline"
        >
          {t('seeAll', { count })}
        </Link>
      ) : null}
    </section>
  );
}

/** Resumen de la agenda en Inicio. */
export function HomeAgenda() {
  const t = useTranslations('activities');
  const day = useMyDay();
  if (!day.data) return <Skeleton className="h-24 w-full" />;
  const { overdue, today, counts } = day.data;
  const next = [...overdue, ...today].slice(0, 5);
  return (
    <div className="flex flex-col gap-3">
      <dl className="flex flex-wrap gap-x-8 gap-y-2">
        {(['overdue', 'today', 'completedToday'] as const).map((k) => (
          <div key={k}>
            <dt className="text-ink-3 text-xs">{t(`counters.${k}`)}</dt>
            <dd
              className={cn(
                'text-lg font-semibold tabular-nums',
                k === 'overdue' && counts.overdue > 0 && 'text-danger',
              )}
            >
              {counts[k]}
            </dd>
          </div>
        ))}
      </dl>
      {next.length > 0 ? (
        <ul className="border-line-strong divide-line divide-y rounded-md border">
          {next.map((a) => (
            <ActivityItem key={a.id} activity={a} timeOnly={!a.overdue} />
          ))}
        </ul>
      ) : (
        <p className="text-ink-2 text-sm">{t('nothingToday')}</p>
      )}
    </div>
  );
}
