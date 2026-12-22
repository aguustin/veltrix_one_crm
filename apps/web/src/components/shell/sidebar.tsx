'use client';

import { cn, Tip } from '@crm/ui';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useActivityCounts } from '@/lib/activities';
import { usePinnedViews } from '@/lib/customers';
import type { AppModule } from '@/lib/navigation';
import { CountBadge } from './count-badge';

/** Dónde abre una vista fijada de cada listado. */
const VIEW_HREF: Record<string, (id: string) => string> = {
  customers: (id) => `/customers?view=${id}`,
  leads: (id) => `/leads?view=${id}`,
  opportunities: (id) => `/opportunities?view=${id}`,
  activities: (id) => `/activities?mode=list&view=${id}`,
};

const GROUPS: AppModule['group'][] = ['top', 'commercial', 'work', 'analysis', 'bottom'];

export const isActive = (pathname: string, href: string) =>
  pathname === href || pathname.startsWith(`${href}/`);

export function Sidebar({
  modules,
  collapsed,
  overlay,
  onNavigate,
}: {
  modules: AppModule[];
  collapsed: boolean;
  overlay: boolean;
  onNavigate: () => void;
}) {
  const t = useTranslations('nav');
  const pathname = usePathname();
  const overdue = useActivityCounts().data?.overdue ?? 0;
  const pinned = usePinnedViews().data ?? [];
  const currentView = useSearchParams().get('view');
  // Los rótulos se ocultan a la vista, no a los lectores de pantalla.
  const label = overlay ? '' : collapsed ? 'sr-only' : 'max-lg:sr-only';
  const rail = !overlay && collapsed;

  return (
    <div className={cn('relative shrink-0 max-md:hidden', collapsed ? 'w-14' : 'w-14 lg:w-58')}>
      {overlay ? (
        <button
          type="button"
          tabIndex={-1}
          aria-hidden
          onClick={onNavigate}
          className="fixed inset-0 top-13 z-20 lg:hidden"
        />
      ) : null}
      <nav
        id="main-nav"
        aria-label={t('main')}
        onKeyDown={(e) => e.key === 'Escape' && onNavigate()}
        className={cn(
          'border-line bg-sunken absolute inset-y-0 left-0 flex flex-col overflow-x-hidden overflow-y-auto border-r p-2',
          overlay ? 'shadow-menu z-30 w-58' : 'w-full',
        )}
      >
        {GROUPS.map((group) => {
          const items = modules.filter((m) => m.group === group);
          if (items.length === 0) return null;
          const titled = group !== 'top' && group !== 'bottom';
          return (
            <div key={group} className={cn(group === 'bottom' && 'mt-auto pt-2')}>
              {titled ? (
                <h2 className={cn('text-ink-3 px-2.5 pt-4 pb-1 text-xs font-medium', label)}>
                  {t(`groups.${group}`)}
                </h2>
              ) : null}
              <ul
                className={cn(
                  'flex flex-col gap-0.5',
                  titled && rail && 'border-line mt-2 border-t pt-2',
                )}
              >
                {items.map(({ id, href, icon: Icon }) => {
                  const active = isActive(pathname, href);
                  const link = (
                    <Link
                      href={href}
                      onClick={onNavigate}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        'relative flex h-8 items-center gap-2.5 rounded-sm px-2.5 text-sm font-medium transition-colors duration-120',
                        active
                          ? 'bg-accent-subtle text-accent-ink'
                          : 'text-ink-2 hover:bg-line hover:text-ink',
                      )}
                    >
                      <Icon size={20} strokeWidth={1.5} aria-hidden className="shrink-0" />
                      <span className={cn('truncate', label)}>{t(id)}</span>
                      {id === 'activities' && overdue > 0 ? (
                        <>
                          <span className="sr-only">{t('overdue', { count: overdue })}</span>
                          <CountBadge
                            count={overdue}
                            className={cn(
                              overlay
                                ? 'ml-auto'
                                : collapsed
                                  ? 'absolute top-0 right-0.5'
                                  : 'ml-auto max-lg:absolute max-lg:top-0 max-lg:right-0.5',
                            )}
                          />
                        </>
                      ) : null}
                    </Link>
                  );
                  const views = VIEW_HREF[id] ? pinned.filter((v) => v.entityType === id) : [];
                  return (
                    <li key={id}>
                      {rail ? (
                        <Tip label={t(id)} side="right">
                          {link}
                        </Tip>
                      ) : (
                        link
                      )}
                      {views.length > 0 && !rail ? (
                        <ul
                          aria-label={t('pinnedViews')}
                          className={cn(
                            'mt-0.5 flex flex-col gap-0.5',
                            !overlay && 'max-lg:hidden',
                          )}
                        >
                          {views.map((v) => {
                            const here = active && currentView === v.id;
                            return (
                              <li key={v.id}>
                                <Link
                                  href={VIEW_HREF[id]!(v.id)}
                                  onClick={onNavigate}
                                  aria-current={here ? 'page' : undefined}
                                  className={cn(
                                    'flex h-7 items-center rounded-sm pr-2.5 pl-10 text-sm transition-colors duration-120',
                                    here
                                      ? 'text-accent-ink font-medium'
                                      : 'text-ink-2 hover:bg-line hover:text-ink',
                                  )}
                                >
                                  <span className="truncate">{v.name}</span>
                                </Link>
                              </li>
                            );
                          })}
                        </ul>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>
    </div>
  );
}
