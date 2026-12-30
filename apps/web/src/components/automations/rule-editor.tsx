'use client';

import {
  ACTIONS_BY_ENTITY,
  AUTOMATION_CHANGE_FIELDS,
  AUTOMATION_DATE_FIELDS,
  AUTOMATION_LIMITS,
  AUTOMATION_SET_FIELDS,
  DealType,
  RULE_TEMPLATES,
  RelationshipStatus,
  ServiceStatus,
  RenewalMode,
  TRIGGERS_BY_ENTITY,
  LeadPriority,
  type AutomationAction,
  type AutomationActionType,
  type AutomationEntity,
  type AutomationRuleDto,
  type AutomationTrigger,
  type AutomationTriggerType,
  type FilterItem,
  type SaveAutomationRule,
  type TestRuleResult,
} from '@crm/contracts';
import {
  Banner,
  Button,
  Checkbox,
  ConfirmDialog,
  Field,
  FilterBar,
  Input,
  MultiSelect,
  PageHeader,
  Select,
  Textarea,
  toast,
  type FilterFieldDef,
} from '@crm/ui';
import { ArrowDown, ArrowUp, FlaskConical, Pause, Play, Plus, Save, Trash2, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo, useState, type ReactNode } from 'react';
import { useCustomFields } from '@/components/customers/custom-fields';
import { useCustomerFilterFields, useFilterTools } from '@/components/customers/filters';
import { MemberSelect } from '@/components/customers/pickers';
import { HelpButton } from '@/components/help/help';
import { useLeadFilterFields } from '@/components/leads/list-parts';
import { LoadError } from '@/components/load-error';
import { useOpportunityFilterFields } from '@/components/opportunities/list-parts';
import {
  ruleHref,
  testRule,
  useDeleteRule,
  usePools,
  useRule,
  useRuleImpact,
  useRuleStatus,
  useSaveRule,
  useSequences,
} from '@/lib/automations';
import { useTemplates } from '@/lib/communication';
import { useLookups } from '@/lib/customers';
import { useLeadStatuses } from '@/lib/leads';
import { usePipelines } from '@/lib/opportunities';
import { useRoles } from '@/lib/queries';
import { useErrors } from '@/lib/use-errors';
import { useLabel } from '@/lib/use-label';
import { ENTITIES, RecordPicker, RuleStatusBadge, useCanManage } from './bits';

type Draft = Omit<SaveAutomationRule, 'version'>;

const EMPTY: Draft = {
  name: '',
  entityType: 'lead',
  trigger: { type: 'created' },
  conditions: [],
  actions: [
    {
      type: 'create_task',
      subject: '',
      dueInDays: 1,
      assignee: 'owner',
      priority: 'normal',
      delayMinutes: 0,
    },
  ],
  options: {
    applyToExisting: false,
    maxRunsPerRecordPerDay: AUTOMATION_LIMITS.runsPerRecordPerDay,
  },
};

const defaultTrigger = (
  type: AutomationTriggerType,
  entity: AutomationEntity,
): AutomationTrigger => {
  switch (type) {
    case 'field_changed':
      return { type, field: AUTOMATION_CHANGE_FIELDS[entity][0] ?? '' };
    case 'status_changed':
    case 'priority_changed':
      return { type, to: [] };
    case 'stage_changed':
      return { type, stageIds: [] };
    case 'proposal_event':
      return { type, event: 'sent' };
    case 'date_relative':
      return { type, field: AUTOMATION_DATE_FIELDS[entity][0] ?? 'createdAt', offsetDays: -7 };
    case 'schedule':
      return { type, frequency: 'daily', hour: 9 };
    default:
      return { type } as AutomationTrigger;
  }
};

const defaultAction = (type: AutomationActionType, entity: AutomationEntity): AutomationAction => {
  const base = { delayMinutes: 0 };
  switch (type) {
    case 'create_task':
      return { type, subject: '', dueInDays: 1, assignee: 'owner', priority: 'normal', ...base };
    case 'assign_owner':
      return { type, mode: entity === 'lead' ? 'pool' : 'member', ...base };
    case 'set_field':
      return { type, field: AUTOMATION_SET_FIELDS[entity][0] ?? '', value: null, ...base };
    case 'add_tag':
    case 'remove_tag':
      return { type, tagId: '', ...base };
    case 'notify':
      return { type, to: 'owner', message: '', ...base };
    case 'send_email':
      return { type, templateId: '', ...base };
    case 'enroll_sequence':
    case 'unenroll_sequence':
      return { type, sequenceId: '', ...base };
    case 'start_renewal':
      return { type, ...base };
  }
};

