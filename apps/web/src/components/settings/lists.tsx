'use client';

import {
  CreateListValueSchema,
  LIST_GROUPS,
  LIST_KEYS,
  type ListKey,
  type ListValueDto,
} from '@crm/contracts';
import {
  Badge,
  Button,
  CategoryBadge,
  ConfirmDialog,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  IconButton,
  Input,
  Menu,
  MenuItem,
  MenuSeparator,
  PageHeader,
  Select,
  Switch,
  toast,
  type ColumnDef,
} from '@crm/ui';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Ellipsis, ListChecks, Pencil, Plus, Trash2 } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { useController, useForm } from 'react-hook-form';
import { LoadError } from '@/components/load-error';
import { api, ApiError } from '@/lib/client-api';
import { useErrors } from '@/lib/use-errors';
import { useLabel } from '@/lib/use-label';
import { ColorPicker } from './color-picker';

type Items = { items: ListValueDto[] };

export function ListsPage() {
  const t = useTranslations();
  const router = useRouter();
  const requested = useSearchParams().get('list');
  const list = LIST_KEYS.find((k) => k === requested) ?? LIST_GROUPS.customers[0];
  return (
    <>
      <PageHeader title={t('settings.lists')} description={t('lists.description')} />
      <Field label={t('lists.list')} className="mb-4 max-w-90">
        <Select
          value={list}
          onChange={(e) => router.replace(`/settings/lists?list=${e.target.value}`)}
        >
          {Object.entries(LIST_GROUPS).map(([group, keys]) => (
            <optgroup key={group} label={t(`lists.groups.${group}`)}>
              {keys.map((k) => (
                <option key={k} value={k}>
                  {t(`lists.names.${k}`)}
                </option>
              ))}
            </optgroup>
          ))}
        </Select>
      </Field>
      <ListEditor key={list} list={list} />
    </>
  );
}

function ListEditor({ list }: { list: ListKey }) {
  const t = useTranslations();
  const label = useLabel();
  const queryClient = useQueryClient();
  const { showError } = useErrors();
  const queryKey = useMemo(() => ['settings', 'lists', list], [list]);
  const query = useQuery({ queryKey, queryFn: () => api<Items>(`settings/lists/${list}`) });
  // 'new' abre el alta.
  const [editing, setEditing] = useState<ListValueDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState<ListValueDto | null>(null);
  const [replacing, setReplacing] = useState<ListValueDto | null>(null);
  const refresh = () =>
    Promise.all(
      [queryKey, ['lookups'], ['customers'], ['customer']].map((key) =>
        queryClient.invalidateQueries({ queryKey: key }),
      ),
    );

  const toggle = useMutation({
    mutationFn: (v: ListValueDto) =>
      api(`settings/lists/${list}/${v.id}`, {
        method: 'PATCH',
        body: { isActive: !v.isActive, version: v.version },
      }),
    onError: showError,
    onSettled: refresh,
  });
  const reorder = useMutation({
    mutationFn: (items: ListValueDto[]) =>
      api<Items>(`settings/lists/${list}/order`, {
        method: 'PUT',
        body: { ids: items.map((i) => i.id) },
      }),
    onMutate: (items) => queryClient.setQueryData<Items>(queryKey, { items }),
    onError: showError,
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: ({ id, replaceWith }: { id: string; replaceWith?: string }) =>
      api(`settings/lists/${list}/${id}${replaceWith ? `?replaceWith=${replaceWith}` : ''}`, {
        method: 'DELETE',
      }),
    onSuccess: () => {
      toast({ title: t('lists.deleted') });
      setDeleting(null);
      setReplacing(null);
    },
    onError: (error) => {
      // Con registros que lo usan, la API exige elegir un reemplazo.
      const inUse =
        error instanceof ApiError && error.problem?.fieldErrors?.some((f) => f.code === 'in_use');
      if (inUse) setReplacing(deleting);
      else showError(error);
      setDeleting(null);
    },
    onSettled: refresh,
  });

  const items = useMemo(() => query.data?.items ?? [], [query.data]);
  const { mutate: saveOrder, isPending: ordering } = reorder;
  const { mutate: toggleValue, isPending: toggling } = toggle;

  const columns = useMemo<ColumnDef<ListValueDto>[]>(() => {
    const move = (index: number, delta: number) => {
      const next = [...items];
      next.splice(index + delta, 0, ...next.splice(index, 1));
      saveOrder(next);
    };
    const all: ColumnDef<ListValueDto>[] = [
      {
        id: 'name',
        header: t('common.name'),
        meta: { label: t('common.name') },
        cell: ({ row: { original: v } }) => (
          <span className="inline-flex items-center gap-2">
            {v.color ? (
              <CategoryBadge color={v.color}>{label(v.label)}</CategoryBadge>
            ) : (
              label(v.label)
            )}
            {v.isSystem ? <Badge>{t('lists.system')}</Badge> : null}
          </span>
        ),
      },
      {
        id: 'en',
        header: t('common.nameEn'),
        meta: { label: t('common.nameEn') },
        cell: ({ row: { original: v } }) => <span className="text-ink-2">{v.label.en}</span>,
      },
      {
        id: 'active',
        header: t('common.active'),
        meta: { label: t('common.active') },
        cell: ({ row: { original: v } }) => (
          <Switch
            className="align-middle"
            aria-label={t('lists.toggle', { name: label(v.label) })}
            checked={v.isActive}
            disabled={toggling}
            onCheckedChange={() => toggleValue(v)}
          />
        ),
      },
      {
        id: 'order',
        header: t('lists.order'),
        meta: { label: t('lists.order') },
        cell: ({ row: { original: v, index } }) => (
          <span className="inline-flex">
            <IconButton
              icon={ArrowUp}
              size="sm"
              label={t('lists.moveUp', { name: label(v.label) })}
              disabled={index === 0 || ordering}
              onClick={() => move(index, -1)}
            />
            <IconButton
              icon={ArrowDown}
              size="sm"
              label={t('lists.moveDown', { name: label(v.label) })}
              disabled={index === items.length - 1 || ordering}
              onClick={() => move(index, 1)}
            />
          </span>
        ),
      },
      {
        id: 'actions',
        header: t('common.actions'),
        meta: { actions: true },
        cell: ({ row: { original: v } }) => (
          <Menu
            trigger={
              <IconButton
                icon={Ellipsis}
                size="sm"
                label={t('common.moreActions', { name: label(v.label) })}
                tooltip={false}
              />
            }
          >
            <MenuItem icon={Pencil} onSelect={() => setEditing(v)}>
              {t('common.edit')}
            </MenuItem>
            {v.isSystem ? null : (
              <>
                <MenuSeparator />
                <MenuItem icon={Trash2} danger onSelect={() => setDeleting(v)}>
                  {t('common.delete')}
                </MenuItem>
              </>
            )}
          </Menu>
        ),
      },
    ];
    // El orden lo define la organización: ordenar por columna lo haría confuso.
    return all.map((c) => ({ ...c, enableSorting: false }));
  }, [t, label, items, saveOrder, ordering, toggleValue, toggling]);

  const add = (
    <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>
      {t('lists.add')}
    </Button>
  );
  if (query.error) return <LoadError error={query.error} retry={query.refetch} />;
  return (
    <>
      {items.length > 0 ? <div className="mb-3 flex justify-end">{add}</div> : null}
      <DataTable
        caption={t(`lists.names.${list}`)}
        columns={columns}
        data={items}
        getRowId={(v) => v.id}
        loading={query.isPending}
        empty={
          <EmptyState
            icon={ListChecks}
            title={t('lists.empty')}
            description={t('lists.emptyBody')}
            actions={add}
          />
        }
      />
      {editing ? (
        <ListValueDialog
          list={list}
          value={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            void refresh();
            setEditing(null);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t('lists.deleteTitle', { name: deleting ? label(deleting.label) : '' })}
        description={t('lists.deleteBody')}
        confirmLabel={t('common.delete')}
        danger
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate({ id: deleting.id })}
      />
      {replacing ? (
        <ReplaceDialog
          value={replacing}
          options={items.filter((v) => v.id !== replacing.id && v.isActive)}
          saving={remove.isPending}
          onClose={() => setReplacing(null)}
          onReplace={(replaceWith) => remove.mutate({ id: replacing.id, replaceWith })}
        />
      ) : null}
    </>
  );
}

/** Un valor en uso se elimina pasando sus registros a otro. */
function ReplaceDialog({
  value,
  options,
  saving,
  onClose,
  onReplace,
}: {
  value: ListValueDto;
  options: ListValueDto[];
  saving: boolean;
  onClose: () => void;
  onReplace: (id: string) => void;
}) {
  const t = useTranslations();
  const label = useLabel();
  const [target, setTarget] = useState('');
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('lists.replaceTitle', { name: label(value.label) })}
      description={t('lists.replaceBody')}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant="danger"
            disabled={!target}
            loading={saving}
            onClick={() => onReplace(target)}
          >
            {t('lists.replaceAction')}
          </Button>
        </>
      }
    >
      <Field label={t('lists.replaceWith')} required>
        <Select value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="">{t('ui.select')}</option>
          {options.map((v) => (
            <option key={v.id} value={v.id}>
              {label(v.label)}
            </option>
          ))}
        </Select>
      </Field>
    </Dialog>
  );
}

