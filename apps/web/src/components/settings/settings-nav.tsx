'use client';

import { cn, Select } from '@crm/ui';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useSession } from '@/components/session';
import { activeSetting, visibleSettings } from '@/lib/navigation';

/** Columna propia de Configuración; por debajo de 1024 px, una lista desplegable. */
export function SettingsNav() {
  const t = useTranslations('settings');
  const pathname = usePathname();
  const router = useRouter();
  const { can } = useSession();
  const groups = visibleSettings(can);
  const active = activeSetting(pathname);
  return (
    <>
      <Select
        aria-label={t('section')}
        className="mb-4 lg:hidden"
        value={active?.href ?? ''}
        onChange={(e) => router.push(e.target.value)}
      >
        {groups.map((g) => (
          <optgroup key={g.id} label={t(`groups.${g.id}`)}>
            {g.entries.map((e) => (
              <option key={e.id} value={e.href}>
                {t(e.id)}
              </option>
            ))}
          </optgroup>
        ))}
      </Select>
      <nav aria-label={t('title')} className="w-50 shrink-0 max-lg:hidden">
        <p className="text-md px-2 font-semibold">{t('title')}</p>
        {groups.map((g) => (
          <section key={g.id} aria-labelledby={`settings-${g.id}`}>
            <h2 id={`settings-${g.id}`} className="text-ink-3 px-2 pt-4 pb-1 text-xs font-medium">
              {t(`groups.${g.id}`)}
            </h2>
            <ul className="flex flex-col gap-0.5">
              {g.entries.map((e) => {
                const isActive = active?.id === e.id;
                return (
                  <li key={e.id}>
                    <Link
                      href={e.href}
                      aria-current={isActive ? 'page' : undefined}
                      className={cn(
                        'flex h-8 items-center rounded-sm px-2 text-sm',
                        isActive
                          ? 'bg-accent-subtle text-accent-ink font-medium'
                          : 'text-ink-2 hover:bg-muted hover:text-ink',
                      )}
                    >
                      {t(e.id)}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </nav>
    </>
  );
}
