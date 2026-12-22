'use client';

import type { AccessMemberDto } from '@crm/contracts';
import {
  Badge,
  Button,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  FilterBar,
  IconButton,
  Menu,
  MenuItem,
  PageHeader,
  Segmented,
  Select,
  toast,
  UserChip,
  type ColumnDef,
} from '@crm/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Ellipsis, KeyRound, UserRound, UserRoundCog } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { useMembers, useRoles, type MemberFilter } from '@/lib/queries';
import { useDebounced } from '@/lib/use-debounced';
import { useErrors } from '@/lib/use-errors';
import { useLabel } from '@/lib/use-label';

export function UsersPage() {
  const t = useTranslations();
  const format = useFormatter();
  const label = useLabel();
  const router = useRouter();
  const { can } = useSession();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<MemberFilter>('all');
  const [assigning, setAssigning] = useState<AccessMemberDto | null>(null);
  const q = useDebounced(search.trim());
  const members = useMembers({ q, filter });
  const canSeePermissions = can('roles.manage');

  const columns = useMemo<ColumnDef<AccessMemberDto>[]>(
    () => [
      {
        accessorKey: 'displayName',
        header: t('users.user'),
        meta: { label: t('users.user') },
        cell: ({ row: { original: m } }) => <UserChip name={m.displayName} detail={m.email} />,
      },
      {
        id: 'role',
        accessorFn: (m) => (m.role ? label(m.role.name) : ''),
        header: t('users.role'),
        meta: { label: t('users.role') },
        cell: ({ row: { original: m } }) =>
          m.role ? (
            label(m.role.name)
          ) : m.status === 'active' ? (
            <Badge tone="warn">{t('users.pending')}</Badge>
          ) : (
            t('common.none')
          ),
      },
      {
        id: 'teams',
        accessorFn: (m) => m.teams.map((x) => x.name).join(', '),
        header: t('users.teams'),
        meta: { label: t('users.teams') },
        cell: ({ row: { original: m } }) =>
          m.teams.length === 0 ? (
            <span className="text-ink-3">{t('common.none')}</span>
          ) : (
            m.teams
              .map((x) =>
                x.teamRole === 'supervisor' ? t('users.supervisor', { team: x.name }) : x.name,
              )
              .join(', ')
          ),
      },
      {
        accessorKey: 'status',
        header: t('common.status'),
        meta: { label: t('common.status') },
        cell: ({ row: { original: m } }) =>
          m.status === 'active' ? (
            <Badge tone="ok">{t('users.statusActive')}</Badge>
          ) : (
            <Badge>{t('users.statusNoAccess')}</Badge>
          ),
      },
      {
        id: 'platformRole',
        accessorFn: (m) => m.platformRoles.join(', '),
        header: t('users.platformRole'),
        meta: { label: t('users.platformRole') },
        cell: ({ getValue }) => <span className="text-ink-2">{getValue<string>()}</span>,
      },
      {
        accessorKey: 'lastSeenAt',
        header: t('users.lastSeen'),
        meta: { label: t('users.lastSeen') },
        cell: ({ row: { original: m } }) =>
          m.lastSeenAt ? (
            <time dateTime={m.lastSeenAt}>
              {format.dateTime(new Date(m.lastSeenAt), { dateStyle: 'medium' })}
            </time>
          ) : (
            t('common.never')
          ),
      },
      {
        id: 'actions',
        header: t('common.actions'),
        enableSorting: false,
        meta: { actions: true },
        cell: ({ row: { original: m } }) => (
          <Menu
            trigger={
              <IconButton
                icon={Ellipsis}
                size="sm"
                label={t('common.moreActions', { name: m.displayName })}
                tooltip={false}
              />
            }
          >
            <MenuItem
              icon={UserRoundCog}
              disabled={m.status !== 'active'}
              onSelect={() => setAssigning(m)}
            >
              {t('users.assignRole')}
            </MenuItem>
            {canSeePermissions ? (
              <MenuItem
                icon={KeyRound}
                onSelect={() => router.push(`/settings/roles/overrides?member=${m.id}`)}
              >
                {t('users.viewPermissions')}
              </MenuItem>
            ) : null}
          </Menu>
        ),
      },
    ],
    [t, label, format, router, canSeePermissions],
  );

  return (
    <>
      <PageHeader title={t('settings.users')} description={t('users.description')} />
      <FilterBar search={search} onSearch={setSearch} searchLabel={t('users.search')}>
        <Segmented
          label={t('users.filter')}
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: t('users.filterAll') },
            { value: 'active', label: t('users.filterActive') },
            { value: 'pending_role', label: t('users.filterPending') },
            { value: 'no_access', label: t('users.filterNoAccess') },
          ]}
        />
      </FilterBar>
      {members.error ? (
        <LoadError error={members.error} retry={members.refetch} />
      ) : (
        <DataTable
          caption={t('settings.users')}
          columns={columns}
          data={members.data?.pages.flatMap((p) => p.items) ?? []}
          getRowId={(m) => m.id}
          loading={members.isPending}
          hasMore={members.hasNextPage}
          loadingMore={members.isFetchingNextPage}
          onLoadMore={() => void members.fetchNextPage()}
          empty={
            <EmptyState
              icon={UserRound}
              title={t('users.empty')}
              description={t('users.emptyBody')}
            />
          }
        />
      )}
      {assigning ? (
        <AssignRoleDialog
          key={assigning.id}
          member={assigning}
          onClose={() => setAssigning(null)}
        />
      ) : null}
    </>
  );
}

export function AssignRoleDialog({
  member,
  onClose,
}: {
  member: AccessMemberDto;
  onClose: () => void;
}) {
  const t = useTranslations();
  const label = useLabel();
  const queryClient = useQueryClient();
  const { showError } = useErrors();
  const roles = useRoles();
  const [roleId, setRoleId] = useState(member.role?.id ?? '');
  const assign = useMutation({
    mutationFn: () =>
      api(`members/${member.id}/role`, {
        method: 'PUT',
        body: { roleId, version: member.version },
      }),
    onSuccess: () => {
      toast({ title: t('users.roleAssigned', { name: member.displayName }) });
      onClose();
    },
    onError: showError,
    onSettled: () => {
      for (const key of ['members', 'roles', 'me'])
        void queryClient.invalidateQueries({ queryKey: [key] });
    },
  });
  const selected = roles.data?.find((r) => r.id === roleId);
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      size="sm"
      title={t('users.assignRoleTo', { name: member.displayName })}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!roleId || roleId === member.role?.id}
            loading={assign.isPending}
            onClick={() => assign.mutate()}
          >
            {t('users.assignRole')}
          </Button>
        </>
      }
    >
      {roles.error ? (
        <LoadError error={roles.error} retry={roles.refetch} />
      ) : (
        <Field label={t('users.role')} hint={selected?.description}>
          <Select value={roleId} onChange={(e) => setRoleId(e.target.value)}>
            <option value="" disabled>
              {t('ui.select')}
            </option>
            {roles.data?.map((r) => (
              <option key={r.id} value={r.id}>
                {label(r.name)}
              </option>
            ))}
          </Select>
        </Field>
      )}
    </Dialog>
  );
}
