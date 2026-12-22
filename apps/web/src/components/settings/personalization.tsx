'use client';

import {
  REQUIRABLE_FIELDS,
  type FieldRequirementDto,
  type FormEntity,
  type FormLayoutDto,
  type RequirementCondition,
  type RequirementEntity,
  type SavedViewDto,
  type SectorTemplate,
  type ViewEntity,
  type ViewRoleDefault,
} from '@crm/contracts';
import {
  Badge,
  Button,
  Card,
  cn,
  ConfirmDialog,
  EmptyState,
  Field,
  IconButton,
  Input,
  MultiSelect,
  PageHeader,
  Select,
  Skeleton,
  toast,
} from '@crm/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Bookmark, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { useCustomFields } from '@/components/customers/custom-fields';
import { defaultSections, useFormLayout } from '@/components/form-layout';
import { LoadError } from '@/components/load-error';
import { DEAL_TYPES } from '@/components/opportunities/bits';
import { Preview } from '@/components/onboarding/wizard';
import { api } from '@/lib/client-api';
import { useLookups } from '@/lib/customers';
import { useApplyTemplate, useOnboarding, useSectorTemplates } from '@/lib/onboarding';
import { useRoles } from '@/lib/queries';
import { customRef, useRequirements } from '@/lib/requirements';
import { useErrors } from '@/lib/use-errors';
import { useLabel } from '@/lib/use-label';

/** Nombre de un campo nativo en la entidad dada. */
function useFieldName() {
  const t = useTranslations();
  return (entity: FormEntity | RequirementEntity, field: string): string => {
    const ns =
      entity === 'lead' ? 'leads' : entity === 'opportunity' ? 'opportunities' : 'customers';
    const alias: Record<string, string> = {
      primaryContactId: 'primaryContact',
      tags: 'tags',
      team: 'team',
    };
    const key = alias[field] ?? field;
    for (const group of ['fields', 'columns']) {
      if (t.has(`${ns}.${group}.${key}`)) return t(`${ns}.${group}.${key}`);
    }
    return field;
  };
}

// ── Campos obligatorios ────────────────────────────────────────
export function RequirementsPage() {
  const t = useTranslations('personalization.requirements');
  const label = useLabel();
  const rules = useRequirements();
  const { data: lookups } = useLookups();

  if (rules.error) return <LoadError error={rules.error} retry={rules.refetch} />;
  if (!rules.data || !lookups) return <Skeleton className="h-60" />;

  const fieldsOf = (entity: RequirementEntity, condition: RequirementCondition, value: string) =>
    rules.data.find((r) => r.entity === entity && r.condition === condition && r.value === value)
      ?.fields ?? [];
  const row = (
    entity: RequirementEntity,
    condition: RequirementCondition,
    value: string,
    name: string,
  ) => (
    <RequirementRow
      key={`${condition}:${value}`}
      entity={entity}
      condition={condition}
      value={value}
      name={name}
      fields={fieldsOf(entity, condition, value)}
    />
  );

  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <div className="flex flex-col gap-4">
        <Card title={t('leadStatuses')} description={t('leadStatusesHint')}>
          <dl className="flex flex-col gap-3">
            {lookups.leadStatuses
              .filter((s) => !s.isArchived)
              .map((s) => row('lead', 'lead_status', s.id, label(s.name)))}
          </dl>
        </Card>
        {lookups.pipelines
          .filter((p) => !p.isArchived)
          .map((p) => (
            <Card
              key={p.id}
              title={t('stages', { pipeline: label(p.name) })}
              description={t('stagesHint')}
            >
              <dl className="flex flex-col gap-3">
                {p.stages
                  .filter((s) => !s.isArchived)
                  .map((s) => row('opportunity', 'stage', s.id, label(s.name)))}
              </dl>
            </Card>
          ))}
        <Card title={t('dealTypes')} description={t('dealTypesHint')}>
          <dl className="flex flex-col gap-3">
            {DEAL_TYPES.map((d) => row('opportunity', 'deal_type', d, t(`dealType.${d}`)))}
          </dl>
        </Card>
      </div>
    </>
  );
}

