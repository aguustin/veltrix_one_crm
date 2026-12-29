'use client';

import { Banner, Button, Card, IconButton } from '@crm/ui';
import { Check, Circle, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { useSession } from '@/components/session';
import { useDemoData, useDismissChecklist, useOnboarding, useTourSeen } from '@/lib/onboarding';

/** Primer ingreso del administrador: lleva al asistente hasta que lo termina o lo salta. */
export function useFirstRun() {
  const router = useRouter();
  const state = useOnboarding();
  const pending = state.data?.canManage && !state.data.completedAt;
  useEffect(() => {
    if (pending) router.replace('/onboarding');
  }, [pending, router]);
}

/** Checklist de inicio en Inicio: tareas distintas para administrador y vendedor. */
export function StartChecklist() {
  const t = useTranslations('onboarding.checklist');
  const state = useOnboarding();
  const dismiss = useDismissChecklist();
  const list = state.data?.checklist;
  if (!list?.profile || list.dismissed || list.tasks.length === 0) return null;
  const done = list.tasks.filter((x) => x.done).length;
  if (done === list.tasks.length) return null;
  return (
    <Card
      title={t(`title.${list.profile}`)}
      description={t('progress', { done, total: list.tasks.length })}
      action={
        <IconButton
          icon={X}
          size="sm"
          label={t('dismiss')}
          onClick={() => dismiss.mutate()}
          disabled={dismiss.isPending}
        />
      }
    >
      <ul className="-mx-2 grid gap-x-4 sm:grid-cols-2 lg:grid-cols-3">
        {list.tasks.map((x) => (
          <li key={x.key}>
            <Link
              href={x.href}
              className="hover:bg-muted flex h-10 items-center gap-2 rounded-sm px-2 text-sm"
            >
              {x.done ? (
                <Check size={16} strokeWidth={1.5} aria-hidden className="text-ok" />
              ) : (
                <Circle size={16} strokeWidth={1.5} aria-hidden className="text-ink-3" />
              )}
              <span className={x.done ? 'text-ink-3 line-through' : undefined}>
                {t(`tasks.${x.key}`)}
              </span>
              <span className="sr-only">{x.done ? t('done') : t('pending')}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Banner del modo demostración en toda la aplicación, con la opción de quitar los datos. */
export function DemoBanner() {
  const t = useTranslations('onboarding.demo');
  const { me, can } = useSession();
  const { remove } = useDemoData();
  const [confirming, setConfirming] = useState(false);
  if (!me.organization.demoData) return null;
  const manage = can('settings.organization.manage');
  return (
    <div className="mb-4">
      <Banner
        tone="warn"
        action={
          manage ? (
            confirming ? (
              <span className="flex gap-2">
                <Button size="sm" onClick={() => setConfirming(false)}>
                  {t('cancel')}
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  loading={remove.isPending}
                  onClick={() =>
                    remove.mutate(undefined, { onSettled: () => setConfirming(false) })
                  }
                >
                  {t('confirm')}
                </Button>
              </span>
            ) : (
              <Button size="sm" onClick={() => setConfirming(true)}>
                {t('remove')}
              </Button>
            )
          ) : null
        }
      >
        {confirming ? t('confirmText') : t('active')}
      </Banner>
    </div>
  );
}

const TOURS = [
  'home',
  'customers',
  'leads',
  'opportunities',
  'activities',
  'proposals',
  'reports',
  // E13: módulos P2.
  'renewals',
  'communication',
  'automations',
  'catalog',
  'notifications',
];

/** Recorrido breve del módulo en el primer uso: dos o tres consejos, una vez por usuario. */
export function ModuleTour() {
  const t = useTranslations('onboarding.tours');
  const pathname = usePathname();
  const state = useOnboarding();
  const seen = useTourSeen();
  const [index, setIndex] = useState(0);
  const area = pathname.split('/').filter(Boolean)[0] ?? '';
  useEffect(() => setIndex(0), [area]);
  if (!TOURS.includes(area) || !state.data || state.data.toursSeen.includes(area)) return null;
  // El asistente del administrador va primero.
  if (state.data.canManage && !state.data.completedAt) return null;
  const tips = t.raw(area) as { title: string; body: string }[];
  const tip = tips[index];
  if (!tip) return null;
  const last = index === tips.length - 1;
  return (
    <aside
      aria-label={t('label')}
      className="border-accent bg-accent-subtle mb-4 flex flex-wrap items-start gap-3 rounded-md border px-4 py-3 text-sm"
    >
      <div className="min-w-0 flex-1">
        <p className="font-medium">{tip.title}</p>
        <p className="text-ink-2">{tip.body}</p>
        <p className="text-ink-3 mt-1 text-xs">
          {t('step', { current: index + 1, total: tips.length })}
        </p>
      </div>
      <div className="flex gap-2">
        <Button size="sm" variant="tertiary" onClick={() => seen(area)}>
          {t('skip')}
        </Button>
        <Button
          size="sm"
          variant="primary"
          onClick={() => (last ? seen(area) : setIndex(index + 1))}
        >
          {last ? t('done') : t('next')}
        </Button>
      </div>
    </aside>
  );
}
