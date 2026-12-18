'use client';

import {
  CreateLeadStatusSchema,
  type CategoryColor,
  type LeadStatusCategory,
  type LeadStatusDto,
} from '@crm/contracts';
import {
  Badge,
  Button,
  CategoryBadge,
  Dialog,
  Field,
  IconButton,
  Input,
  Menu,
  MenuItem,
  PageHeader,
  Segmented,
  Skeleton,
  toast,
  type Category,
} from '@crm/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  Archive,
  ArchiveRestore,
  Ellipsis,
  Pencil,
  Plus,
  Star,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { LoadError } from '@/components/load-error';
import { api } from '@/lib/client-api';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { useLabel } from '@/lib/use-label';
import { ColorPicker } from './color-picker';

type Items = { items: LeadStatusDto[] };
const CATEGORIES: LeadStatusCategory[] = ['open', 'qualified', 'converted', 'disqualified'];

/**
 * Ciclo de vida de los leads: estados abiertos y de calificado, en orden. Convertido y descartado
 * son únicos y se alcanzan con su acción; se pueden renombrar.
 */
export function LeadStatusesPage() {
  const t = useTranslations();
  const label = useLabel();
  const client = useQueryClient();
  const { showError } = useErrors();
  const statuses = useQuery({
    queryKey: ['settings', 'lead-statuses'],
    queryFn: () => api<Items>('settings/lead-statuses'),
    select: (d) => d.items,
  });
  const [editing, setEditing] = useState<LeadStatusDto | LeadStatusCategory | null>(null);
  const refresh = () =>
    Promise.all(
      [['settings', 'lead-statuses'], ['lookups'], ['leads']].map((queryKey) =>
        client.invalidateQueries({ queryKey }),
      ),
    );
  const update = useMutation({
    mutationFn: ({ id, ...body }: { id: string; version: number } & Record<string, unknown>) =>
      api(`settings/lead-statuses/${id}`, { method: 'PATCH', body }),
    onSuccess: () => toast({ title: t('leadStatuses.saved') }),
    onError: showError,
    onSettled: refresh,
  });
  const reorder = useMutation({
    mutationFn: (ids: string[]) =>
      api('settings/lead-statuses/reorder', { method: 'POST', body: { ids } }),
    onError: showError,
    onSettled: refresh,
  });

  const items = statuses.data ?? [];
  const move = (status: LeadStatusDto, delta: -1 | 1) => {
    const group = items.filter((s) => s.category === status.category);
    const i = group.findIndex((s) => s.id === status.id);
    const j = i + delta;
    if (j < 0 || j >= group.length) return;
    const next = [...group];
    [next[i], next[j]] = [next[j]!, next[i]!];
    const ids = CATEGORIES.flatMap((c) =>
      c === status.category
        ? next.map((s) => s.id)
        : items.filter((s) => s.category === c).map((s) => s.id),
    );
    reorder.mutate(ids);
  };

  return (
    <>
      <PageHeader title={t('settings.leadStatuses')} description={t('leadStatuses.description')} />
      {statuses.error ? (
        <LoadError error={statuses.error} retry={statuses.refetch} />
      ) : statuses.isPending ? (
        <Skeleton className="h-64" />
      ) : (
        <div className="flex max-w-3xl flex-col gap-6">
          {CATEGORIES.map((category) => {
            const group = items.filter((s) => s.category === category);
            const manual = category === 'open' || category === 'qualified';
            return (
              <section key={category} aria-labelledby={`cat-${category}`}>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h2 id={`cat-${category}`} className="text-sm font-semibold">
                    {t(`leadStatuses.categories.${category}`)}
                  </h2>
                  {manual ? (
                    <Button
                      size="sm"
                      variant="tertiary"
                      icon={Plus}
                      onClick={() => setEditing(category)}
                    >
                      {t('leadStatuses.add')}
                    </Button>
                  ) : null}
                </div>
                <ul className="border-line-strong divide-line divide-y rounded-md border">
                  {group.map((s, i) => (
                    <li key={s.id} className="flex items-center gap-3 px-3 py-2">
                      <CategoryBadge color={(s.color ?? 'gray') as Category}>
                        {label(s.name)}
                      </CategoryBadge>
                      {s.isDefault ? (
                        <Badge tone="accent">{t('leadStatuses.default')}</Badge>
                      ) : null}
                      {s.isArchived ? <Badge>{t('leadStatuses.archived')}</Badge> : null}
                      <span className="flex-1" />
                      {manual ? (
                        <>
                          <IconButton
                            icon={ArrowUp}
                            size="sm"
                            label={t('leadStatuses.up', { name: label(s.name) })}
                            disabled={i === 0 || reorder.isPending}
                            onClick={() => move(s, -1)}
                          />
                          <IconButton
                            icon={ArrowDown}
                            size="sm"
                            label={t('leadStatuses.down', { name: label(s.name) })}
                            disabled={i === group.length - 1 || reorder.isPending}
                            onClick={() => move(s, 1)}
                          />
                        </>
                      ) : null}
                      <Menu trigger={<IconButton icon={Ellipsis} size="sm" label={t('ui.more')} />}>
                        <MenuItem icon={Pencil} onSelect={() => setEditing(s)}>
                          {t('common.edit')}
                        </MenuItem>
                        {category === 'open' && !s.isDefault && !s.isArchived ? (
                          <MenuItem
                            icon={Star}
                            onSelect={() =>
                              update.mutate({ id: s.id, version: s.version, isDefault: true })
                            }
                          >
                            {t('leadStatuses.makeDefault')}
                          </MenuItem>
                        ) : null}
                        {manual && !s.isDefault ? (
                          <MenuItem
                            icon={s.isArchived ? ArchiveRestore : Archive}
                            onSelect={() =>
                              update.mutate({
                                id: s.id,
                                version: s.version,
                                isArchived: !s.isArchived,
                              })
                            }
                          >
                            {t(s.isArchived ? 'leadStatuses.unarchive' : 'leadStatuses.archive')}
                          </MenuItem>
                        ) : null}
                      </Menu>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
      {editing ? (
        <StatusDialog
          status={typeof editing === 'string' ? null : editing}
          category={typeof editing === 'string' ? editing : editing.category}
          onClose={() => setEditing(null)}
          onSaved={refresh}
        />
      ) : null}
    </>
  );
}

function StatusDialog({
  status,
  category,
  onClose,
  onSaved,
}: {
  status: LeadStatusDto | null;
  category: LeadStatusCategory;
  onClose: () => void;
  onSaved: () => Promise<unknown>;
}) {
  const t = useTranslations();
  const errors = useFormErrors();
  const [es, setEs] = useState(status?.name.es ?? '');
  const [en, setEn] = useState(status?.name.en ?? '');
  const [color, setColor] = useState<CategoryColor | null>(status?.color ?? 'blue');
  const [kind, setKind] = useState<'open' | 'qualified'>(
    category === 'qualified' ? 'qualified' : 'open',
  );
  const name = { es: es.trim(), ...(en.trim() ? { en: en.trim() } : {}) };
  const save = useMutation({
    mutationFn: () =>
      status
        ? api(`settings/lead-statuses/${status.id}`, {
            method: 'PATCH',
            body: { name, color, version: status.version },
          })
        : api('settings/lead-statuses', { method: 'POST', body: { name, category: kind, color } }),
    onSuccess: async () => {
      toast({ title: t('leadStatuses.saved') });
      await onSaved();
      onClose();
    },
    onError: errors.fromApi,
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t(status ? 'leadStatuses.editTitle' : 'leadStatuses.newTitle')}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant="primary"
            loading={save.isPending}
            onClick={() => {
              if (status || errors.check(CreateLeadStatusSchema, { name, category: kind, color }))
                save.mutate();
            }}
          >
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {!status ? (
          <Field label={t('leadStatuses.category')}>
            <Segmented
              label={t('leadStatuses.category')}
              value={kind}
              onChange={setKind}
              options={(['open', 'qualified'] as const).map((c) => ({
                value: c,
                label: t(`leadStatuses.categories.${c}`),
              }))}
            />
          </Field>
        ) : null}
        <Field label={t('leadStatuses.nameEs')} required error={errors.errorOf('name.es')}>
          <Input autoFocus maxLength={80} value={es} onChange={(e) => setEs(e.target.value)} />
        </Field>
        <Field label={t('leadStatuses.nameEn')} error={errors.errorOf('name.en')}>
          <Input maxLength={80} value={en} onChange={(e) => setEn(e.target.value)} />
        </Field>
        <Field label={t('leadStatuses.color')}>
          <ColorPicker value={color} onChange={setColor} allowNone />
        </Field>
      </div>
    </Dialog>
  );
}
