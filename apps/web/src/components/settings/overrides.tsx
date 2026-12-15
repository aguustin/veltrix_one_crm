'use client';

import {
  ADMIN_ROLE_KEY,
  PERMISSION_KEYS,
  PERMISSIONS,
  type CreateOverride,
  type EffectivePermissions,
  type OverrideDto,
  type PermissionKey,
  type PermissionScope,
} from '@crm/contracts';
import {
  Badge,
  Banner,
  Button,
  Combobox,
  ConfirmDialog,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  IconButton,
  Input,
  PageHeader,
  Select,
  Tabs,
  Textarea,
  toast,
  type ColumnDef,
} from '@crm/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Plus, Trash2, UserRound } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { api } from '@/lib/client-api';
import { useErrors } from '@/lib/use-errors';
import { useLabel } from '@/lib/use-label';
import { usePermissionLabel, useScopeLabel } from '@/lib/use-permission-label';
import { MemberPicker } from './member-picker';

export function OverridesPage() {
  const t = useTranslations();
  const label = useLabel();
  const router = useRouter();
  const memberId = useSearchParams().get('member');
  const [name, setName] = useState<string>();
  const [tab, setTab] = useState('overrides');
  const effective = useQuery({
    queryKey: ['members', memberId, 'permissions'],
    queryFn: () => api<EffectivePermissions>(`members/${memberId}/permissions`),
    enabled: Boolean(memberId),
  });
  const role = effective.data?.role;

  return (
    <>
      <PageHeader title={t('settings.overrides')} description={t('overrides.description')} />
      <Field
        label={t('overrides.member')}
        hint={role ? `${t('users.role')}: ${label(role.name)}` : undefined}
        className="mb-4 max-w-90"
      >
        <MemberPicker
          value={memberId}
          selectedLabel={name}
          onChange={(m) => {
            setName(m.displayName);
            router.replace(`/settings/roles/overrides?member=${m.id}`);
          }}
        />
      </Field>
      {!memberId ? (
        <EmptyState
          icon={UserRound}
          title={t('overrides.pickTitle')}
          description={t('overrides.pickBody')}
        />
      ) : effective.error ? (
        <LoadError error={effective.error} retry={effective.refetch} />
      ) : (
        <Tabs
          label={t('settings.overrides')}
          value={tab}
          onChange={setTab}
          items={[
            {
              value: 'overrides',
              label: t('overrides.tabOverrides'),
              content: (
                <OverrideList
                  key={memberId}
                  memberId={memberId}
                  roleKey={effective.isPending ? undefined : (role?.key ?? null)}
                />
              ),
            },
            {
              value: 'effective',
              label: t('overrides.tabEffective'),
              content: (
                <EffectiveTable
                  rows={effective.data?.permissions ?? []}
                  loading={effective.isPending}
                />
              ),
            },
          ]}
        />
      )}
    </>
  );
}

