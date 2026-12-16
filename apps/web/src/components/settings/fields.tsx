'use client';

import {
  COMPATIBLE_FIELD_TYPES,
  CreateCustomFieldSchema,
  FieldEntity,
  FieldType,
  UpdateCustomFieldSchema,
  type CustomFieldDto,
} from '@crm/contracts';
import {
  Badge,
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
  Segmented,
  Select,
  Switch,
  toast,
  type ColumnDef,
} from '@crm/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  Ellipsis,
  Pencil,
  Plus,
  TextCursorInput,
  Trash2,
  X,
} from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { CustomFieldInput } from '@/components/customers/custom-fields';
import { LoadError } from '@/components/load-error';
import { api } from '@/lib/client-api';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { useLabel } from '@/lib/use-label';

type Items = { items: CustomFieldDto[] };

export function FieldsPage() {
  const t = useTranslations();
  const router = useRouter();
  const requested = useSearchParams().get('entity');
  const entity = FieldEntity.options.find((e) => e === requested) ?? 'company';
  return (
    <>
      <PageHeader title={t('settings.fields')} description={t('fields.description')} />
      <div className="mb-4">
        <Segmented
          label={t('fields.entity')}
          value={entity}
          onChange={(v) => router.replace(`/settings/fields?entity=${v}`)}
          options={FieldEntity.options.map((e) => ({
            value: e,
            label: t(`fields.entities.${e}`),
          }))}
        />
      </div>
      <FieldList key={entity} entity={entity} />
    </>
  );
}

