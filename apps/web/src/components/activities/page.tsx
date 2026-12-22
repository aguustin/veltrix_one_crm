'use client';

import { Button, PageHeader, Segmented, Skeleton } from '@crm/ui';
import { CalendarDays, List, Plus, Sun } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useSession } from '@/components/session';
import { ActivityList } from './list';
import { MyDayView } from './my-day';
import { useActivityUi } from './ui-context';
import { HelpButton } from '@/components/help/help';

// El calendario es la parte más pesada: se descarga sólo al abrirlo.
const CalendarView = dynamic(() => import('./calendar').then((m) => m.CalendarView), {
  ssr: false,
  loading: () => <Skeleton className="h-96 w-full" />,
});

const MODES = ['day', 'list', 'calendar'] as const;
type Mode = (typeof MODES)[number];
const ICON = { day: Sun, list: List, calendar: CalendarDays };

export function ActivitiesPage() {
  const t = useTranslations('activities');
  const ui = useActivityUi();
  const { can } = useSession();
  const requested = useSearchParams().get('mode');
  const mode: Mode = MODES.find((m) => m === requested) ?? 'day';
  return (
    <>
      <PageHeader
        help={<HelpButton />}
        title={t('title')}
        actions={
          can('activities.create') ? (
            // En pantallas chicas se crea desde el botón flotante.
            <span className="contents max-md:hidden">
              <Button variant="primary" icon={Plus} onClick={() => ui.create()}>
                {t('new')}
              </Button>
            </span>
          ) : null
        }
      />
      <div className="mb-4">
        <Segmented
          label={t('viewAs')}
          value={mode}
          onChange={(next) =>
            window.history.replaceState(
              null,
              '',
              next === 'day' ? '/activities' : `/activities?mode=${next}`,
            )
          }
          options={MODES.map((m) => ({ value: m, label: t(`modes.${m}`), icon: ICON[m] }))}
        />
      </div>
      {mode === 'day' ? <MyDayView /> : mode === 'list' ? <ActivityList /> : <CalendarView />}
    </>
  );
}
