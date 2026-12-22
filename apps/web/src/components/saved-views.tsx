'use client';

import type { SavedViewConfig, SavedViewDto, ViewEntity, ViewVisibility } from '@crm/contracts';
import {
  Button,
  ConfirmDialog,
  Dialog,
  Field,
  Input,
  Menu,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  Select,
  toast,
} from '@crm/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Bookmark, Check, ChevronDown, Pencil, Pin, PinOff, Save, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/client-api';
import { useSavedViews } from '@/lib/customers';
import { useErrors } from '@/lib/use-errors';

/** Parámetros de la URL que indican que el listado ya trae un estado propio. */
const STATE_PARAMS = ['view', 'tab', 'q', 'filters', 'sort', 'group'];

interface Sharing {
  visibility: ViewVisibility;
  teamId: string | null;
}

/**
 * Vistas del listado: pestaña, búsqueda, filtros, orden, columnas y agrupación. Pueden ser
 * personales, de un equipo o de la organización; el rol puede tener una vista con la que abre.
 */
export function SavedViews({
  entity,
  current,
  config,
  onApply,
  layouts = false,
}: {
  entity: ViewEntity;
  current: string | null;
  config: SavedViewConfig;
  onApply: (id: string | null, config: SavedViewConfig | null) => void;
  /** El listado guarda su forma (tabla, tablero) en `mode`. */
  layouts?: boolean;
}) {
  const t = useTranslations();
  const client = useQueryClient();
  const { showError } = useErrors();
  const { data } = useSavedViews(entity);
  const views = data?.items ?? [];
  const active = views.find((v) => v.id === current);
  // 'new' guarda la vista actual con otro nombre.
  const [editing, setEditing] = useState<SavedViewDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState(false);
  const refresh = () => client.invalidateQueries({ queryKey: ['views'] });

  // Al entrar sin estado en la URL se aplica la vista predeterminada del rol; con sólo `view`
  // (un enlace de la navegación), esa vista. Cada vista se aplica una vez por enlace.
  const applied = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!data) return;
    const query = new URLSearchParams(window.location.search);
    const own = [...STATE_PARAMS, ...(layouts ? ['mode'] : [])].filter((key) => key !== 'view');
    if (own.some((key) => query.has(key))) {
      applied.current = current;
      return;
    }
    if (applied.current === current) return;
    const first = applied.current === undefined;
    applied.current = current;
    const id = current ?? (first ? data.defaultViewId : null);
    const view = data.items.find((v) => v.id === id);
    if (view) {
      applied.current = view.id;
      onApply(view.id, view.config);
    }
  }, [data, current, onApply, layouts]);

  const save = useMutation({
    mutationFn: ({
      view,
      name,
      sharing,
    }: {
      view: SavedViewDto | null;
      name?: string;
      sharing?: Sharing;
    }) =>
      view
        ? api<SavedViewDto>(`views/${view.id}`, {
            method: 'PATCH',
            body: name
              ? { name, ...sharing, version: view.version }
              : { config, version: view.version },
          })
        : api<SavedViewDto>('views', {
            method: 'POST',
            body: { entityType: entity, name, config, ...sharing },
          }),
    onSuccess: async (view, { view: existing }) => {
      await refresh();
      setEditing(null);
      toast({ title: t('views.saved') });
      if (!existing) onApply(view.id, view.config);
    },
    onError: showError,
  });
  const pin = useMutation({
    mutationFn: (view: SavedViewDto) =>
      api(`views/${view.id}/pin`, { method: view.pinned ? 'DELETE' : 'PUT' }),
    onSuccess: (_, view) => toast({ title: t(view.pinned ? 'views.unpinned' : 'views.pinned') }),
    onError: showError,
    onSettled: () => void refresh(),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`views/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast({ title: t('views.deleted') });
      onApply(null, null);
    },
    onError: showError,
    onSettled: () => {
      setDeleting(false);
      void refresh();
    },
  });

  const sections: { label: string; items: SavedViewDto[] }[] = [
    { label: t('views.mine'), items: views.filter((v) => v.visibility === 'private') },
    { label: t('views.ofTeam'), items: views.filter((v) => v.visibility === 'team') },
    { label: t('views.ofOrg'), items: views.filter((v) => v.visibility === 'org') },
  ];
  const item = (v: SavedViewDto) => (
    <MenuItem
      key={v.id}
      {...(v.id === current ? { icon: Check } : {})}
      onSelect={() => onApply(v.id, v.config)}
    >
      {v.visibility === 'team' && v.team ? `${v.name} · ${v.team.name}` : v.name}
      {v.id === data?.defaultViewId ? ` (${t('views.roleDefault')})` : ''}
    </MenuItem>
  );

  return (
    <>
      <Menu
        align="start"
        trigger={
          <Button variant="tertiary" icon={Bookmark}>
            {active?.name ?? t('views.default')}
            <ChevronDown size={14} strokeWidth={1.5} aria-hidden />
          </Button>
        }
      >
        <MenuItem {...(active ? {} : { icon: Check })} onSelect={() => onApply(null, null)}>
          {t('views.default')}
        </MenuItem>
        {sections.map((section) =>
          section.items.length > 0 ? (
            <div key={section.label}>
              <MenuLabel>{section.label}</MenuLabel>
              {section.items.map(item)}
            </div>
          ) : null,
        )}
        <MenuSeparator />
        {active?.canEdit ? (
          <MenuItem icon={Save} onSelect={() => save.mutate({ view: active })}>
            {t('views.update', { name: active.name })}
          </MenuItem>
        ) : null}
        <MenuItem icon={Bookmark} onSelect={() => setEditing('new')}>
          {t('views.saveAs')}
        </MenuItem>
        {active ? (
          <MenuItem icon={active.pinned ? PinOff : Pin} onSelect={() => pin.mutate(active)}>
            {t(active.pinned ? 'views.unpin' : 'views.pin')}
          </MenuItem>
        ) : null}
        {active?.canEdit ? (
          <>
            <MenuItem icon={Pencil} onSelect={() => setEditing(active)}>
              {t('views.edit')}
            </MenuItem>
            <MenuItem icon={Trash2} danger onSelect={() => setDeleting(true)}>
              {t('views.delete')}
            </MenuItem>
          </>
        ) : null}
      </Menu>
      {editing && data ? (
        <ViewDialog
          view={editing === 'new' ? null : editing}
          teams={data.publishTeams}
          canPublishOrg={data.canPublishOrg}
          saving={save.isPending}
          onClose={() => setEditing(null)}
          onSave={(name, sharing) =>
            save.mutate({ view: editing === 'new' ? null : editing, name, sharing })
          }
        />
      ) : null}
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t('views.deleteTitle', { name: active?.name ?? '' })}
        description={t(
          active?.visibility === 'private' ? 'views.deleteBody' : 'views.deleteShared',
        )}
        confirmLabel={t('views.delete')}
        danger
        loading={remove.isPending}
        onConfirm={() => active && remove.mutate(active.id)}
      />
    </>
  );
}

function ViewDialog({
  view,
  teams,
  canPublishOrg,
  saving,
  onClose,
  onSave,
}: {
  view: SavedViewDto | null;
  teams: { id: string; name: string }[];
  canPublishOrg: boolean;
  saving: boolean;
  onClose: () => void;
  onSave: (name: string, sharing: Sharing) => void;
}) {
  const t = useTranslations();
  const [name, setName] = useState(view?.name ?? '');
  const [visibility, setVisibility] = useState<ViewVisibility>(view?.visibility ?? 'private');
  // Una vista de un equipo que ya no supervisa conserva su equipo en la lista.
  const options =
    view?.team && !teams.some((x) => x.id === view.team?.id) ? [view.team, ...teams] : teams;
  const [teamId, setTeamId] = useState(view?.team?.id ?? options[0]?.id ?? '');
  const valid = name.trim() !== '' && (visibility !== 'team' || teamId !== '');
  const submit = () =>
    valid && onSave(name.trim(), { visibility, teamId: visibility === 'team' ? teamId : null });

  return (
    <Dialog
      open
      size="sm"
      onOpenChange={(open) => !open && onClose()}
      title={t(view ? 'views.edit' : 'views.saveAs')}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            type="submit"
            form="view-form"
            variant="primary"
            loading={saving}
            disabled={!valid}
          >
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form
        id="view-form"
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Field label={t('common.name')} required>
          <Input autoFocus maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('views.visibility')} hint={t(`views.visibilityHint.${visibility}`)}>
          <Select
            value={visibility}
            onChange={(e) => setVisibility(e.target.value as ViewVisibility)}
          >
            <option value="private">{t('views.visibilities.private')}</option>
            {options.length > 0 || visibility === 'team' ? (
              <option value="team">{t('views.visibilities.team')}</option>
            ) : null}
            {canPublishOrg || visibility === 'org' ? (
              <option value="org">{t('views.visibilities.org')}</option>
            ) : null}
          </Select>
        </Field>
        {visibility === 'team' ? (
          <Field label={t('views.team')} required>
            <Select value={teamId} onChange={(e) => setTeamId(e.target.value)}>
              {options.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
      </form>
    </Dialog>
  );
}
