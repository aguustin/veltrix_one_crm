'use client';

import { CommandPalette, type CommandGroup } from '@crm/ui';
import {
  Building2,
  FileText,
  LogOut,
  Monitor,
  Moon,
  Plus,
  Settings,
  Sun,
  Handshake,
  Target,
  UserRound,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { usePreferences, useSession } from '@/components/session';
import { logout } from '@/lib/client-api';
import { useSearch } from '@/lib/customers';
import { CREATE_ACTIONS, visibleSettings, type AppModule } from '@/lib/navigation';
import { useDebounced } from '@/lib/use-debounced';
import { useCreate } from './use-create';

/** Búsqueda global, navegación y acciones del sistema. */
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
  const create = useCreate();
  const { can } = useSession();
  const { save } = usePreferences();
  const [query, setQuery] = useState('');
  const search = useDebounced(query.trim(), 200);
  const records = useSearch(
    can('customers.view', 'leads.view', 'opportunities.view', 'proposals.view') ? search : '',
  );
  const found = query.trim() ? (records.data ?? []) : [];
  const go = (href: string) => () => router.push(href);

  const groups: CommandGroup[] = [
    {
      label: t('nav.customers'),
      remote: true,
      items: found.flatMap((r) =>
        r.entityType === 'customer'
          ? [
              {
                id: r.id,
                label: r.title,
                ...(r.subtitle ? { hint: r.subtitle } : {}),
                icon: r.kind === 'company' ? Building2 : UserRound,
                run: go(`/customers/${r.id}`),
              },
            ]
          : [],
      ),
    },
    {
      label: t('nav.leads'),
      remote: true,
      items: found.flatMap((r) =>
        r.entityType === 'lead'
          ? [
              {
                id: r.id,
                label: r.title,
                ...(r.subtitle ? { hint: r.subtitle } : {}),
                icon: Target,
                run: go(`/leads/${r.id}`),
              },
            ]
          : [],
      ),
    },
    {
      label: t('nav.opportunities'),
      remote: true,
      items: found.flatMap((r) =>
        r.entityType === 'opportunity'
          ? [
              {
                id: r.id,
                label: r.title,
                ...(r.subtitle ? { hint: r.subtitle } : {}),
                icon: Handshake,
                run: go(`/opportunities/${r.id}`),
              },
            ]
          : [],
      ),
    },
    {
      label: t('nav.proposals'),
      remote: true,
      items: found.flatMap((r) =>
        r.entityType === 'proposal'
          ? [
              {
                id: r.id,
                label: r.title,
                ...(r.subtitle ? { hint: r.subtitle } : {}),
                icon: FileText,
                run: go(`/proposals/${r.id}`),
              },
            ]
          : [],
      ),
    },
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
          run: () => create(a),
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
      onOpenChange={(next) => {
        if (!next) setQuery('');
        onOpenChange(next);
      }}
      label={t('header.searchLabel')}
      placeholder={t('header.search')}
      groups={groups}
      query={query}
      onQueryChange={setQuery}
      loading={records.isFetching}
    />
  );
}
