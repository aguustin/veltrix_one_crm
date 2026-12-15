'use client';

import {
  PERMISSION_KEYS,
  PERMISSIONS,
  SCOPE_RANK,
  type PermissionKey,
  type PermissionScope,
  type RoleDto,
} from '@crm/contracts';
import {
  Banner,
  Breadcrumbs,
  Button,
  Card,
  Checkbox,
  cn,
  ConfirmDialog,
  Field,
  Input,
  PageHeader,
  Select,
  Skeleton,
  Textarea,
  toast,
} from '@crm/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { ApiError, api } from '@/lib/client-api';
import {
  ADMIN_SPECIALS,
  grantList,
  MATRIX_ACTIONS,
  MATRIX_RESOURCES,
  MODULE_SPECIALS,
  resolveGrants,
  type Grants,
} from '@/lib/permissions';
import { useRoles } from '@/lib/queries';
import { useErrors } from '@/lib/use-errors';
import { useLabel } from '@/lib/use-label';
import { usePermissionLabel } from '@/lib/use-permission-label';

const SCOPES: PermissionScope[] = ['none', 'own', 'team', 'org'];
const ALL: Grants = Object.fromEntries(PERMISSION_KEYS.map((k) => [k, 'org']));

/** Alta (`copyFrom` opcional) y edición de un rol. */
export function RoleEditorPage({ roleId, copyFrom }: { roleId?: string; copyFrom?: string }) {
  const roles = useRoles();
  const id = roleId ?? copyFrom;
  const role = roles.data?.find((r) => r.id === id);

  if (roles.error) return <LoadError error={roles.error} retry={roles.refetch} />;
  if (roles.isPending) return <Skeleton className="h-96 w-full" />;
  if (roleId && !role)
    return <LoadError error={new ApiError(404, 'not_found', null)} retry={() => roles.refetch()} />;
  // La versión en la clave reinicia el formulario después de guardar.
  return roleId ? (
    <RoleEditor key={`${roleId}-${role?.version}`} role={role} />
  ) : (
    <RoleEditor key={`new-${copyFrom}`} source={role} />
  );
}

