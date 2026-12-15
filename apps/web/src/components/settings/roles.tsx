'use client';

import type { RoleDto } from '@crm/contracts';
import {
  Badge,
  buttonClass,
  DataTable,
  EmptyState,
  IconButton,
  Menu,
  MenuItem,
  PageHeader,
  type ColumnDef,
} from '@crm/ui';
import { Copy, Ellipsis, Lock, Plus, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { useRoles } from '@/lib/queries';
import { useLabel } from '@/lib/use-label';

export function RolesPage() {
  const t = useTranslations();
  const label = useLabel();
  const router = useRouter();
  const { can } = useSession();
  const canManage = can('roles.manage');
  const roles = useRoles();

  const columns = useMemo<ColumnDef<RoleDto>[]>(
    () => [
      {
        id: 'name',
        accessorFn: (r) => label(r.name),
        header: t('common.name'),
        meta: { label: t('common.name') },
        cell: ({ row: { original: r } }) => (
          <Link
            href={`/settings/roles/${r.id}`}
            className="hover:text-accent-ink inline-flex items-center gap-1.5 hover:underline"
          >
            {label(r.name)}
            {r.isLocked ? <Lock size={14} strokeWidth={1.5} aria-hidden /> : null}
          </Link>
        ),
      },
      {
        accessorKey: 'description',
        header: t('common.description'),
        enableSorting: false,
        meta: { label: t('common.description') },
        cell: ({ getValue }) => <span className="text-ink-2">{getValue<string | null>()}</span>,
      },
      {
        accessorKey: 'isTemplateDerived',
        header: t('roles.type'),
        meta: { label: t('roles.type') },
        cell: ({ row: { original: r } }) => (
          <Badge tone={r.isTemplateDerived ? 'neutral' : 'accent'}>
            {t(r.isTemplateDerived ? 'roles.typeTemplate' : 'roles.typeCustom')}
          </Badge>
        ),
      },
      {
        accessorKey: 'memberCount',
        header: t('roles.users'),
        meta: { label: t('roles.users'), align: 'right' },
      },
      ...(canManage
        ? [
            {
              id: 'actions',
              header: t('common.actions'),
              enableSorting: false,
              meta: { actions: true },
              cell: ({ row: { original: r } }) => (
                <Menu
                  trigger={
                    <IconButton
                      icon={Ellipsis}
                      size="sm"
                      label={t('common.moreActions', { name: label(r.name) })}
                      tooltip={false}
                    />
                  }
                >
                  <MenuItem
                    icon={Copy}
                    onSelect={() => router.push(`/settings/roles/new?from=${r.id}`)}
                  >
                    {t('roles.duplicate')}
                  </MenuItem>
                </Menu>
              ),
            } satisfies ColumnDef<RoleDto>,
          ]
        : []),
    ],
    [t, label, router, canManage],
  );

  return (
    <>
      <PageHeader
        title={t('settings.roles')}
        description={t('roles.description')}
        actions={
          canManage ? (
            <Link href="/settings/roles/new" className={buttonClass('primary')}>
              <Plus size={16} strokeWidth={1.5} aria-hidden />
              {t('roles.create')}
            </Link>
          ) : null
        }
      />
      {roles.error ? (
        <LoadError error={roles.error} retry={roles.refetch} />
      ) : (
        <DataTable
          caption={t('settings.roles')}
          columns={columns}
          data={roles.data ?? []}
          getRowId={(r) => r.id}
          loading={roles.isPending}
          onRowClick={(r) => router.push(`/settings/roles/${r.id}`)}
          empty={<EmptyState icon={ShieldCheck} title={t('ui.noResults')} />}
        />
      )}
    </>
  );
}
