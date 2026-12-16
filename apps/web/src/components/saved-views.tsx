'use client';

import type { SavedViewConfig, SavedViewDto, ViewEntity } from '@crm/contracts';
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
  toast,
} from '@crm/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Bookmark, Check, ChevronDown, Pencil, Save, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api } from '@/lib/client-api';
import { useSavedViews } from '@/lib/customers';
import { useErrors } from '@/lib/use-errors';

/** Vistas personales del listado: pestaña, búsqueda, filtros, orden y columnas. */
export function SavedViews({
  entity,
  current,
  config,
  onApply,
}: {
  entity: ViewEntity;
  current: string | null;
  config: SavedViewConfig;
  onApply: (id: string | null, config: SavedViewConfig | null) => void;
}) {
  const t = useTranslations();
  const client = useQueryClient();
  const { showError } = useErrors();
  const { data: views = [] } = useSavedViews(entity);
  const active = views.find((v) => v.id === current);
  // 'new' guarda la vista actual con otro nombre.
  const [naming, setNaming] = useState<SavedViewDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState(false);
  const refresh = () => client.invalidateQueries({ queryKey: ['views', entity] });

  const save = useMutation({
    mutationFn: ({ view, name }: { view: SavedViewDto | null; name?: string }) =>
      view
        ? api<SavedViewDto>(`views/${view.id}`, {
            method: 'PATCH',
            body: name ? { name, version: view.version } : { config, version: view.version },
          })
        : api<SavedViewDto>('views', {
            method: 'POST',
            body: { entityType: entity, name, config },
          }),
    onSuccess: async (view, { view: existing }) => {
      await refresh();
      setNaming(null);
      toast({ title: t('views.saved') });
      if (!existing) onApply(view.id, view.config);
    },
    onError: showError,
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
        <MenuLabel>{t('views.mine')}</MenuLabel>
        <MenuItem {...(active ? {} : { icon: Check })} onSelect={() => onApply(null, null)}>
          {t('views.default')}
        </MenuItem>
        {views.map((v) => (
          <MenuItem
            key={v.id}
            {...(v.id === current ? { icon: Check } : {})}
            onSelect={() => onApply(v.id, v.config)}
          >
            {v.name}
          </MenuItem>
        ))}
        <MenuSeparator />
        {active ? (
          <MenuItem icon={Save} onSelect={() => save.mutate({ view: active })}>
            {t('views.update', { name: active.name })}
          </MenuItem>
        ) : null}
        <MenuItem icon={Bookmark} onSelect={() => setNaming('new')}>
          {t('views.saveAs')}
        </MenuItem>
        {active ? (
          <>
            <MenuItem icon={Pencil} onSelect={() => setNaming(active)}>
              {t('views.rename')}
            </MenuItem>
            <MenuItem icon={Trash2} danger onSelect={() => setDeleting(true)}>
              {t('views.delete')}
            </MenuItem>
          </>
        ) : null}
      </Menu>
      {naming ? (
        <NameDialog
          initial={naming === 'new' ? '' : naming.name}
          title={t(naming === 'new' ? 'views.saveAs' : 'views.rename')}
          saving={save.isPending}
          onClose={() => setNaming(null)}
          onSave={(name) => save.mutate({ view: naming === 'new' ? null : naming, name })}
        />
      ) : null}
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t('views.deleteTitle', { name: active?.name ?? '' })}
        description={t('views.deleteBody')}
        confirmLabel={t('views.delete')}
        danger
        loading={remove.isPending}
        onConfirm={() => active && remove.mutate(active.id)}
      />
    </>
  );
}

function NameDialog({
  title,
  initial,
  saving,
  onClose,
  onSave,
}: {
  title: string;
  initial: string;
  saving: boolean;
  onClose: () => void;
  onSave: (name: string) => void;
}) {
  const t = useTranslations();
  const [name, setName] = useState(initial);
  return (
    <Dialog
      open
      size="sm"
      onOpenChange={(open) => !open && onClose()}
      title={title}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            type="submit"
            form="view-name"
            variant="primary"
            loading={saving}
            disabled={!name.trim()}
          >
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form
        id="view-name"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onSave(name.trim());
        }}
      >
        <Field label={t('common.name')} required>
          <Input autoFocus maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
      </form>
    </Dialog>
  );
}
