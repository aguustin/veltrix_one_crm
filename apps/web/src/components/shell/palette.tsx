'use client';

import { CommandPalette, type CommandGroup } from '@crm/ui';
import { LogOut, Monitor, Moon, Plus, Settings, Sun } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { usePreferences, useSession } from '@/components/session';
import { logout } from '@/lib/client-api';
import { CREATE_ACTIONS, visibleSettings, type AppModule } from '@/lib/navigation';

/** Navegación y acciones del sistema. La búsqueda de registros se suma con cada entidad. */
export function Palette({
  open,
  onOpenChange,
  modules,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  modules: AppModule[];
}) {
  const t = useTranslations();
  const router = useRouter();
  const { can } = useSession();
  const { save } = usePreferences();
  const go = (href: string) => () => router.push(href);

  const groups: CommandGroup[] = [
    {
      label: t('header.goTo'),
      items: [
        ...modules.map((m) => ({
          id: m.id,
          label: t(`nav.${m.id}`),
          icon: m.icon,
          ...(m.key ? { shortcut: `G ${m.key.toUpperCase()}` } : {}),
          run: go(m.href),
        })),
        ...visibleSettings(can)
          .flatMap((g) => g.entries)
          .map((e) => ({
            id: `settings-${e.id}`,
            label: `${t('settings.title')} › ${t(`settings.${e.id}`)}`,
            icon: Settings,
            run: go(e.href),
          })),
      ],
    },
    {
      label: t('header.commands'),
      items: [
        ...CREATE_ACTIONS.filter((a) => can(a.permission)).map((a) => ({
          id: `create-${a.id}`,
          label: t(`header.${a.label}`),
          icon: Plus,
          run: go(a.href),
        })),
        {
          id: 'theme-light',
          label: t('header.useLight'),
          icon: Sun,
          run: () => void save({ theme: 'light' }, { quiet: true }),
        },
        {
          id: 'theme-dark',
          label: t('header.useDark'),
          icon: Moon,
          run: () => void save({ theme: 'dark' }, { quiet: true }),
        },
        {
          id: 'theme-system',
          label: t('header.useSystem'),
          icon: Monitor,
          run: () => void save({ theme: 'system' }, { quiet: true }),
        },
        { id: 'logout', label: t('user.logout'), icon: LogOut, run: logout },
      ],
    },
  ];

  return (
    <CommandPalette
      open={open}
      onOpenChange={onOpenChange}
      label={t('header.searchLabel')}
      placeholder={t('header.search')}
      groups={groups}
    />
  );
}