function ListValueDialog({
  list,
  value,
  onClose,
  onSaved,
}: {
  list: ListKey;
  value: ListValueDto | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations();
  const { showError, fieldError } = useErrors();
  const { register, control, handleSubmit, formState } = useForm({
    resolver: zodResolver(CreateListValueSchema),
    defaultValues: {
      label: { es: value?.label.es ?? '', en: value?.label.en },
      color: value?.color ?? null,
    },
  });
  const { field: color } = useController({ control, name: 'color' });
  const save = useMutation({
    mutationFn: (body: object) =>
      value
        ? api(`settings/lists/${list}/${value.id}`, {
            method: 'PATCH',
            body: { ...body, version: value.version },
          })
        : api(`settings/lists/${list}`, { method: 'POST', body }),
    onSuccess: () => {
      toast({ title: t(value ? 'common.saved' : 'lists.added') });
      onSaved();
    },
    onError: showError,
  });
  const title = t(value ? 'lists.editTitle' : 'lists.add');
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={title}
      dirty={formState.isDirty && !save.isSuccess}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button type="submit" form="list-value" variant="primary" loading={save.isPending}>
            {t(value ? 'common.save' : 'lists.add')}
          </Button>
        </>
      }
    >
      <form
        id="list-value"
        noValidate
        className="flex flex-col gap-4"
        onSubmit={handleSubmit((v) => save.mutate(v))}
      >
        <Field label={t('common.nameEs')} required error={fieldError(formState.errors.label?.es)}>
          <Input autoFocus maxLength={120} {...register('label.es')} />
        </Field>
        <Field label={t('common.nameEn')} hint={t('common.nameEnHint')}>
          <Input
            maxLength={120}
            {...register('label.en', { setValueAs: (v?: string) => v?.trim() || undefined })}
          />
        </Field>
        <ColorPicker allowNone value={color.value ?? null} onChange={color.onChange} />
      </form>
    </Dialog>
  );
}
