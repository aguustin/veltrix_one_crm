'use client';

import { Avatar, Menu, MenuItem, MenuRadioGroup, MenuSeparator } from '@crm/ui';
import { LogOut, Monitor, Moon, Settings2, Sun } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { usePreferences, useSession } from '@/components/session';
import { logout } from '@/lib/client-api';
import { useLabel } from '@/lib/use-label';

export function UserMenu() {
  const t = useTranslations();
  const label = useLabel();
  const router = useRouter();
  const { me, access } = useSession();
  const { preferences, save } = usePreferences();
  const { member, organization } = me;
  return (
    <Menu
      className="w-64"
      trigger={
        <button type="button" aria-label={t('user.menu')} className="rounded-full">
          <Avatar name={member.displayName} src={member.avatarUrl} size={28} />
        </button>
      }
    >
      <div className="px-2 py-1.5">
        <p className="truncate text-sm font-medium">{member.displayName}</p>
        <p className="text-ink-3 truncate text-xs">{member.email}</p>
        <p className="text-ink-3 truncate text-xs">
          {[organization.name, access.role && label(access.role.name)].filter(Boolean).join(' · ')}
        </p>
      </div>
      <MenuSeparator />
      <MenuRadioGroup
        label={t('preferences.theme')}
        value={preferences.theme}
        onChange={(theme) => void save({ theme }, { quiet: true })}
        options={[
          { value: 'light', label: t('preferences.themeLight'), icon: Sun },
          { value: 'dark', label: t('preferences.themeDark'), icon: Moon },
          { value: 'system', label: t('preferences.themeSystem'), icon: Monitor },
        ]}
      />
      <MenuSeparator />
      <MenuItem icon={Settings2} onSelect={() => router.push('/settings/me')}>
        {t('preferences.title')}
      </MenuItem>
      <MenuItem icon={LogOut} onSelect={logout}>
        {t('user.logout')}
      </MenuItem>
    </Menu>
  );
}