/** `roleKey`: undefined mientras carga, null si la persona no tiene rol. */
function OverrideList({
  memberId,
  roleKey,
}: {
  memberId: string;
  roleKey: string | null | undefined;
}) {
  const t = useTranslations();
  const format = useFormatter();
  const permissionLabel = usePermissionLabel();
  const scopeLabel = useScopeLabel();
  const queryClient = useQueryClient();
  const { showError } = useErrors();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<OverrideDto | null>(null);
  const overrides = useQuery({
    queryKey: ['members', memberId, 'overrides'],
    queryFn: () => api<{ items: OverrideDto[] }>(`members/${memberId}/overrides`),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`members/${memberId}/overrides/${id}`, { method: 'DELETE' }),
    onSuccess: () => toast({ title: t('overrides.removed') }),
    onError: showError,
    onSettled: () => {
      setRemoving(null);
      void queryClient.invalidateQueries({ queryKey: ['members', memberId] });
    },
  });

  const columns = useMemo<ColumnDef<OverrideDto>[]>(
    () => [
      {
        id: 'permission',
        accessorFn: (o) => permissionLabel(o.permission),
        header: t('overrides.permission'),
        meta: { label: t('overrides.permission') },
      },
      {
        accessorKey: 'effect',
        header: t('overrides.effect'),
        meta: { label: t('overrides.effect') },
        cell: ({ row: { original: o } }) => (
          <Badge tone={o.effect === 'grant' ? 'ok' : 'warn'}>{t(`overrides.${o.effect}`)}</Badge>
        ),
      },
      {
        id: 'scope',
        accessorFn: (o) => scopeLabel(o.permission, o.scope),
        header: t('overrides.scope'),
        meta: { label: t('overrides.scope') },
      },
      {
        accessorKey: 'expiresAt',
        header: t('overrides.expires'),
        meta: { label: t('overrides.expires') },
        cell: ({ row: { original: o } }) =>
          !o.expiresAt ? (
            t('common.never')
          ) : new Date(o.expiresAt) <= new Date() ? (
            <Badge>{t('overrides.expired')}</Badge>
          ) : (
            format.dateTime(new Date(o.expiresAt), { dateStyle: 'medium', timeStyle: 'short' })
          ),
      },
      {
        accessorKey: 'reason',
        header: t('overrides.reason'),
        enableSorting: false,
        meta: { label: t('overrides.reason') },
      },
      {
        id: 'actions',
        header: t('common.actions'),
        enableSorting: false,
        meta: { actions: true },
        cell: ({ row: { original: o } }) => (
          <IconButton
            icon={Trash2}
            size="sm"
            label={`${t('ui.remove')}: ${permissionLabel(o.permission)}`}
            onClick={() => setRemoving(o)}
          />
        ),
      },
    ],
    [t, format, permissionLabel, scopeLabel],
  );

  if (roleKey === null) return <Banner tone="warn">{t('overrides.needsRole')}</Banner>;
  if (roleKey === ADMIN_ROLE_KEY) return <Banner>{t('overrides.lockedRole')}</Banner>;
  if (overrides.error) return <LoadError error={overrides.error} retry={overrides.refetch} />;

  const add = (
    <Button icon={Plus} variant="primary" onClick={() => setAdding(true)}>
      {t('overrides.add')}
    </Button>
  );
  const items = overrides.data?.items ?? [];
  return (
    <>
      {items.length > 0 ? <div className="mb-3 flex justify-end">{add}</div> : null}
      <DataTable
        caption={t('overrides.tabOverrides')}
        columns={columns}
        data={items}
        getRowId={(o) => o.id}
        loading={overrides.isPending || roleKey === undefined}
        empty={
          <EmptyState
            icon={KeyRound}
            title={t('overrides.empty')}
            description={t('overrides.emptyBody')}
            actions={add}
          />
        }
      />
      {adding ? <AddOverrideDialog memberId={memberId} onClose={() => setAdding(false)} /> : null}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={t('overrides.removeTitle')}
        description={t('overrides.removeBody', {
          permission: removing ? permissionLabel(removing.permission) : '',
        })}
        confirmLabel={t('ui.remove')}
        danger
        loading={remove.isPending}
        onConfirm={() => removing && remove.mutate(removing.id)}
      />
    </>
  );
}

/** Alcances con efecto: conceder nada o limitar a toda la organización no cambia nada. */
const scopesFor = (key: PermissionKey, effect: 'grant' | 'restrict'): PermissionScope[] =>
  PERMISSIONS[key].kind === 'flag'
    ? [effect === 'grant' ? 'org' : 'none']
    : effect === 'grant'
      ? ['own', 'team', 'org']
      : ['none', 'own', 'team'];