function RequirementRow({
  entity,
  condition,
  value,
  name,
  fields,
}: {
  entity: RequirementEntity;
  condition: RequirementCondition;
  value: string;
  name: string;
  fields: string[];
}) {
  const t = useTranslations('personalization.requirements');
  const label = useLabel();
  const fieldName = useFieldName();
  const client = useQueryClient();
  const { showError } = useErrors();
  const custom = useCustomFields(entity).filter((f) => !f.isSensitive);
  const [current, setCurrent] = useState(fields);
  useEffect(() => setCurrent(fields), [fields]);
  const save = useMutation({
    mutationFn: (next: string[]) =>
      api<FieldRequirementDto>('settings/requirements', {
        method: 'PUT',
        body: { entity, condition, value, fields: next },
      }),
    onSuccess: () => toast({ title: t('saved') }),
    onError: (error) => {
      setCurrent(fields);
      showError(error);
    },
    onSettled: () => client.invalidateQueries({ queryKey: ['requirements'] }),
  });
  const options = [
    ...REQUIRABLE_FIELDS[entity].map((f) => ({ value: f, label: fieldName(entity, f) })),
    ...custom.map((f) => ({ value: customRef(f.key), label: label(f.label) })),
  ];
  return (
    <div className="grid items-center gap-2 sm:grid-cols-[12rem_minmax(0,1fr)]">
      <dt className="text-sm font-medium">{name}</dt>
      <dd>
        <MultiSelect
          aria-label={t('fieldsFor', { name })}
          placeholder={t('none')}
          options={options}
          value={current}
          disabled={save.isPending}
          onChange={(next) => {
            setCurrent(next);
            save.mutate(next);
          }}
        />
      </dd>
    </div>
  );
}

// ── Formularios ────────────────────────────────────────────────
type Section = FormLayoutDto['sections'][number];
const FORM_ENTITIES: FormEntity[] = ['company', 'person', 'lead', 'opportunity'];