function RoleEditor({ role, source }: { role?: RoleDto; source?: RoleDto }) {
  const t = useTranslations();
  const label = useLabel();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { showError } = useErrors();
  const { can } = useSession();
  const readOnly = !can('roles.manage') || Boolean(role?.isLocked);

  const initial = useMemo(() => {
    const base = role ?? source;
    return {
      es: role ? role.name.es : source ? t('roles.copyOf', { name: source.name.es }) : '',
      en: role?.name.en ?? '',
      description: base?.description ?? '',
      grants: (base?.isLocked ? ALL : (base?.grants ?? {})) as Grants,
    };
  }, [role, source, t]);

  const [es, setEs] = useState(initial.es);
  const [en, setEn] = useState(initial.en);
  const [description, setDescription] = useState(initial.description);
  // Se conserva lo elegido aunque "Ver" lo limite: al ampliarlo de nuevo, reaparece.
  const [raw, setRaw] = useState<Grants>(initial.grants);
  const [submitted, setSubmitted] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const grants = useMemo(() => resolveGrants(raw), [raw]);
  const before = useMemo(() => resolveGrants(initial.grants), [initial]);
  const dirty =
    es !== initial.es ||
    en !== initial.en ||
    description !== initial.description ||
    PERMISSION_KEYS.some((k) => grants[k] !== before[k]);

  const set = (key: PermissionKey, scope: PermissionScope) =>
    setRaw((g) => ({ ...g, [key]: scope }));

  const refresh = () =>
    Promise.all(
      ['roles', 'members', 'me'].map((key) => queryClient.invalidateQueries({ queryKey: [key] })),
    );

  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: { es: es.trim(), ...(en.trim() ? { en: en.trim() } : {}) },
        description: description.trim() || null,
        grants: grantList(raw),
      };
      return role
        ? api<RoleDto>(`roles/${role.id}`, {
            method: 'PATCH',
            body: { ...body, version: role.version },
          })
        : api<RoleDto>('roles', { method: 'POST', body });
    },
    onSuccess: async (saved) => {
      toast({ title: t(role ? 'common.saved' : 'roles.created') });
      await refresh();
      if (!role) router.replace(`/settings/roles/${saved.id}`);
    },
    onError: showError,
  });
  const remove = useMutation({
    mutationFn: () => api(`roles/${role!.id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      toast({ title: t('roles.deleted') });
      router.replace('/settings/roles');
      await refresh();
    },
    onError: (error) => {
      setDeleting(false);
      showError(error);
    },
  });

  // Evita perder la edición al cerrar o recargar la pestaña.
  const unsaved = dirty && !readOnly && !save.isPending && !save.isSuccess;
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  const title = role ? label(role.name) : t('roles.create');
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setSubmitted(true);
        if (es.trim()) save.mutate();
      }}
    >
      <PageHeader
        title={title}
        description={role ? t('roles.affects', { count: role.memberCount }) : undefined}
        breadcrumbs={
          <Breadcrumbs
            label={t('settings.title')}
            items={[
              t('settings.title'),
              <Link key="roles" href="/settings/roles" className="hover:text-ink">
                {t('settings.roles')}
              </Link>,
              title,
            ]}
          />
        }
        actions={
          role && !readOnly ? (
            <Button
              variant="tertiary"
              icon={Trash2}
              disabled={role.memberCount > 0}
              title={role.memberCount > 0 ? t('problems.role_in_use') : undefined}
              onClick={() => setDeleting(true)}
            >
              {t('roles.deleteAction')}
            </Button>
          ) : null
        }
      />
      <div className="flex flex-col gap-4">
        {readOnly ? (
          <Banner>{t(role?.isLocked ? 'roles.lockedNotice' : 'roles.readOnlyNotice')}</Banner>
        ) : null}
        <Card>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={t('common.nameEs')}
              required
              error={submitted && !es.trim() ? t('validation.required') : undefined}
            >
              <Input
                value={es}
                maxLength={80}
                disabled={readOnly}
                onChange={(e) => setEs(e.target.value)}
              />
            </Field>
            <Field label={t('common.nameEn')} hint={t('common.nameEnHint')}>
              <Input
                value={en}
                maxLength={80}
                disabled={readOnly}
                onChange={(e) => setEn(e.target.value)}
              />
            </Field>
            <Field label={t('common.description')} className="sm:col-span-2">
              <Textarea
                rows={2}
                value={description}
                maxLength={500}
                disabled={readOnly}
                onChange={(e) => setDescription(e.target.value)}
              />
            </Field>
          </div>
        </Card>
        <Card title={t('roles.matrix')} description={t('roles.matrixHint')}>
          <PermissionMatrix grants={grants} disabled={readOnly} onChange={set} />
        </Card>
        <Card title={t('roles.special')}>
          <FlagList keys={MODULE_SPECIALS} grants={grants} disabled={readOnly} onChange={set} />
        </Card>
        <Card title={t('roles.admin')}>
          <FlagList keys={ADMIN_SPECIALS} grants={grants} disabled={readOnly} onChange={set} />
        </Card>
      </div>
      {readOnly ? null : (
        <div className="border-line-strong bg-surface sticky bottom-0 z-10 -mx-1 mt-4 flex justify-end border-t px-1 py-3">
          <Button
            type="submit"
            variant="primary"
            disabled={Boolean(role) && !dirty}
            loading={save.isPending}
          >
            {t(role ? 'common.save' : 'roles.create')}
          </Button>
        </div>
      )}
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t('roles.deleteTitle', { name: title })}
        description={t('roles.deleteBody')}
        confirmLabel={t('roles.deleteAction')}
        danger
        loading={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    </form>
  );
}

interface GrantsProps {
  grants: Record<PermissionKey, PermissionScope>;
  disabled: boolean;
  onChange: (key: PermissionKey, scope: PermissionScope) => void;
}

/** Alcance máximo que admite una acción según el permiso del que depende. */
function ceiling(key: PermissionKey, grants: GrantsProps['grants']): PermissionScope {
  const requires = PERMISSIONS[key].requires as PermissionKey | undefined;
  if (!requires) return 'org';
  return PERMISSIONS[requires].kind === 'flag' && grants[requires] !== 'none'
    ? 'org'
    : grants[requires];
}

/** Módulo × acción, con alcance por celda. */
function PermissionMatrix({ grants, disabled, onChange }: GrantsProps) {
  const t = useTranslations();
  const permissionLabel = usePermissionLabel();
  return (
    <div className="-mx-4 overflow-x-auto px-4">
      <table className="w-full min-w-220 border-collapse text-sm">
        <thead>
          <tr className="text-ink-2 text-left text-xs">
            <th scope="col" className="bg-surface sticky left-0 py-2 pr-3 font-medium">
              {t('roles.module')}
            </th>
            {MATRIX_ACTIONS.map((a) => (
              <th key={a} scope="col" className="px-1 py-2 font-medium">
                {t(`permissions.actions.${a}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {MATRIX_RESOURCES.map((resource) => (
            <tr key={resource} className="border-line border-t">
              <th
                scope="row"
                className="bg-surface sticky left-0 py-1.5 pr-3 text-left font-medium whitespace-nowrap"
              >
                {t(`permissions.resources.${resource}`)}
              </th>
              {MATRIX_ACTIONS.map((action) => {
                const key = `${resource}.${action}` as PermissionKey;
                const definition = PERMISSIONS[key];
                if (!definition) return <td key={action} />;
                const max = ceiling(key, grants);
                const blocked = disabled || max === 'none';
                return (
                  <td key={action} className="px-1 py-1.5">
                    {definition.kind === 'flag' ? (
                      <Checkbox
                        aria-label={permissionLabel(key)}
                        checked={grants[key] !== 'none'}
                        disabled={blocked}
                        onCheckedChange={(v) => onChange(key, v === true ? 'org' : 'none')}
                      />
                    ) : (
                      <Select
                        aria-label={permissionLabel(key)}
                        className={cn('w-30', grants[key] === 'none' && 'text-ink-3')}
                        value={grants[key]}
                        disabled={blocked}
                        onChange={(e) => onChange(key, e.target.value as PermissionScope)}
                      >
                        {SCOPES.map((s) => (
                          <option key={s} value={s} disabled={SCOPE_RANK[s] > SCOPE_RANK[max]}>
                            {t(`scopes.${s}`)}
                          </option>
                        ))}
                      </Select>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FlagList({ keys, grants, disabled, onChange }: GrantsProps & { keys: PermissionKey[] }) {
  const id = useId();
  const permissionLabel = usePermissionLabel();
  return (
    <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
      {keys.map((key) => {
        const blocked = disabled || ceiling(key, grants) === 'none';
        return (
          <li key={key} className="flex items-center gap-2">
            <Checkbox
              id={`${id}-${key}`}
              checked={grants[key] !== 'none'}
              disabled={blocked}
              onCheckedChange={(v) => onChange(key, v === true ? 'org' : 'none')}
            />
            <label htmlFor={`${id}-${key}`} className={cn('text-sm', blocked && 'text-ink-3')}>
              {permissionLabel(key)}
            </label>
          </li>
        );
      })}
    </ul>
  );
}