/** Editor de reglas (docs/ux-ui.md §7.13): CUANDO · SI · ENTONCES · OPCIONES, con prueba. */
export function RuleEditor({ id }: { id: string | null }) {
  const rule = useRule(id);
  if (id && rule.error && !rule.data) return <LoadError error={rule.error} retry={rule.refetch} />;
  if (id && !rule.data) return null;
  return <Editor key={rule.data?.version ?? 'new'} rule={rule.data ?? null} />;
}

function Editor({ rule }: { rule: AutomationRuleDto | null }) {
  const t = useTranslations('automations');
  const router = useRouter();
  const params = useSearchParams();
  const canManage = useCanManage();
  const { showError } = useErrors();
  const save = useSaveRule();
  const status = useRuleStatus();
  const remove = useDeleteRule();
  const [draft, setDraft] = useState<Draft>(() => {
    if (rule) {
      const { name, entityType, trigger, conditions, actions, options } = rule;
      return { name, entityType, trigger, conditions, actions, options };
    }
    const tpl = RULE_TEMPLATES.find((x) => x.key === params.get('template'));
    if (!tpl) return EMPTY;
    const text = (key: string) =>
      t.has(`templates.${tpl.key}.${key}`) ? t(`templates.${tpl.key}.${key}`) : '';
    return {
      ...EMPTY,
      name: t(`templates.${tpl.key}.name`),
      entityType: tpl.entityType,
      trigger: tpl.trigger as unknown as AutomationTrigger,
      actions: tpl.actions.map((a) => {
        const action = { ...a } as Record<string, unknown>;
        if ('subject' in action) action.subject = text('subject');
        if ('message' in action) action.message = text('message');
        return action as unknown as AutomationAction;
      }),
    };
  });
  const [dirty, setDirty] = useState(false);
  const [confirm, setConfirm] = useState<'activate' | 'delete' | null>(null);
  const change = (patch: Partial<Draft>) => {
    setDirty(true);
    setDraft((d) => ({ ...d, ...patch }));
  };
  const editable = canManage && (rule?.can.edit ?? true);
  const entity = draft.entityType;

  const submit = (then?: (saved: AutomationRuleDto) => void) =>
    save.mutate(
      { ...draft, ...(rule ? { id: rule.id, version: rule.version } : {}) },
      {
        onSuccess: (saved) => {
          setDirty(false);
          toast({ title: t('saved') });
          if (!rule) router.replace(ruleHref(saved.id));
          then?.(saved);
        },
        onError: showError,
      },
    );

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 pb-16">
      <PageHeader
        help={<HelpButton />}
        breadcrumbs={
          <Link href="/automations" className="text-ink-3 text-sm hover:underline">
            {t('title')}
          </Link>
        }
        title={rule ? rule.name : t('newRule')}
        description={rule ? <RuleStatusBadge status={rule.status} /> : undefined}
        actions={
          editable ? (
            <div className="flex flex-wrap gap-2">
              {rule ? (
                <Button variant="tertiary" icon={Trash2} onClick={() => setConfirm('delete')}>
                  {t('delete')}
                </Button>
              ) : null}
              <Button
                icon={Save}
                loading={save.isPending}
                disabled={!dirty && Boolean(rule)}
                onClick={() => submit()}
              >
                {rule ? t('save') : t('saveDraft')}
              </Button>
              {rule?.status === 'active' ? (
                <Button
                  icon={Pause}
                  loading={status.isPending}
                  onClick={() =>
                    status.mutate(
                      { id: rule.id, action: 'pause', version: rule.version },
                      { onSuccess: () => toast({ title: t('paused') }), onError: showError },
                    )
                  }
                >
                  {t('pause')}
                </Button>
              ) : rule ? (
                <Button
                  variant="primary"
                  icon={Play}
                  disabled={dirty}
                  onClick={() => setConfirm('activate')}
                >
                  {t('activate')}
                </Button>
              ) : null}
            </div>
          ) : null
        }
      />
      {rule?.status === 'errored' ? (
        <Banner tone="danger">
          {t('erroredBanner', { reason: t(`pausedReasons.${rule.pausedReason ?? 'failures'}`) })}
        </Banner>
      ) : rule?.status === 'paused' && rule.pausedReason && rule.pausedReason !== 'manual' ? (
        <Banner tone="warn">{t(`pausedReasons.${rule.pausedReason}`)}</Banner>
      ) : null}
      {rule && dirty ? (
        <Banner tone="info">{t('newVersionHint', { version: rule.versionNumber + 1 })}</Banner>
      ) : null}

      <fieldset disabled={!editable} className="space-y-6">
        <Section title={t('sections.general')}>
          <div className="grid gap-3 md:grid-cols-2">
            <Field label={t('name')} required>
              <Input
                value={draft.name}
                maxLength={120}
                onChange={(e) => change({ name: e.target.value })}
              />
            </Field>
            <Field label={t('entity')} help={rule ? t('entityFixed') : undefined}>
              <Select
                value={entity}
                disabled={Boolean(rule)}
                onChange={(e) => {
                  const next = e.target.value as AutomationEntity;
                  change({
                    entityType: next,
                    trigger: defaultTrigger('created', next),
                    conditions: [],
                    actions: [
                      defaultAction(ACTIONS_BY_ENTITY[next][0] as AutomationActionType, next),
                    ],
                  });
                }}
              >
                {ENTITIES.map((x) => (
                  <option key={x} value={x}>
                    {t(`entities.${x}`)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        </Section>

        <Section title={t('sections.when')}>
          <TriggerEditor
            entity={entity}
            trigger={draft.trigger}
            onChange={(trigger) => change({ trigger })}
          />
        </Section>

        <Section title={t('sections.if')} hint={t('conditionsHint')}>
          <ConditionsEditor
            entity={entity}
            value={draft.conditions}
            onChange={(conditions) => change({ conditions })}
          />
        </Section>

        <Section title={t('sections.then')}>
          <ActionsEditor
            entity={entity}
            value={draft.actions}
            onChange={(actions) => change({ actions })}
          />
        </Section>

        <Section title={t('sections.options')}>
          <div className="space-y-3">
            <label className="flex items-start gap-2 text-sm">
              <Checkbox
                checked={draft.options.applyToExisting}
                onCheckedChange={(v) =>
                  change({ options: { ...draft.options, applyToExisting: v === true } })
                }
              />
              <span>
                {t('applyToExisting')}
                <span className="text-ink-3 block text-xs">
                  {t('applyToExistingHint', { limit: AUTOMATION_LIMITS.existingRecords })}
                </span>
              </span>
            </label>
            <Field label={t('maxRunsPerDay')} className="w-56" help={t('maxRunsPerDayHint')}>
              <Input
                type="number"
                min={1}
                max={AUTOMATION_LIMITS.runsPerRecordPerDay}
                value={draft.options.maxRunsPerRecordPerDay}
                onChange={(e) =>
                  change({
                    options: {
                      ...draft.options,
                      maxRunsPerRecordPerDay: Math.max(
                        1,
                        Math.min(
                          AUTOMATION_LIMITS.runsPerRecordPerDay,
                          Number(e.target.value) || 1,
                        ),
                      ),
                    },
                  })
                }
              />
            </Field>
          </div>
        </Section>
      </fieldset>

      {editable ? <TestPanel draft={draft} /> : null}
      {rule ? (
        <p className="text-sm">
          <Link
            className="text-accent-ink underline"
            href={`/automations?tab=runs&rule=${rule.id}`}
          >
            {t('seeRuns')}
          </Link>
          <span className="text-ink-3">
            {' '}
            · {t('versionLabel', { version: rule.versionNumber })}
          </span>
        </p>
      ) : null}

      {confirm === 'activate' && rule ? (
        <ActivateDialog rule={rule} onClose={() => setConfirm(null)} />
      ) : null}
      {confirm === 'delete' && rule ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setConfirm(null)}
          title={t('deleteTitle', { name: rule.name })}
          description={t('deleteDescription')}
          confirmLabel={t('delete')}
          danger
          loading={remove.isPending}
          onConfirm={() =>
            remove.mutate(rule.id, {
              onSuccess: () => {
                toast({ title: t('deleted') });
                router.push('/automations');
              },
              onError: showError,
            })
          }
        />
      ) : null}
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="border-line bg-surface rounded-lg border p-4">
      <h2 className="mb-1 text-xs font-semibold tracking-wide uppercase">{title}</h2>
      {hint ? <p className="text-ink-3 mb-3 text-xs">{hint}</p> : <div className="mb-3" />}
      {children}
    </section>
  );
}

function ActivateDialog({ rule, onClose }: { rule: AutomationRuleDto; onClose: () => void }) {
  const t = useTranslations('automations');
  const impact = useRuleImpact(rule.id, true);
  const status = useRuleStatus();
  const { showError } = useErrors();
  const i = impact.data;
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('activateTitle', { name: rule.name })}
      description={
        !i
          ? t('impactLoading')
          : i.applyToExisting
            ? i.overLimit
              ? t('impactOverLimit', {
                  count: i.matching,
                  limit: AUTOMATION_LIMITS.existingRecords,
                })
              : t('impactExisting', { count: i.matching })
            : t('impactFuture', { count: i.matching })
      }
      confirmLabel={t('activate')}
      loading={status.isPending || impact.isPending}
      onConfirm={() =>
        status.mutate(
          { id: rule.id, action: 'activate', version: rule.version },
          {
            onSuccess: () => {
              toast({ title: t('activated') });
              onClose();
            },
            onError: showError,
          },
        )
      }
    />
  );
}

