'use client';

import { cn, Drawer } from '@crm/ui';
import { Menu as MenuIcon } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useActivityCounts } from '@/lib/activities';
import type { AppModule } from '@/lib/navigation';
import { CountBadge } from './count-badge';
import { isActive } from './sidebar';

const itemClass = (active: boolean) =>
  cn(
    'flex h-14 w-full flex-col items-center justify-center gap-0.5 text-xs font-medium',
    active ? 'text-accent-ink' : 'text-ink-2',
  );

/** Barra inferior en móvil: los módulos de uso diario y "Más" con el resto. */
export function BottomNav({ modules }: { modules: AppModule[] }) {
  const t = useTranslations('nav');
  const pathname = usePathname();
  const [more, setMore] = useState(false);
  const overdue = useActivityCounts().data?.overdue ?? 0;
  const main = modules.filter((m) => m.mobile);
  const rest = modules.filter((m) => !m.mobile);
  const name = (id: AppModule['id']) => (t.has(`short.${id}`) ? t(`short.${id}`) : t(id));

  return (
    <nav
      aria-label={t('main')}
      className="border-line-strong bg-surface border-t pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      <ul className="flex">
        {main.map(({ id, href, icon: Icon }) => (
          <li key={id} className="flex-1">
            <Link
              href={href}
              aria-current={isActive(pathname, href) ? 'page' : undefined}
              className={itemClass(isActive(pathname, href))}
            >
              <span className="relative">
                <Icon size={20} strokeWidth={1.5} aria-hidden />
                {id === 'activities' && overdue > 0 ? (
                  <>
                    <span className="sr-only">{t('overdue', { count: overdue })}</span>
                    <CountBadge count={overdue} className="absolute -top-1 left-3" />
                  </>
                ) : null}
              </span>
              {name(id)}
            </Link>
          </li>
        ))}
        <li className="flex-1">
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => setMore(true)}
            className={itemClass(rest.some((m) => isActive(pathname, m.href)))}
          >
            <MenuIcon size={20} strokeWidth={1.5} aria-hidden />
            {t('more')}
          </button>
        </li>
      </ul>
      <Drawer open={more} onOpenChange={setMore} title={t('more')} width={360}>
        <ul className="-mx-2">
          {rest.map(({ id, href, icon: Icon }) => (
            <li key={id}>
              <Link
                href={href}
                onClick={() => setMore(false)}
                className="hover:bg-muted flex h-11 items-center gap-3 rounded-sm px-2"
              >
                <Icon size={20} strokeWidth={1.5} aria-hidden className="text-ink-3" />
                {t(id)}
              </Link>
            </li>
          ))}
        </ul>
      </Drawer>
    </nav>
  );
}