function AddOverrideDialog({ memberId, onClose }: { memberId: string; onClose: () => void }) {
  const t = useTranslations();
  const queryClient = useQueryClient();
  const permissionLabel = usePermissionLabel();
  const { showError } = useErrors();
  const [permission, setPermission] = useState<PermissionKey | null>(null);
  const [effect, setEffect] = useState<'grant' | 'restrict'>('grant');
  const [scope, setScope] = useState<PermissionScope | null>(null);
  const [expires, setExpires] = useState('');
  const [reason, setReason] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const scopes = permission ? scopesFor(permission, effect) : [];
  const selected = scope && scopes.includes(scope) ? scope : scopes[0];
  const missing = (ok: boolean) => (submitted && !ok ? t('validation.required') : undefined);
  const options = useMemo(
    () => PERMISSION_KEYS.map((key) => ({ value: key, label: permissionLabel(key) })),
    [permissionLabel],
  );

  const add = useMutation({
    mutationFn: (body: CreateOverride) =>
      api(`members/${memberId}/overrides`, { method: 'POST', body }),
    onSuccess: () => {
      toast({ title: t('overrides.added') });
      void queryClient.invalidateQueries({ queryKey: ['members', memberId] });
      onClose();
    },
    onError: showError,
  });

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('overrides.add')}
      dirty={Boolean(permission || reason || expires) && !add.isSuccess}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button type="submit" form="add-override" variant="primary" loading={add.isPending}>
            {t('overrides.add')}
          </Button>
        </>
      }
    >
      <form
        id="add-override"
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          setSubmitted(true);
          if (!permission || !selected || !reason.trim()) return;
          add.mutate({
            permission,
            effect,
            scope: selected,
            reason: reason.trim(),
            expiresAt: expires ? new Date(expires).toISOString() : null,
          });
        }}
      >
        <Field label={t('overrides.permission')} required error={missing(Boolean(permission))}>
          <Combobox
            options={options}
            value={permission}
            onChange={(v) => setPermission(v as PermissionKey | null)}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('overrides.effect')}>
            <Select
              value={effect}
              onChange={(e) => setEffect(e.target.value as 'grant' | 'restrict')}
            >
              <option value="grant">{t('overrides.grant')}</option>
              <option value="restrict">{t('overrides.restrict')}</option>
            </Select>
          </Field>
          {scopes.length > 1 ? (
            <Field label={t('overrides.scope')}>
              <Select
                value={selected}
                onChange={(e) => setScope(e.target.value as PermissionScope)}
              >
                {scopes.map((s) => (
                  <option key={s} value={s}>
                    {t(`scopes.${s}`)}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
        </div>
        <Field label={t('overrides.expires')} hint={t('overrides.expiresHint')}>
          <Input
            type="datetime-local"
            value={expires}
            onChange={(e) => setExpires(e.target.value)}
          />
        </Field>
        <Field label={t('overrides.reason')} required error={missing(Boolean(reason.trim()))}>
          <Textarea
            rows={2}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
      </form>
    </Dialog>
  );
}

type EffectiveRow = EffectivePermissions['permissions'][number];

/** "¿Qué puede hacer X?": resultado final y por qué difiere de su rol. */
function EffectiveTable({ rows, loading }: { rows: EffectiveRow[]; loading: boolean }) {
  const t = useTranslations();
  const permissionLabel = usePermissionLabel();
  const scopeLabel = useScopeLabel();
  const columns = useMemo<ColumnDef<EffectiveRow>[]>(
    () => [
      {
        id: 'permission',
        accessorFn: (p) => permissionLabel(p.permission),
        header: t('overrides.permission'),
        meta: { label: t('overrides.permission') },
      },
      {
        accessorKey: 'scope',
        header: t('overrides.result'),
        meta: { label: t('overrides.result') },
        cell: ({ row: { original: p } }) => (
          <Badge tone={p.scope === 'none' ? 'neutral' : 'ok'}>
            {scopeLabel(p.permission, p.scope)}
          </Badge>
        ),
      },
      {
        accessorKey: 'roleScope',
        header: t('overrides.fromRole'),
        meta: { label: t('overrides.fromRole') },
        cell: ({ row: { original: p } }) => (
          <span className="text-ink-2">{scopeLabel(p.permission, p.roleScope)}</span>
        ),
      },
      {
        id: 'why',
        accessorFn: (p) => p.limitedBy.map((l) => t(`overrides.limited.${l}`)).join(', '),
        header: t('overrides.why'),
        meta: { label: t('overrides.why') },
      },
    ],
    [t, permissionLabel, scopeLabel],
  );
  return (
    <DataTable
      caption={t('overrides.tabEffective')}
      columns={columns}
      data={rows}
      getRowId={(p) => p.permission}
      loading={loading}
      empty={<EmptyState icon={KeyRound} title={t('ui.noResults')} />}
    />
  );
}