// ── CUANDO ─────────────────────────────────────────────────────
function useFieldLabel(entity: AutomationEntity) {
  const t = useTranslations('automations');
  const label = useLabel();
  const custom = useCustomFields();
  return (field: string) => {
    if (field.startsWith('cf:')) {
      const f = custom.find((c) => `cf:${c.key}` === field && entityMatches(c.entityType, entity));
      return f ? label(f.label) : field;
    }
    return t.has(`fields.${field}`) ? t(`fields.${field}`) : field;
  };
}

const entityMatches = (fieldEntity: string, entity: AutomationEntity) =>
  entity === 'party'
    ? fieldEntity === 'company' || fieldEntity === 'person'
    : fieldEntity === entity;

function TriggerEditor({
  entity,
  trigger,
  onChange,
}: {
  entity: AutomationEntity;
  trigger: AutomationTrigger;
  onChange: (trigger: AutomationTrigger) => void;
}) {
  const t = useTranslations('automations');
  const label = useLabel();
  const fieldLabel = useFieldLabel(entity);
  const custom = useCustomFields().filter(
    (f) => entityMatches(f.entityType, entity) && !f.isSensitive,
  );
  const statuses = useLeadStatuses();
  const pipelines = usePipelines();
  const statusOptions =
    entity === 'lead'
      ? statuses.filter((s) => !s.isArchived).map((s) => ({ value: s.id, label: label(s.name) }))
      : entity === 'opportunity'
        ? (['open', 'won', 'lost'] as const).map((s) => ({
            value: s,
            label: t(`opportunityStatus.${s}`),
          }))
        : entity === 'party'
          ? RelationshipStatus.options.map((s) => ({
              value: s,
              label: t(`relationshipStatus.${s}`),
            }))
          : ServiceStatus.options.map((s) => ({ value: s, label: t(`serviceStatus.${s}`) }));
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <Field label={t('trigger')}>
        <Select
          value={trigger.type}
          onChange={(e) =>
            onChange(defaultTrigger(e.target.value as AutomationTriggerType, entity))
          }
        >
          {TRIGGERS_BY_ENTITY[entity].map((x) => (
            <option key={x} value={x}>
              {t(`triggers.${x}`)}
            </option>
          ))}
        </Select>
      </Field>
      {trigger.type === 'field_changed' ? (
        <Field label={t('field')}>
          <Select
            value={trigger.field}
            onChange={(e) => onChange({ ...trigger, field: e.target.value })}
          >
            {[...AUTOMATION_CHANGE_FIELDS[entity], ...custom.map((f) => `cf:${f.key}`)].map((f) => (
              <option key={f} value={f}>
                {fieldLabel(f)}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {trigger.type === 'status_changed' ? (
        <Field label={t('toStatus')} help={t('anyIfEmpty')}>
          <MultiSelect
            facet={t('toStatus')}
            options={statusOptions}
            value={trigger.to}
            onChange={(to) => onChange({ ...trigger, to })}
          />
        </Field>
      ) : null}
      {trigger.type === 'priority_changed' ? (
        <Field label={t('toPriority')} help={t('anyIfEmpty')}>
          <MultiSelect
            facet={t('toPriority')}
            options={LeadPriority.options.map((p) => ({
              value: p,
              label: t(`leadPriority.${p}`),
            }))}
            value={trigger.to}
            onChange={(to) => onChange({ ...trigger, to: to as LeadPriority[] })}
          />
        </Field>
      ) : null}
      {trigger.type === 'stage_changed' ? (
        <Field label={t('toStage')} help={t('anyIfEmpty')}>
          <MultiSelect
            facet={t('toStage')}
            options={pipelines.flatMap((p) =>
              p.stages
                .filter((s) => !s.isArchived)
                .map((s) => ({ value: s.id, label: `${label(p.name)} · ${label(s.name)}` })),
            )}
            value={trigger.stageIds}
            onChange={(stageIds) => onChange({ ...trigger, stageIds })}
          />
        </Field>
      ) : null}
      {trigger.type === 'proposal_event' ? (
        <Field label={t('proposalEvent')}>
          <Select
            value={trigger.event}
            onChange={(e) =>
              onChange({ ...trigger, event: e.target.value as 'sent' | 'accepted' | 'declined' })
            }
          >
            {(['sent', 'accepted', 'declined'] as const).map((x) => (
              <option key={x} value={x}>
                {t(`proposalEvents.${x}`)}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {trigger.type === 'date_relative' ? (
        <>
          <Field label={t('dateField')}>
            <Select
              value={trigger.field}
              onChange={(e) => onChange({ ...trigger, field: e.target.value })}
            >
              {[
                ...AUTOMATION_DATE_FIELDS[entity],
                ...custom.filter((f) => f.fieldType === 'date').map((f) => `cf:${f.key}`),
              ].map((f) => (
                <option key={f} value={f}>
                  {fieldLabel(f)}
                </option>
              ))}
            </Select>
          </Field>
          <div className="flex items-end gap-2">
            <Field label={t('days')} className="w-28">
              <Input
                type="number"
                min={0}
                max={365}
                value={Math.abs(trigger.offsetDays)}
                onChange={(e) => {
                  const n = Math.min(365, Math.abs(Number(e.target.value) || 0));
                  onChange({ ...trigger, offsetDays: trigger.offsetDays < 0 ? -n : n });
                }}
              />
            </Field>
            <Field label={t('when')} className="flex-1">
              <Select
                value={trigger.offsetDays < 0 ? 'before' : 'after'}
                onChange={(e) =>
                  onChange({
                    ...trigger,
                    offsetDays:
                      e.target.value === 'before'
                        ? -Math.abs(trigger.offsetDays)
                        : Math.abs(trigger.offsetDays),
                  })
                }
              >
                <option value="before">{t('before')}</option>
                <option value="after">{t('after')}</option>
              </Select>
            </Field>
          </div>
        </>
      ) : null}
      {trigger.type === 'schedule' ? (
        <div className="flex flex-wrap items-end gap-2 md:col-span-2">
          <Field label={t('frequency')} className="w-40">
            <Select
              value={trigger.frequency}
              onChange={(e) => {
                const frequency = e.target.value as 'daily' | 'weekly';
                onChange({
                  ...trigger,
                  frequency,
                  ...(frequency === 'weekly'
                    ? { weekday: trigger.weekday ?? 1 }
                    : { weekday: null }),
                });
              }}
            >
              <option value="daily">{t('daily')}</option>
              <option value="weekly">{t('weekly')}</option>
            </Select>
          </Field>
          {trigger.frequency === 'weekly' ? (
            <Field label={t('weekday')} className="w-40">
              <Select
                value={trigger.weekday ?? 1}
                onChange={(e) => onChange({ ...trigger, weekday: Number(e.target.value) })}
              >
                {[1, 2, 3, 4, 5, 6, 7].map((d) => (
                  <option key={d} value={d}>
                    {t(`weekdays.${d}`)}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          <Field label={t('hour')} className="w-28">
            <Select
              value={trigger.hour}
              onChange={(e) => onChange({ ...trigger, hour: Number(e.target.value) })}
            >
              {Array.from({ length: 24 }, (_, h) => (
                <option key={h} value={h}>
                  {String(h).padStart(2, '0')}:00
                </option>
              ))}
            </Select>
          </Field>
        </div>
      ) : null}
      {trigger.type === 'date_relative' || trigger.type === 'schedule' ? (
        <p className="text-ink-3 text-xs md:col-span-2">{t('timedHint')}</p>
      ) : null}
    </div>
  );
}

// ── SI ─────────────────────────────────────────────────────────
function useServiceFilterFields(): FilterFieldDef[] {
  const t = useTranslations('automations');
  const { operators, formatValue, member } = useFilterTools();
  return useMemo(
    () => [
      {
        field: 'status',
        label: t('fields.status'),
        operators: operators('select'),
        input: 'select',
        options: ServiceStatus.options.map((s) => ({ value: s, label: t(`serviceStatus.${s}`) })),
        format: formatValue('select'),
      },
      {
        field: 'ownerId',
        label: t('fields.ownerId'),
        operators: operators('select'),
        input: 'select',
        format: formatValue('select'),
        ...member,
      },
      {
        field: 'renewalMode',
        label: t('fields.renewalMode'),
        operators: operators('select'),
        input: 'select',
        options: RenewalMode.options.map((s) => ({ value: s, label: t(`renewalMode.${s}`) })),
        format: formatValue('select'),
      },
      {
        field: 'recurringAmount',
        label: t('fields.recurringAmount'),
        operators: operators('number'),
        input: 'number',
        format: formatValue('number'),
      },
      {
        field: 'createdAt',
        label: t('fields.createdAt'),
        operators: operators('date'),
        input: 'date',
        format: formatValue('date'),
      },
    ],
    [t, operators, formatValue, member],
  );
}

function ConditionsEditor({
  entity,
  value,
  onChange,
}: {
  entity: AutomationEntity;
  value: FilterItem[];
  onChange: (value: FilterItem[]) => void;
}) {
  const t = useTranslations();
  const lead = useLeadFilterFields();
  const customer = useCustomerFilterFields();
  const opportunity = useOpportunityFilterFields(null);
  const service = useServiceFilterFields();
  const fields = { lead, party: customer, opportunity, service }[entity];
  return (
    <FilterBar
      fields={fields}
      conditions={value}
      onChange={(next) => onChange(next as FilterItem[])}
      labels={{
        field: t('filters.field'),
        operator: t('filters.operator'),
        value: t('filters.value'),
      }}
    >
      {value.length === 0 ? (
        <span className="text-ink-3 text-sm">{t('automations.noConditions')}</span>
      ) : null}
    </FilterBar>
  );
}

// ── ENTONCES ───────────────────────────────────────────────────
function ActionsEditor({
  entity,
  value,
  onChange,
}: {
  entity: AutomationEntity;
  value: AutomationAction[];
  onChange: (value: AutomationAction[]) => void;
}) {
  const t = useTranslations('automations');
  const set = (i: number, action: AutomationAction) =>
    onChange(value.map((a, j) => (j === i ? action : a)));
  const move = (i: number, by: number) => {
    const next = [...value];
    const [item] = next.splice(i, 1);
    next.splice(i + by, 0, item as AutomationAction);
    onChange(next);
  };
  return (
    <div className="space-y-3">
      {value.map((a, i) => (
        <div key={i} className="border-line rounded-md border p-3">
          <div className="mb-3 flex items-end gap-2">
            <Field label={t('actionN', { n: i + 1 })} className="flex-1">
              <Select
                value={a.type}
                onChange={(e) =>
                  set(i, defaultAction(e.target.value as AutomationActionType, entity))
                }
              >
                {ACTIONS_BY_ENTITY[entity].map((x) => (
                  <option key={x} value={x}>
                    {t(`actions.${x}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <DelayInput
              value={a.delayMinutes ?? 0}
              onChange={(delayMinutes) => set(i, { ...a, delayMinutes })}
            />
            <Button
              variant="tertiary"
              size="sm"
              icon={ArrowUp}
              aria-label={t('moveUp')}
              disabled={i === 0}
              onClick={() => move(i, -1)}
            />
            <Button
              variant="tertiary"
              size="sm"
              icon={ArrowDown}
              aria-label={t('moveDown')}
              disabled={i === value.length - 1}
              onClick={() => move(i, 1)}
            />
            <Button
              variant="tertiary"
              size="sm"
              icon={X}
              aria-label={t('removeAction')}
              disabled={value.length === 1}
              onClick={() => onChange(value.filter((_, j) => j !== i))}
            />
          </div>
          <ActionParams entity={entity} action={a} onChange={(next) => set(i, next)} />
        </div>
      ))}
      {value.length < AUTOMATION_LIMITS.actionsPerRule ? (
        <Button
          variant="tertiary"
          icon={Plus}
          onClick={() =>
            onChange([
              ...value,
              defaultAction(ACTIONS_BY_ENTITY[entity][0] as AutomationActionType, entity),
            ])
          }
        >
          {t('addAction')}
        </Button>
      ) : null}
    </div>
  );
}

function DelayInput({ value, onChange }: { value: number; onChange: (minutes: number) => void }) {
  const t = useTranslations('automations');
  const unit = value % 1440 === 0 && value > 0 ? 1440 : value % 60 === 0 && value > 0 ? 60 : 1;
  const [scale, setScale] = useState(unit);
  return (
    <div className="flex items-end gap-1">
      <Field label={t('delay')} className="w-24">
        <Input
          type="number"
          min={0}
          value={value / scale}
          onChange={(e) =>
            onChange(
              Math.min(
                AUTOMATION_LIMITS.delayMinutes,
                Math.max(0, Math.round((Number(e.target.value) || 0) * scale)),
              ),
            )
          }
        />
      </Field>
      <Select
        aria-label={t('delayUnit')}
        className="w-28"
        value={scale}
        onChange={(e) => {
          const next = Number(e.target.value);
          setScale(next);
          onChange(Math.min(AUTOMATION_LIMITS.delayMinutes, Math.round((value / scale) * next)));
        }}
      >
        <option value={1}>{t('minutes')}</option>
        <option value={60}>{t('hours')}</option>
        <option value={1440}>{t('daysUnit')}</option>
      </Select>
    </div>
  );
}

function ActionParams({
  entity,
  action: a,
  onChange,
}: {
  entity: AutomationEntity;
  action: AutomationAction;
  onChange: (action: AutomationAction) => void;
}) {
  const t = useTranslations('automations');
  const label = useLabel();
  const fieldLabel = useFieldLabel(entity);
  const { data: lookups } = useLookups();
  const pools = usePools(a.type === 'assign_owner');
  const templates = useTemplates({}, a.type === 'send_email');
  const sequences = useSequences(a.type === 'enroll_sequence' || a.type === 'unenroll_sequence');
  const roles = useRoles();
  const statuses = useLeadStatuses();
  const pipelines = usePipelines();
  const custom = useCustomFields().filter(
    (f) => entityMatches(f.entityType, entity) && !f.isSensitive,
  );

  switch (a.type) {
    case 'create_task':
      return (
        <div className="grid gap-3 md:grid-cols-2">
          <Field label={t('taskSubject')} required className="md:col-span-2">
            <Input
              value={a.subject}
              maxLength={200}
              onChange={(e) => onChange({ ...a, subject: e.target.value })}
            />
          </Field>
          <Field label={t('dueInDays')}>
            <Input
              type="number"
              min={0}
              max={365}
              value={a.dueInDays}
              onChange={(e) =>
                onChange({
                  ...a,
                  dueInDays: Math.max(0, Math.min(365, Number(e.target.value) || 0)),
                })
              }
            />
          </Field>
          <Field label={t('priority')}>
            <Select
              value={a.priority}
              onChange={(e) =>
                onChange({ ...a, priority: e.target.value as 'low' | 'normal' | 'high' })
              }
            >
              {(['low', 'normal', 'high'] as const).map((p) => (
                <option key={p} value={p}>
                  {t(`priorities.${p}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('assignee')}>
            <Select
              value={a.assignee}
              onChange={(e) => onChange({ ...a, assignee: e.target.value as 'owner' | 'member' })}
            >
              <option value="owner">{t('recordOwner')}</option>
              <option value="member">{t('specificMember')}</option>
            </Select>
          </Field>
          {a.assignee === 'member' ? (
            <Field label={t('member')}>
              <MemberSelect
                value={a.memberId ?? null}
                onChange={(memberId) => onChange({ ...a, memberId })}
              />
            </Field>
          ) : null}
        </div>
      );
    case 'assign_owner':
      return (
        <div className="grid gap-3 md:grid-cols-2">
          <Field label={t('assignMode')}>
            <Select
              value={a.mode}
              onChange={(e) =>
                onChange({ ...a, mode: e.target.value as 'member' | 'pool' | 'customer_owner' })
              }
            >
              <option value="pool">{t('assignModes.pool')}</option>
              <option value="member">{t('assignModes.member')}</option>
              {entity === 'opportunity' || entity === 'service' ? (
                <option value="customer_owner">{t('assignModes.customer_owner')}</option>
              ) : null}
            </Select>
          </Field>
          {a.mode === 'member' ? (
            <Field label={t('member')}>
              <MemberSelect
                value={a.memberId ?? null}
                onChange={(memberId) => onChange({ ...a, memberId })}
              />
            </Field>
          ) : null}
          {a.mode === 'pool' ? (
            <Field
              label={t('pool')}
              help={(pools.data ?? []).length === 0 ? t('noPools') : undefined}
            >
              <Select
                value={a.poolId ?? ''}
                onChange={(e) => onChange({ ...a, poolId: e.target.value || null })}
              >
                <option value="">{t('choose')}</option>
                {(pools.data ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
        </div>
      );
    case 'set_field': {
      const options = setFieldOptions(a.field);
      return (
        <div className="grid gap-3 md:grid-cols-2">
          <Field label={t('field')}>
            <Select
              value={a.field}
              onChange={(e) => onChange({ ...a, field: e.target.value, value: null })}
            >
              {[...AUTOMATION_SET_FIELDS[entity], ...custom.map((f) => `cf:${f.key}`)].map((f) => (
                <option key={f} value={f}>
                  {fieldLabel(f)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('value')}>
            {options ? (
              <Select
                value={String(a.value ?? '')}
                onChange={(e) => onChange({ ...a, value: e.target.value || null })}
              >
                <option value="">{t('empty.value')}</option>
                {options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            ) : (
              <Input
                value={a.value === null ? '' : String(a.value)}
                maxLength={300}
                onChange={(e) => onChange({ ...a, value: e.target.value || null })}
              />
            )}
          </Field>
        </div>
      );
    }
    case 'add_tag':
    case 'remove_tag':
      return (
        <Field label={t('tag')} className="md:w-1/2">
          <Select value={a.tagId} onChange={(e) => onChange({ ...a, tagId: e.target.value })}>
            <option value="">{t('choose')}</option>
            {(lookups?.tags ?? []).map((tag) => (
              <option key={tag.id} value={tag.id}>
                {tag.name}
              </option>
            ))}
          </Select>
        </Field>
      );
    case 'notify':
      return (
        <div className="grid gap-3 md:grid-cols-2">
          <Field label={t('notifyTo')}>
            <Select
              value={a.to}
              onChange={(e) =>
                onChange({ ...a, to: e.target.value as 'owner' | 'member' | 'role' })
              }
            >
              <option value="owner">{t('recordOwner')}</option>
              <option value="member">{t('specificMember')}</option>
              {roles.data ? <option value="role">{t('roleMembers')}</option> : null}
            </Select>
          </Field>
          {a.to === 'member' ? (
            <Field label={t('member')}>
              <MemberSelect
                value={a.memberId ?? null}
                onChange={(memberId) => onChange({ ...a, memberId })}
              />
            </Field>
          ) : null}
          {a.to === 'role' ? (
            <Field label={t('role')}>
              <Select
                value={a.roleId ?? ''}
                onChange={(e) => onChange({ ...a, roleId: e.target.value || null })}
              >
                <option value="">{t('choose')}</option>
                {(roles.data ?? []).map((r) => (
                  <option key={r.id} value={r.id}>
                    {label(r.name as { es: string; en?: string })}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          <Field label={t('message')} required className="md:col-span-2">
            <Textarea
              value={a.message}
              maxLength={300}
              rows={2}
              onChange={(e) => onChange({ ...a, message: e.target.value })}
            />
          </Field>
        </div>
      );
    case 'send_email':
      return (
        <div className="space-y-2">
          <Field label={t('emailTemplate')} className="md:w-1/2">
            <Select
              value={a.templateId}
              onChange={(e) => onChange({ ...a, templateId: e.target.value })}
            >
              <option value="">{t('choose')}</option>
              {(templates.data ?? []).map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.name}
                </option>
              ))}
            </Select>
          </Field>
          <p className="text-ink-3 text-xs">{t('sendEmailHint')}</p>
        </div>
      );
    case 'enroll_sequence':
    case 'unenroll_sequence': {
      const kind = entity === 'party' ? 'person' : entity;
      return (
        <Field label={t('sequence')} className="md:w-1/2">
          <Select
            value={a.sequenceId}
            onChange={(e) => onChange({ ...a, sequenceId: e.target.value })}
          >
            <option value="">{t('choose')}</option>
            {(sequences.data ?? [])
              .filter((s) => s.entityType === kind)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
          </Select>
        </Field>
      );
    }
    case 'start_renewal':
      return <p className="text-ink-3 text-xs">{t('startRenewalHint')}</p>;
  }

  function setFieldOptions(field: string): { value: string; label: string }[] | null {
    const list = (key: 'lead_source' | 'industry' | 'segment') =>
      (lookups?.lists[key] ?? []).map((v) => ({ value: v.id, label: label(v.label) }));
    if (field === 'sourceId') return list('lead_source');
    if (field === 'industryId') return list('industry');
    if (field === 'segmentId') return list('segment');
    if (field === 'dealType')
      return DealType.options.map((d) => ({ value: d, label: t(`dealTypes.${d}`) }));
    if (field === 'statusId') {
      return statuses
        .filter((x) => !x.isArchived)
        .map((x) => ({ value: x.id, label: label(x.name) }));
    }
    if (field === 'stageId') {
      return pipelines.flatMap((p) =>
        p.stages
          .filter((x) => !x.isArchived)
          .map((x) => ({ value: x.id, label: `${label(p.name)} · ${label(x.name)}` })),
      );
    }
    if (field.startsWith('cf:')) {
      const f = custom.find((c) => `cf:${c.key}` === field);
      if (f?.fieldType === 'select')
        return f.options.map((o) => ({ value: o.id, label: label(o.label) }));
    }
    return null;
  }
}

// ── Probar ─────────────────────────────────────────────────────
function TestPanel({ draft }: { draft: Draft }) {
  const t = useTranslations('automations');
  const { showError } = useErrors();
  const [record, setRecord] = useState<{ id: string; name: string } | null>(null);
  const [result, setResult] = useState<TestRuleResult | null>(null);
  const [running, setRunning] = useState(false);
  const run = async () => {
    if (!record) return;
    setRunning(true);
    try {
      setResult(await testRule({ rule: draft, recordId: record.id }));
    } catch (e) {
      showError(e);
    } finally {
      setRunning(false);
    }
  };
  return (
    <Section title={t('sections.test')} hint={t('testHint')}>
      <div className="flex flex-wrap items-end gap-2">
        <Field label={t('testRecord')} className="min-w-72 flex-1">
          <RecordPicker
            entity={draft.entityType}
            value={record}
            onChange={(r) => {
              setRecord(r);
              setResult(null);
            }}
          />
        </Field>
        <Button icon={FlaskConical} loading={running} disabled={!record} onClick={() => void run()}>
          {t('test')}
        </Button>
      </div>
      {result ? (
        <div className="mt-4 space-y-3 text-sm">
          <Banner tone={result.conditionsMet ? 'ok' : 'warn'}>
            {t(result.conditionsMet ? 'testMet' : 'testNotMet', { name: result.record.name })}
          </Banner>
          {result.conditions.length > 0 ? (
            <ul className="space-y-1">
              {result.conditions.map((c) => (
                <li key={c.index} className={c.met ? 'text-ok' : 'text-warn'}>
                  {t(c.met ? 'conditionMet' : 'conditionNotMet', { n: c.index + 1 })}
                </li>
              ))}
            </ul>
          ) : null}
          <ol className="space-y-2">
            {result.actions.map((a) => (
              <li key={a.index} className="border-line rounded-md border p-2">
                <span className="font-medium">
                  {a.index + 1}. {t(`effects.${a.effect}`, a.params)}
                </span>
                {a.problem ? (
                  <p className="text-warn text-xs">{t(`skipReasons.${a.problem}`)}</p>
                ) : null}
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </Section>
  );
}