export function FormsPage() {
  const t = useTranslations('personalization.forms');
  const [entity, setEntity] = useState<FormEntity>('company');
  const [variant, setVariant] = useState('');
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <div className="mb-4 flex flex-wrap gap-3">
        <Field label={t('entity')}>
          <Select
            value={entity}
            onChange={(e) => {
              setEntity(e.target.value as FormEntity);
              setVariant('');
            }}
          >
            {FORM_ENTITIES.map((x) => (
              <option key={x} value={x}>
                {t(`entities.${x}`)}
              </option>
            ))}
          </Select>
        </Field>
        {entity === 'opportunity' ? (
          <Field label={t('variant')} hint={t('variantHint')}>
            <Select value={variant} onChange={(e) => setVariant(e.target.value)}>
              <option value="">{t('general')}</option>
              {DEAL_TYPES.map((d) => (
                <option key={d} value={d}>
                  {t(`dealType.${d}`)}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
      </div>
      <LayoutEditor key={`${entity}:${variant}`} entity={entity} variant={variant} />
    </>
  );
}

function LayoutEditor({ entity, variant }: { entity: FormEntity; variant: string }) {
  const t = useTranslations('personalization.forms');
  const label = useLabel();
  const fieldName = useFieldName();
  const client = useQueryClient();
  const { showError } = useErrors();
  const custom = useCustomFields(entity);
  const layout = useFormLayout(entity, variant);
  const [sections, setSections] = useState<Section[] | null>(null);
  const [resetting, setResetting] = useState(false);
  useEffect(() => {
    if (layout.data) setSections(layout.data.sections.map((s) => ({ ...s })));
  }, [layout.data]);
  const path = `settings/forms/${entity}${variant ? `?variant=${variant}` : ''}`;
  const done = (saved: FormLayoutDto, title: string) => {
    client.setQueryData(['forms', entity, variant], saved);
    void client.invalidateQueries({ queryKey: ['forms', entity] });
    toast({ title });
  };
  const save = useMutation({
    mutationFn: (next: Section[]) =>
      api<FormLayoutDto>(path, {
        method: 'PUT',
        body: { sections: next, version: layout.data?.version ?? null },
      }),
    onSuccess: (saved) => done(saved, t('saved')),
    onError: showError,
  });
  const reset = useMutation({
    mutationFn: () => api<FormLayoutDto>(path, { method: 'DELETE' }),
    onSuccess: (saved) => done(saved, t('resetDone')),
    onError: showError,
    onSettled: () => setResetting(false),
  });

  if (layout.error) return <LoadError error={layout.error} retry={layout.refetch} />;
  if (!sections || !layout.data) return <Skeleton className="h-60" />;

  const nameOf = (ref: string) => {
    if (!ref.startsWith('cf:')) return fieldName(entity, ref);
    const f = custom.find((x) => customRef(x.key) === ref);
    return f ? label(f.label) : ref;
  };
  const update = (next: Section[]) => setSections(next);
  const move = (si: number, fi: number, delta: -1 | 1) => {
    const next = sections.map((s) => ({ ...s, fields: [...s.fields] }));
    const fields = next[si]!.fields;
    const target = fi + delta;
    if (target < 0 || target >= fields.length) return;
    [fields[fi], fields[target]] = [fields[target]!, fields[fi]!];
    update(next);
  };
  const moveTo = (si: number, fi: number, to: number) => {
    const next = sections.map((s) => ({ ...s, fields: [...s.fields] }));
    const [ref] = next[si]!.fields.splice(fi, 1);
    if (ref) next[to]!.fields.push(ref);
    update(next);
  };
  const removeSection = (si: number) => {
    const next = sections.map((s) => ({ ...s, fields: [...s.fields] }));
    const [gone] = next.splice(si, 1);
    next[Math.max(0, si - 1)]!.fields.push(...(gone?.fields ?? []));
    update(next);
  };
  const addSection = () => {
    const used = new Set(sections.map((s) => s.key));
    let n = sections.length + 1;
    while (used.has(`section_${n}`)) n += 1;
    update([...sections, { key: `section_${n}`, label: { es: t('newSection') }, fields: [] }]);
  };
  const valid = sections.every((s, i) => i === 0 || (s.label?.es.trim() ?? '') !== '');
  const fallback = defaultSections(entity, custom);

  return (
    <div className="flex flex-col gap-4">
      <p className="text-ink-2 text-sm">
        {layout.data.custom ? t('customized') : t(variant ? 'usingGeneral' : 'usingDefault')}
      </p>
      {sections.map((s, si) => (
        <Card
          key={s.key}
          title={
            si === 0 && s.label === null ? (
              t('mainSection')
            ) : (
              <span className="flex flex-wrap gap-2">
                <Input
                  aria-label={t('sectionName')}
                  className="w-56"
                  maxLength={120}
                  value={s.label?.es ?? ''}
                  onChange={(e) =>
                    update(
                      sections.map((x, i) =>
                        i === si ? { ...x, label: { ...x.label, es: e.target.value } } : x,
                      ),
                    )
                  }
                />
                <Input
                  aria-label={t('sectionNameEn')}
                  placeholder={t('sectionNameEn')}
                  className="w-56"
                  maxLength={120}
                  value={s.label?.en ?? ''}
                  onChange={(e) =>
                    update(
                      sections.map((x, i) =>
                        i === si
                          ? {
                              ...x,
                              label: {
                                es: x.label?.es ?? '',
                                ...(e.target.value ? { en: e.target.value } : {}),
                              },
                            }
                          : x,
                      ),
                    )
                  }
                />
              </span>
            )
          }
          action={
            si > 0 ? (
              <IconButton
                icon={Trash2}
                label={t('removeSection')}
                onClick={() => removeSection(si)}
              />
            ) : null
          }
        >
          {s.fields.length === 0 ? (
            <p className="text-ink-3 text-sm">{t('emptySection')}</p>
          ) : (
            <ol className="flex flex-col gap-1">
              {s.fields.map((ref, fi) => (
                <li
                  key={ref}
                  className="border-line flex items-center gap-2 rounded-sm border px-2 py-1 text-sm"
                >
                  <span className="min-w-0 flex-1 truncate">{nameOf(ref)}</span>
                  {ref.startsWith('cf:') ? <Badge>{t('customBadge')}</Badge> : null}
                  <IconButton
                    icon={ArrowUp}
                    label={t('moveUp', { field: nameOf(ref) })}
                    disabled={fi === 0}
                    onClick={() => move(si, fi, -1)}
                  />
                  <IconButton
                    icon={ArrowDown}
                    label={t('moveDown', { field: nameOf(ref) })}
                    disabled={fi === s.fields.length - 1}
                    onClick={() => move(si, fi, 1)}
                  />
                  {sections.length > 1 ? (
                    <Select
                      aria-label={t('moveTo', { field: nameOf(ref) })}
                      className="w-44"
                      value={si}
                      onChange={(e) => moveTo(si, fi, Number(e.target.value))}
                    >
                      {sections.map((x, i) => (
                        <option key={x.key} value={i}>
                          {i === 0 && x.label === null
                            ? t('mainSection')
                            : x.label?.es || t('untitled')}
                        </option>
                      ))}
                    </Select>
                  ) : null}
                </li>
              ))}
            </ol>
          )}
        </Card>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button icon={Plus} onClick={addSection} disabled={sections.length >= 12}>
          {t('addSection')}
        </Button>
        <span className="flex-1" />
        <Button onClick={() => update(fallback)}>{t('restoreDefault')}</Button>
        {layout.data.custom ? (
          <Button variant="tertiary" onClick={() => setResetting(true)}>
            {t(variant ? 'useGeneral' : 'reset')}
          </Button>
        ) : null}
        <Button
          variant="primary"
          loading={save.isPending}
          disabled={!valid}
          onClick={() =>
            save.mutate(
              sections.map((s, i) => ({
                ...s,
                label: i === 0 && s.label === null ? null : s.label,
              })),
            )
          }
        >
          {t('save')}
        </Button>
      </div>
      <p className="text-ink-3 text-xs">{t('noHiding')}</p>
      <ConfirmDialog
        open={resetting}
        onOpenChange={setResetting}
        title={t(variant ? 'useGeneralTitle' : 'resetTitle')}
        description={t('resetBody')}
        confirmLabel={t(variant ? 'useGeneral' : 'reset')}
        loading={reset.isPending}
        onConfirm={() => reset.mutate()}
      />
    </div>
  );
}

// ── Vistas compartidas ─────────────────────────────────────────
const VIEW_ENTITIES: ViewEntity[] = ['customers', 'leads', 'opportunities', 'activities'];

export function SharedViewsPage() {
  const t = useTranslations('personalization.views');
  const label = useLabel();
  const client = useQueryClient();
  const { showError } = useErrors();
  const views = useQuery({
    queryKey: ['views', 'shared'],
    queryFn: () => api<{ items: SavedViewDto[] }>('settings/views'),
    select: (d) => d.items,
  });
  const defaults = useQuery({
    queryKey: ['views', 'defaults'],
    queryFn: () => api<{ items: ViewRoleDefault[] }>('settings/views/defaults'),
    select: (d) => d.items,
  });
  const roles = useRoles();
  const [deleting, setDeleting] = useState<SavedViewDto | null>(null);
  const refresh = () => client.invalidateQueries({ queryKey: ['views'] });
  const setDefault = useMutation({
    mutationFn: (body: { roleId: string; entityType: ViewEntity; viewId: string | null }) =>
      api('settings/views/defaults', { method: 'PUT', body }),
    onSuccess: () => toast({ title: t('defaultSaved') }),
    onError: showError,
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`views/${id}`, { method: 'DELETE' }),
    onSuccess: () => toast({ title: t('deleted') }),
    onError: showError,
    onSettled: () => {
      setDeleting(null);
      void refresh();
    },
  });

  const error = views.error ?? defaults.error ?? roles.error;
  if (error) {
    return (
      <LoadError
        error={error}
        retry={() => void Promise.all([views.refetch(), defaults.refetch(), roles.refetch()])}
      />
    );
  }
  if (!views.data || !defaults.data || !roles.data) return <Skeleton className="h-60" />;

  const orgViews = (entity: ViewEntity) =>
    views.data.filter((v) => v.entityType === entity && v.visibility === 'org');
  const current = (roleId: string, entity: ViewEntity) =>
    defaults.data.find((d) => d.roleId === roleId && d.entityType === entity)?.viewId ?? '';

  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <div className="flex flex-col gap-4">
        <Card title={t('defaults')} description={t('defaultsHint')}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-ink-2 text-left">
                  <th className="py-1 pr-3 font-medium">{t('role')}</th>
                  {VIEW_ENTITIES.map((e) => (
                    <th key={e} className="py-1 pr-3 font-medium">
                      {t(`entities.${e}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {roles.data.map((r) => (
                  <tr key={r.id} className="border-line border-t">
                    <td className="py-2 pr-3">{label(r.name)}</td>
                    {VIEW_ENTITIES.map((e) => (
                      <td key={e} className="py-2 pr-3">
                        <Select
                          aria-label={t('defaultFor', {
                            role: label(r.name),
                            entity: t(`entities.${e}`),
                          })}
                          value={current(r.id, e)}
                          disabled={setDefault.isPending}
                          onChange={(ev) =>
                            setDefault.mutate({
                              roleId: r.id,
                              entityType: e,
                              viewId: ev.target.value || null,
                            })
                          }
                        >
                          <option value="">{t('standard')}</option>
                          {orgViews(e).map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.name}
                            </option>
                          ))}
                        </Select>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <Card title={t('shared')} description={t('sharedHint')}>
          {views.data.length === 0 ? (
            <EmptyState icon={Bookmark} title={t('empty')} description={t('emptyBody')} />
          ) : (
            <ul className="flex flex-col">
              {views.data.map((v) => (
                <li
                  key={v.id}
                  className="border-line flex items-center gap-3 border-t py-2 text-sm first:border-t-0"
                >
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">{v.name}</span>
                    <span className="text-ink-2">
                      {' · '}
                      {t(`entities.${v.entityType}`)}
                      {' · '}
                      {v.visibility === 'team' && v.team
                        ? t('ofTeam', { team: v.team.name })
                        : t('ofOrg')}
                      {' · '}
                      {v.owner.name}
                    </span>
                  </span>
                  <IconButton
                    icon={Trash2}
                    label={t('delete', { name: v.name })}
                    onClick={() => setDeleting(v)}
                  />
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t('deleteTitle', { name: deleting?.name ?? '' })}
        description={t('deleteBody')}
        confirmLabel={t('deleteAction')}
        danger
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </>
  );
}

// ── Paquetes de sector ─────────────────────────────────────────
export function SectorPackagesPage() {
  const t = useTranslations('onboarding');
  const tp = useTranslations('personalization.sectors');
  const label = useLabel();
  const templates = useSectorTemplates();
  const state = useOnboarding();
  const apply = useApplyTemplate();
  const [chosen, setChosen] = useState<SectorTemplate | null>(null);
  const selected = templates.data?.find((x) => x.key === chosen);

  return (
    <>
      <PageHeader title={tp('title')} description={tp('description')} />
      {templates.error ? (
        <LoadError error={templates.error} retry={templates.refetch} />
      ) : !templates.data ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <div className="flex flex-col gap-4">
          <div role="radiogroup" aria-label={tp('title')} className="grid gap-2 sm:grid-cols-3">
            {templates.data.map((x) => (
              <button
                key={x.key}
                type="button"
                role="radio"
                aria-checked={chosen === x.key}
                onClick={() => setChosen(x.key)}
                className={cn(
                  'border-line-strong bg-surface hover:border-line-control rounded-md border p-3 text-left text-sm',
                  chosen === x.key && 'border-accent ring-accent ring-1',
                )}
              >
                <span className="font-medium">{t(`sectors.${x.key}`)}</span>
                {state.data?.sectorTemplate === x.key ? (
                  <span className="ml-2">
                    <Badge tone="ok">{t('template.current')}</Badge>
                  </span>
                ) : null}
              </button>
            ))}
          </div>
          {selected ? <Preview template={selected} label={label} /> : null}
          <div>
            <Button
              variant="primary"
              disabled={!chosen}
              loading={apply.isPending}
              onClick={() =>
                chosen &&
                apply.mutate(chosen, {
                  onSuccess: (r) =>
                    toast({
                      title: t('template.applied'),
                      description: t('template.result', {
                        pipelines: r.added.pipelines,
                        values: r.added.listValues,
                        fields: r.added.customFields,
                        skipped: r.skipped,
                      }),
                    }),
                })
              }
            >
              {t('template.apply')}
            </Button>
          </div>
        </div>
      )}
    </>
  );
}