function FieldList({ entity }: { entity: FieldEntity }) {
  const t = useTranslations();
  const label = useLabel();
  const client = useQueryClient();
  const { showError } = useErrors();
  const queryKey = useMemo(() => ['settings', 'fields', entity], [entity]);
  const fields = useQuery({
    queryKey,
    queryFn: () => api<Items>(`settings/fields/${entity}`),
  });
  const [editing, setEditing] = useState<CustomFieldDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState<CustomFieldDto | null>(null);
  const refresh = () =>
    Promise.all(
      [queryKey, ['lookups'], ['customers'], ['customer']].map((key) =>
        client.invalidateQueries({ queryKey: key }),
      ),
    );

  const { mutate: saveOrder, isPending: ordering } = useMutation({
    mutationFn: (items: CustomFieldDto[]) =>
      api<Items>(`settings/fields/${entity}/order`, {
        method: 'PUT',
        body: { ids: items.map((i) => i.id) },
      }),
    onMutate: (items) => client.setQueryData<Items>(queryKey, { items }),
    onError: showError,
    onSettled: refresh,
  });
  const { mutate: archive } = useMutation({
    mutationFn: (f: CustomFieldDto) =>
      api(`settings/fields/${entity}/${f.id}`, {
        method: 'PATCH',
        body: { archived: !f.archived, version: f.version },
      }),
    onSuccess: (_, f) => toast({ title: t(f.archived ? 'fields.unarchived' : 'fields.archived') }),
    onError: showError,
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`settings/fields/${entity}/${id}`, { method: 'DELETE' }),
    onSuccess: () => toast({ title: t('fields.deleted') }),
    onError: showError,
    onSettled: () => {
      setDeleting(null);
      void refresh();
    },
  });

  const items = useMemo(() => fields.data?.items ?? [], [fields.data]);
  const columns = useMemo<ColumnDef<CustomFieldDto>[]>(() => {
    const move = (index: number, delta: number) => {
      const next = [...items];
      next.splice(index + delta, 0, ...next.splice(index, 1));
      saveOrder(next);
    };
    const all: ColumnDef<CustomFieldDto>[] = [
      {
        id: 'name',
        header: t('common.name'),
        meta: { label: t('common.name') },
        cell: ({ row: { original: f } }) => (
          <span className="inline-flex items-center gap-2">
            {label(f.label)}
            {f.archived ? <Badge>{t('fields.archivedBadge')}</Badge> : null}
          </span>
        ),
      },
      {
        id: 'type',
        header: t('fields.type'),
        meta: { label: t('fields.type') },
        cell: ({ row: { original: f } }) => t(`fields.types.${f.fieldType}`),
      },
      {
        id: 'options',
        header: t('fields.rules'),
        meta: { label: t('fields.rules') },
        cell: ({ row: { original: f } }) => (
          <span className="inline-flex flex-wrap gap-1">
            {f.isRequired ? <Badge tone="accent">{t('fields.isRequired')}</Badge> : null}
            {f.isSensitive ? <Badge tone="warn">{t('fields.isSensitive')}</Badge> : null}
            {f.showInQuickCreate ? <Badge>{t('fields.showInQuickCreate')}</Badge> : null}
          </span>
        ),
      },
      {
        id: 'order',
        header: t('lists.order'),
        meta: { label: t('lists.order') },
        cell: ({ row: { original: f, index } }) => (
          <span className="inline-flex">
            <IconButton
              icon={ArrowUp}
              size="sm"
              label={t('lists.moveUp', { name: label(f.label) })}
              disabled={index === 0 || ordering}
              onClick={() => move(index, -1)}
            />
            <IconButton
              icon={ArrowDown}
              size="sm"
              label={t('lists.moveDown', { name: label(f.label) })}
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
        cell: ({ row: { original: f } }) => (
          <Menu
            trigger={
              <IconButton
                icon={Ellipsis}
                size="sm"
                label={t('common.moreActions', { name: label(f.label) })}
                tooltip={false}
              />
            }
          >
            <MenuItem icon={Pencil} onSelect={() => setEditing(f)}>
              {t('common.edit')}
            </MenuItem>
            <MenuItem icon={f.archived ? ArchiveRestore : Archive} onSelect={() => archive(f)}>
              {t(f.archived ? 'fields.unarchive' : 'fields.archive')}
            </MenuItem>
            <MenuSeparator />
            <MenuItem icon={Trash2} danger onSelect={() => setDeleting(f)}>
              {t('common.delete')}
            </MenuItem>
          </Menu>
        ),
      },
    ];
    // El orden lo define la organización y es el de los formularios.
    return all.map((c) => ({ ...c, enableSorting: false }));
  }, [t, label, items, saveOrder, ordering, archive]);

  const add = (
    <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>
      {t('fields.create')}
    </Button>
  );
  if (fields.error) return <LoadError error={fields.error} retry={fields.refetch} />;
  return (
    <>
      {items.length > 0 ? <div className="mb-3 flex justify-end">{add}</div> : null}
      <DataTable
        caption={t('settings.fields')}
        columns={columns}
        data={items}
        getRowId={(f) => f.id}
        loading={fields.isPending}
        empty={
          <EmptyState
            icon={TextCursorInput}
            title={t('fields.empty')}
            description={t('fields.emptyBody')}
            actions={add}
          />
        }
      />
      {editing ? (
        <FieldDialog
          entity={entity}
          field={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={refresh}
        />
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t('fields.deleteTitle', { name: deleting ? label(deleting.label) : '' })}
        description={t('fields.deleteBody')}
        confirmLabel={t('fields.deleteAction')}
        danger
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </>
  );
}

const FLAGS = [
  'isRequired',
  'showInQuickCreate',
  'isSearchable',
  'isFilterable',
  'isSensitive',
] as const;
const WITH_OPTIONS: FieldType[] = ['select', 'multiselect'];
const optionId = () => crypto.randomUUID().slice(0, 8);

function FieldDialog({
  entity,
  field,
  onClose,
  onSaved,
}: {
  entity: FieldEntity;
  field: CustomFieldDto | null;
  onClose: () => void;
  onSaved: () => Promise<unknown>;
}) {
  const t = useTranslations();
  const { errorOf, errors, check, fromApi } = useFormErrors();
  const initial = {
    es: field?.label.es ?? '',
    en: field?.label.en ?? '',
    helpEs: field?.help?.es ?? '',
    helpEn: field?.help?.en ?? '',
    fieldType: (field?.fieldType ?? 'text') as FieldType,
    options: field?.options ?? [],
    defaultValue: field?.defaultValue ?? null,
    isRequired: field?.isRequired ?? false,
    isSensitive: field?.isSensitive ?? false,
    isSearchable: field?.isSearchable ?? false,
    isFilterable: field?.isFilterable ?? true,
    showInQuickCreate: field?.showInQuickCreate ?? false,
  };
  const [draft, setDraft] = useState(initial);
  const set = (patch: Partial<typeof draft>) => setDraft((d) => ({ ...d, ...patch }));
  const types = field
    ? [field.fieldType, ...(COMPATIBLE_FIELD_TYPES[field.fieldType] ?? [])]
    : FieldType.options;
  const hasOptions = WITH_OPTIONS.includes(draft.fieldType);

  const save = useMutation({
    mutationFn: (body: object) =>
      field
        ? api(`settings/fields/${entity}/${field.id}`, { method: 'PATCH', body })
        : api(`settings/fields/${entity}`, { method: 'POST', body }),
    onSuccess: async () => {
      await onSaved();
      toast({ title: t(field ? 'common.saved' : 'fields.created') });
      onClose();
    },
    onError: fromApi,
  });
  const submit = () => {
    const { es, en, helpEs, helpEn, options, ...rest } = draft;
    const value = {
      ...rest,
      label: { es, ...(en.trim() ? { en } : {}) },
      help: helpEs.trim() ? { es: helpEs, ...(helpEn.trim() ? { en: helpEn } : {}) } : null,
      options: hasOptions
        ? options
            .filter((o) => o.label.es.trim())
            .map((o) => ({
              ...o,
              label: { es: o.label.es, ...(o.label.en?.trim() ? { en: o.label.en } : {}) },
            }))
        : [],
    };
    const body = field
      ? check(UpdateCustomFieldSchema, { ...value, version: field.version })
      : check(CreateCustomFieldSchema, value);
    if (body) save.mutate(body);
  };
  const optionError = Object.keys(errors).find((p) => p.startsWith('options'));
  const preview: CustomFieldDto = {
    ...(field ?? {
      id: '',
      entityType: entity,
      key: '',
      sort: 0,
      archived: false,
      version: 1,
    }),
    label: { es: draft.es },
    help: null,
    fieldType: draft.fieldType,
    options: draft.options.filter((o) => o.label.es.trim()),
    defaultValue: null,
    isRequired: false,
    isSensitive: false,
    isSearchable: false,
    isFilterable: false,
    showInQuickCreate: false,
  };

  return (
    <Dialog
      open
      size="lg"
      onOpenChange={(open) => !open && onClose()}
      title={t(field ? 'fields.editTitle' : 'fields.create')}
      dirty={JSON.stringify(draft) !== JSON.stringify(initial) && !save.isSuccess}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button type="submit" form="custom-field" variant="primary" loading={save.isPending}>
            {t(field ? 'common.save' : 'fields.create')}
          </Button>
        </>
      }
    >
      <form
        id="custom-field"
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t('common.nameEs')}
            required
            error={errorOf('label.es') ?? errorOf('label')}
          >
            <Input
              autoFocus
              maxLength={120}
              value={draft.es}
              onChange={(e) => set({ es: e.target.value })}
            />
          </Field>
          <Field label={t('common.nameEn')} hint={t('common.nameEnHint')}>
            <Input maxLength={120} value={draft.en} onChange={(e) => set({ en: e.target.value })} />
          </Field>
        </div>
        <Field
          label={t('fields.type')}
          hint={field ? t('fields.typeHint') : undefined}
          error={errorOf('fieldType')}
        >
          <Select
            value={draft.fieldType}
            disabled={types.length === 1}
            onChange={(e) => set({ fieldType: e.target.value as FieldType, defaultValue: null })}
          >
            {types.map((x) => (
              <option key={x} value={x}>
                {t(`fields.types.${x}`)}
              </option>
            ))}
          </Select>
        </Field>
        {hasOptions ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">{t('fields.options')}</legend>
            {draft.options.map((o, i) => {
              const change = (patch: Partial<typeof o>) =>
                set({
                  options: draft.options.map((x) => (x.id === o.id ? { ...x, ...patch } : x)),
                });
              const saved = field?.options.some((x) => x.id === o.id);
              return (
                <div key={o.id} className="flex items-center gap-2">
                  <Input
                    aria-label={t('fields.optionEs', { number: i + 1 })}
                    placeholder={t('common.nameEs')}
                    value={o.label.es}
                    onChange={(e) => change({ label: { ...o.label, es: e.target.value } })}
                  />
                  <Input
                    aria-label={t('fields.optionEn', { number: i + 1 })}
                    placeholder={t('common.nameEn')}
                    value={o.label.en ?? ''}
                    onChange={(e) => change({ label: { ...o.label, en: e.target.value } })}
                  />
                  {saved ? (
                    // Una opción ya guardada puede estar en uso: se desactiva, no se borra.
                    <Switch
                      aria-label={t('lists.toggle', { name: o.label.es })}
                      checked={o.isActive}
                      onCheckedChange={(isActive) => change({ isActive })}
                    />
                  ) : (
                    <IconButton
                      icon={X}
                      label={t('fields.removeOption', { number: i + 1 })}
                      onClick={() => set({ options: draft.options.filter((x) => x.id !== o.id) })}
                    />
                  )}
                </div>
              );
            })}
            {optionError ? (
              <p role="alert" className="text-danger text-xs">
                {errorOf(optionError)}
              </p>
            ) : null}
            <div>
              <Button
                size="sm"
                icon={Plus}
                onClick={() =>
                  set({
                    options: [
                      ...draft.options,
                      { id: optionId(), label: { es: '' }, isActive: true },
                    ],
                  })
                }
              >
                {t('fields.addOption')}
              </Button>
            </div>
          </fieldset>
        ) : null}
        <Field label={t('fields.defaultValue')} error={errorOf('defaultValue')}>
          <CustomFieldInput
            field={preview}
            value={draft.defaultValue}
            onChange={(defaultValue) =>
              set({ defaultValue: defaultValue as typeof draft.defaultValue })
            }
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('fields.helpEs')}>
            <Input value={draft.helpEs} onChange={(e) => set({ helpEs: e.target.value })} />
          </Field>
          <Field label={t('fields.helpEn')}>
            <Input value={draft.helpEn} onChange={(e) => set({ helpEn: e.target.value })} />
          </Field>
        </div>
        <ul className="flex flex-col gap-3">
          {FLAGS.map((flag) => (
            <li key={flag}>
              <label className="flex items-start gap-3 text-sm">
                <Switch
                  className="mt-0.5"
                  checked={draft[flag]}
                  onCheckedChange={(v) => set({ [flag]: v })}
                />
                <span>
                  <span className="block font-medium">{t(`fields.${flag}`)}</span>
                  <span className="text-ink-3 block text-xs">{t(`fields.${flag}Hint`)}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      </form>
    </Dialog>
  );
}
