'use client';

import { CreateTagSchema, type CategoryColor, type TagUsageDto } from '@crm/contracts';
import {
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
  toast,
  type ColumnDef,
} from '@crm/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ellipsis, Pencil, Plus, Tag, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { api } from '@/lib/client-api';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { ColorPicker } from './color-picker';

export function TagsPage() {
  const t = useTranslations();
  const client = useQueryClient();
  const { showError } = useErrors();
  const tags = useQuery({
    queryKey: ['settings', 'tags'],
    queryFn: () => api<{ items: TagUsageDto[] }>('settings/tags'),
    select: (d) => d.items,
  });
  const [editing, setEditing] = useState<TagUsageDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState<TagUsageDto | null>(null);
  const refresh = () =>
    Promise.all(
      [['settings', 'tags'], ['lookups'], ['customers'], ['customer']].map((queryKey) =>
        client.invalidateQueries({ queryKey }),
      ),
    );
  const remove = useMutation({
    mutationFn: (id: string) => api(`settings/tags/${id}`, { method: 'DELETE' }),
    onSuccess: () => toast({ title: t('tags.deleted') }),
    onError: showError,
    onSettled: () => {
      setDeleting(null);
      void refresh();
    },
  });

  const columns = useMemo<ColumnDef<TagUsageDto>[]>(
    () => [
      {
        accessorKey: 'name',
        header: t('common.name'),
        meta: { label: t('common.name') },
        cell: ({ row: { original: x } }) => <CategoryBadge color={x.color}>{x.name}</CategoryBadge>,
      },
      {
        accessorKey: 'usage',
        header: t('tags.usage'),
        meta: { label: t('tags.usage'), align: 'right' },
      },
      {
        id: 'actions',
        header: t('common.actions'),
        enableSorting: false,
        meta: { actions: true },
        cell: ({ row: { original: x } }) => (
          <Menu
            trigger={
              <IconButton
                icon={Ellipsis}
                size="sm"
                label={t('common.moreActions', { name: x.name })}
                tooltip={false}
              />
            }
          >
            <MenuItem icon={Pencil} onSelect={() => setEditing(x)}>
              {t('common.edit')}
            </MenuItem>
            <MenuSeparator />
            <MenuItem icon={Trash2} danger onSelect={() => setDeleting(x)}>
              {t('common.delete')}
            </MenuItem>
          </Menu>
        ),
      },
    ],
    [t],
  );
  const add = (
    <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>
      {t('tags.create')}
    </Button>
  );
  return (
    <>
      <PageHeader
        title={t('settings.tags')}
        description={t('tags.description')}
        actions={tags.data?.length ? add : null}
      />
      {tags.error ? (
        <LoadError error={tags.error} retry={tags.refetch} />
      ) : (
        <DataTable
          caption={t('settings.tags')}
          columns={columns}
          data={tags.data ?? []}
          getRowId={(x) => x.id}
          loading={tags.isPending}
          empty={
            <EmptyState
              icon={Tag}
              title={t('tags.empty')}
              description={t('tags.emptyBody')}
              actions={add}
            />
          }
        />
      )}
      {editing ? (
        <TagDialog
          tag={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={refresh}
        />
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t('tags.deleteTitle', { name: deleting?.name ?? '' })}
        description={t('tags.deleteBody', { count: deleting?.usage ?? 0 })}
        confirmLabel={t('tags.deleteAction')}
        danger
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </>
  );
}

function TagDialog({
  tag,
  onClose,
  onSaved,
}: {
  tag: TagUsageDto | null;
  onClose: () => void;
  onSaved: () => Promise<unknown>;
}) {
  const t = useTranslations();
  const { errorOf, check, fromApi } = useFormErrors();
  const [name, setName] = useState(tag?.name ?? '');
  const [color, setColor] = useState<CategoryColor>(tag?.color ?? 'gray');
  const save = useMutation({
    mutationFn: (body: object) =>
      tag
        ? api(`settings/tags/${tag.id}`, {
            method: 'PATCH',
            body: { ...body, version: tag.version },
          })
        : api('settings/tags', { method: 'POST', body }),
    onSuccess: async () => {
      await onSaved();
      toast({ title: t(tag ? 'common.saved' : 'tags.created') });
      onClose();
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t(tag ? 'tags.editTitle' : 'tags.create')}
      dirty={(name !== (tag?.name ?? '') || color !== (tag?.color ?? 'gray')) && !save.isSuccess}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button type="submit" form="tag" variant="primary" loading={save.isPending}>
            {t(tag ? 'common.save' : 'tags.create')}
          </Button>
        </>
      }
    >
      <form
        id="tag"
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          const body = check(CreateTagSchema, { name, color });
          if (body) save.mutate(body);
        }}
      >
        <Field label={t('common.name')} required error={errorOf('name')}>
          <Input autoFocus maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <ColorPicker value={color} onChange={(c) => c && setColor(c)} />
      </form>
    </Dialog>
  );
}
