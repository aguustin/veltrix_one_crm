'use client';

import {
  CreateActivityTemplateSchema,
  type ActivityPriority,
  type ActivityTemplateDto,
  type RichTextNode,
} from '@crm/contracts';
import {
  Button,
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
  RichTextEditor,
  Select,
  toast,
  type ColumnDef,
} from '@crm/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ClipboardList, Ellipsis, Pencil, Plus, Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { TypeIcon } from '@/components/activities/bits';
import { ACTIVITY_TYPES } from '@/components/activities/dialog';
import { ListSelect } from '@/components/customers/pickers';
import { LoadError } from '@/components/load-error';
import { useActivityTemplates } from '@/lib/activities';
import { api } from '@/lib/client-api';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';

const PRIORITIES: ActivityPriority[] = ['low', 'normal', 'high'];

export function ActivityTemplatesPage() {
  const t = useTranslations();
  const client = useQueryClient();
  const { showError } = useErrors();
  const templates = useActivityTemplates();
  const [editing, setEditing] = useState<ActivityTemplateDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState<ActivityTemplateDto | null>(null);
  const refresh = () => client.invalidateQueries({ queryKey: ['activity-templates'] });
  const remove = useMutation({
    mutationFn: (id: string) => api(`activity-templates/${id}`, { method: 'DELETE' }),
    onSuccess: () => toast({ title: t('templates.deleted') }),
    onError: showError,
    onSettled: () => {
      setDeleting(null);
      void refresh();
    },
  });

  const columns = useMemo<ColumnDef<ActivityTemplateDto>[]>(
    () => [
      {
        accessorKey: 'name',
        header: t('common.name'),
        meta: { label: t('common.name') },
        cell: ({ row: { original: x } }) => (
          <span className="inline-flex items-center gap-2">
            <TypeIcon type={x.type} />
            {x.name}
          </span>
        ),
      },
      {
        accessorKey: 'subject',
        header: t('activities.fields.subject'),
        meta: { label: t('activities.fields.subject') },
      },
      {
        id: 'due',
        accessorFn: (x) => x.defaultDueOffsetDays ?? -1,
        header: t('templates.due'),
        meta: { label: t('templates.due') },
        cell: ({ row: { original: x } }) =>
          x.defaultDueOffsetDays === null
            ? null
            : t('templates.dueIn', { count: x.defaultDueOffsetDays }),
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
      {t('templates.create')}
    </Button>
  );
  return (
    <>
      <PageHeader
        title={t('settings.templates')}
        description={t('templates.description')}
        actions={templates.data?.length ? add : null}
      />
      {templates.error ? (
        <LoadError error={templates.error} retry={templates.refetch} />
      ) : (
        <DataTable
          caption={t('settings.templates')}
          columns={columns}
          data={templates.data ?? []}
          getRowId={(x) => x.id}
          loading={templates.isPending}
          empty={
            <EmptyState
              icon={ClipboardList}
              title={t('templates.empty')}
              description={t('templates.emptyBody')}
              actions={add}
            />
          }
        />
      )}
      {editing ? (
        <TemplateDialog
          template={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={refresh}
        />
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t('templates.deleteTitle', { name: deleting?.name ?? '' })}
        description={t('templates.deleteBody')}
        confirmLabel={t('templates.deleteAction')}
        danger
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </>
  );
}

function TemplateDialog({
  template,
  onClose,
  onSaved,
}: {
  template: ActivityTemplateDto | null;
  onClose: () => void;
  onSaved: () => Promise<unknown>;
}) {
  const t = useTranslations();
  const { errorOf, check, fromApi } = useFormErrors();
  const [initial] = useState(() => ({
    name: template?.name ?? '',
    type: template?.type ?? ('task' as const),
    subject: template?.subject ?? '',
    description: template?.description ?? null,
    categoryId: template?.categoryId ?? null,
    priority: template?.priority ?? ('normal' as const),
    duration: String(template?.durationMinutes ?? ''),
    due: String(template?.defaultDueOffsetDays ?? ''),
    translations: (template?.translations ?? {}) as Partial<
      Record<'es' | 'en', { name: string; subject: string }>
    >,
  }));
  // E13: la traducción que se edita es la del otro idioma de la interfaz.
  const other = useLocale() === 'en' ? 'es' : 'en';
  const [draft, setDraft] = useState<
    Omit<typeof initial, 'type' | 'priority' | 'description' | 'translations'> & {
      translations: Partial<Record<'es' | 'en', { name: string; subject: string }>>;
      type: ActivityTemplateDto['type'];
      priority: ActivityPriority;
      description: RichTextNode | null;
    }
  >(initial);
  const set = (patch: Partial<typeof draft>) => setDraft((d) => ({ ...d, ...patch }));
  const save = useMutation({
    mutationFn: (body: object) =>
      template
        ? api(`activity-templates/${template.id}`, {
            method: 'PATCH',
            body: { ...body, version: template.version },
          })
        : api('activity-templates', { method: 'POST', body }),
    onSuccess: async () => {
      await onSaved();
      toast({ title: t(template ? 'common.saved' : 'templates.created') });
      onClose();
    },
    onError: fromApi,
  });
  const isTimed = draft.type === 'call' || draft.type === 'meeting';
  return (
    <Dialog
      open
      size="lg"
      onOpenChange={(open) => !open && onClose()}
      title={t(template ? 'templates.editTitle' : 'templates.create')}
      dirty={JSON.stringify(draft) !== JSON.stringify(initial) && !save.isSuccess}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button type="submit" form="template" variant="primary" loading={save.isPending}>
            {t(template ? 'common.save' : 'templates.create')}
          </Button>
        </>
      }
    >
      <form
        id="template"
        noValidate
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          const { duration, due, translations, ...rest } = draft;
          const tr = translations[other];
          const kept = Object.fromEntries(
            Object.entries(translations).filter(([k, v]) => k !== other && v),
          );
          const body = check(CreateActivityTemplateSchema, {
            ...rest,
            translations:
              tr && (tr.name.trim() || tr.subject.trim()) ? { ...kept, [other]: tr } : kept,
            durationMinutes: isTimed && duration ? Number(duration) : null,
            defaultDueOffsetDays: due ? Number(due) : null,
          });
          if (body) save.mutate(body);
        }}
      >
        <Field label={t('common.name')} required error={errorOf('name')}>
          <Input
            autoFocus
            maxLength={120}
            value={draft.name}
            onChange={(e) => set({ name: e.target.value })}
          />
        </Field>
        <Field label={t('activities.fields.type')}>
          <Select
            value={draft.type}
            onChange={(e) => set({ type: e.target.value as ActivityTemplateDto['type'] })}
          >
            {ACTIVITY_TYPES.map((x) => (
              <option key={x} value={x}>
                {t(`activities.types.${x}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label={t('activities.fields.subject')}
          required
          error={errorOf('subject')}
          className="sm:col-span-2"
        >
          <Input
            maxLength={300}
            value={draft.subject}
            onChange={(e) => set({ subject: e.target.value })}
          />
        </Field>
        <Field
          label={t('templates.translatedName', { language: t(`templates.languages.${other}`) })}
          hint={t('templates.translationHint')}
          error={errorOf(`translations.${other}.name`)}
        >
          <Input
            maxLength={120}
            value={draft.translations[other]?.name ?? ''}
            onChange={(e) =>
              set({
                translations: {
                  ...draft.translations,
                  [other]: {
                    subject: draft.translations[other]?.subject ?? '',
                    name: e.target.value,
                  },
                },
              })
            }
          />
        </Field>
        <Field
          label={t('templates.translatedSubject', { language: t(`templates.languages.${other}`) })}
          error={errorOf(`translations.${other}.subject`)}
        >
          <Input
            maxLength={300}
            value={draft.translations[other]?.subject ?? ''}
            onChange={(e) =>
              set({
                translations: {
                  ...draft.translations,
                  [other]: { name: draft.translations[other]?.name ?? '', subject: e.target.value },
                },
              })
            }
          />
        </Field>
        <Field
          label={t('templates.due')}
          hint={t('templates.dueHint')}
          error={errorOf('defaultDueOffsetDays')}
        >
          <Input
            type="number"
            min={0}
            max={365}
            value={draft.due}
            onChange={(e) => set({ due: e.target.value })}
          />
        </Field>
        {isTimed ? (
          <Field label={t('activities.fields.durationMinutes')} error={errorOf('durationMinutes')}>
            <Input
              type="number"
              min={1}
              value={draft.duration}
              onChange={(e) => set({ duration: e.target.value })}
            />
          </Field>
        ) : null}
        <Field label={t('activities.fields.priority')}>
          <Select
            value={draft.priority}
            onChange={(e) => set({ priority: e.target.value as ActivityPriority })}
          >
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {t(`activities.priorities.${p}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('activities.fields.categoryId')} error={errorOf('categoryId')}>
          <ListSelect
            list="activity_category"
            value={draft.categoryId}
            onChange={(categoryId) => set({ categoryId })}
          />
        </Field>
        <div className="flex flex-col gap-1 sm:col-span-2">
          <span className="text-sm font-medium">{t('activities.fields.description')}</span>
          <RichTextEditor
            label={t('activities.fields.description')}
            {...(initial.description ? { initial: initial.description } : {})}
            onChange={(doc, isEmpty) =>
              set({ description: isEmpty ? null : (doc as RichTextNode) })
            }
          />
        </div>
      </form>
    </Dialog>
  );
}
