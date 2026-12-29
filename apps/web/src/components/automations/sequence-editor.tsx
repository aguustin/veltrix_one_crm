'use client';

import {
  AUTOMATION_LIMITS,
  DEFAULT_SEND_WINDOW,
  type SaveSequence,
  type SequenceDto,
  type SequenceEntity,
  type SequenceExit,
  type SequenceStepInput,
} from '@crm/contracts';
import {
  Button,
  Checkbox,
  ConfirmDialog,
  Field,
  Input,
  PageHeader,
  Select,
  Textarea,
  toast,
} from '@crm/ui';
import { ArrowDown, ArrowUp, Pause, Play, Plus, Save, Trash2, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { HelpButton } from '@/components/help/help';
import { LoadError } from '@/components/load-error';
import {
  sequenceHref,
  useDeleteSequence,
  useSaveSequence,
  useSequence,
  useSequenceStatus,
} from '@/lib/automations';
import { useTemplates } from '@/lib/communication';
import { useErrors } from '@/lib/use-errors';
import { RuleStatusBadge, useCanManage } from './bits';

type Draft = Omit<SaveSequence, 'version'>;
const EXITS: Record<SequenceEntity, SequenceExit[]> = {
  lead: ['replied', 'converted'],
  person: ['replied'],
  opportunity: ['replied', 'stage_changed'],
};

const defaultStep = (
  actionType: SequenceStepInput['actionType'],
  waitDays = 2,
): SequenceStepInput =>
  actionType === 'send_email'
    ? { actionType, waitDays, businessDays: true, templateId: '' }
    : actionType === 'create_task'
      ? { actionType, waitDays, businessDays: true, subject: '', priority: 'normal' }
      : { actionType, waitDays, businessDays: true, message: '' };

/** Editor de secuencias de seguimiento (docs/ux-ui.md §7.13). */
export function SequenceEditor({ id }: { id: string | null }) {
  const seq = useSequence(id);
  if (id && seq.error && !seq.data) return <LoadError error={seq.error} retry={seq.refetch} />;
  if (id && !seq.data) return null;
  return <Editor key={seq.data?.version ?? 'new'} sequence={seq.data ?? null} />;
}

function Editor({ sequence }: { sequence: SequenceDto | null }) {
  const t = useTranslations('automations.sequences');
  const router = useRouter();
  const canManage = useCanManage();
  const { showError } = useErrors();
  const save = useSaveSequence();
  const status = useSequenceStatus();
  const remove = useDeleteSequence();
  const templates = useTemplates();
  const [draft, setDraft] = useState<Draft>(() =>
    sequence
      ? {
          name: sequence.name,
          entityType: sequence.entityType,
          steps: sequence.steps,
          exitConditions: sequence.exitConditions,
          sendWindow: sequence.sendWindow,
        }
      : {
          name: '',
          entityType: 'lead',
          steps: [defaultStep('send_email', 0), defaultStep('create_task', 3)],
          exitConditions: ['replied'],
          sendWindow: DEFAULT_SEND_WINDOW,
        },
  );
  const [dirty, setDirty] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const change = (patch: Partial<Draft>) => {
    setDirty(true);
    setDraft((d) => ({ ...d, ...patch }));
  };
  const setStep = (i: number, step: SequenceStepInput) =>
    change({ steps: draft.steps.map((s, j) => (j === i ? step : s)) });
  const move = (i: number, by: number) => {
    const next = [...draft.steps];
    const [item] = next.splice(i, 1);
    next.splice(i + by, 0, item as SequenceStepInput);
    change({ steps: next });
  };
  const submit = () =>
    save.mutate(
      { ...draft, ...(sequence ? { id: sequence.id, version: sequence.version } : {}) },
      {
        onSuccess: (saved) => {
          setDirty(false);
          toast({ title: t('saved') });
          if (!sequence) router.replace(sequenceHref(saved.id));
        },
        onError: showError,
      },
    );

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 pb-16">
      <PageHeader
        help={<HelpButton />}
        breadcrumbs={
          <Link href="/automations?tab=sequences" className="text-ink-3 text-sm hover:underline">
            {t('title')}
          </Link>
        }
        title={sequence ? sequence.name : t('new')}
        description={sequence ? <RuleStatusBadge status={sequence.status} /> : undefined}
        actions={
          canManage ? (
            <div className="flex flex-wrap gap-2">
              {sequence ? (
                <Button variant="tertiary" icon={Trash2} onClick={() => setDeleting(true)}>
                  {t('delete')}
                </Button>
              ) : null}
              <Button
                icon={Save}
                loading={save.isPending}
                disabled={!dirty && Boolean(sequence)}
                onClick={submit}
              >
                {t('save')}
              </Button>
              {sequence ? (
                <Button
                  variant={sequence.status === 'active' ? 'secondary' : 'primary'}
                  icon={sequence.status === 'active' ? Pause : Play}
                  loading={status.isPending}
                  disabled={dirty}
                  onClick={() =>
                    status.mutate(
                      {
                        id: sequence.id,
                        status: sequence.status === 'active' ? 'paused' : 'active',
                        version: sequence.version,
                      },
                      { onError: showError },
                    )
                  }
                >
                  {t(sequence.status === 'active' ? 'pause' : 'activate')}
                </Button>
              ) : null}
            </div>
          ) : null
        }
      />
      {sequence ? (
        <p className="text-ink-2 text-sm">
          {t('stats', {
            active: sequence.active,
            completed: sequence.completed,
            replied: sequence.exitedByReply,
            converted: sequence.exitedByConversion,
          })}
        </p>
      ) : null}
      <fieldset disabled={!canManage} className="space-y-6">
        <Box title={t('general')}>
          <div className="grid gap-3 md:grid-cols-2">
            <Field label={t('name')} required>
              <Input
                value={draft.name}
                maxLength={120}
                onChange={(e) => change({ name: e.target.value })}
              />
            </Field>
            <Field label={t('entity')}>
              <Select
                value={draft.entityType}
                disabled={Boolean(sequence)}
                onChange={(e) => {
                  const entityType = e.target.value as SequenceEntity;
                  change({
                    entityType,
                    exitConditions: draft.exitConditions.filter((x) =>
                      EXITS[entityType].includes(x),
                    ),
                  });
                }}
              >
                {(['lead', 'person', 'opportunity'] as const).map((x) => (
                  <option key={x} value={x}>
                    {t(`entities.${x}`)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        </Box>

        <Box title={t('steps')}>
          <ol className="space-y-3">
            {draft.steps.map((s, i) => (
              <li key={i} className="border-line rounded-md border p-3">
                <div className="mb-3 flex flex-wrap items-end gap-2">
                  <Field label={t('stepN', { n: i + 1 })} className="w-48">
                    <Select
                      value={s.actionType}
                      onChange={(e) =>
                        setStep(
                          i,
                          defaultStep(
                            e.target.value as SequenceStepInput['actionType'],
                            s.waitDays,
                          ),
                        )
                      }
                    >
                      {(['send_email', 'create_task', 'notify'] as const).map((x) => (
                        <option key={x} value={x}>
                          {t(`stepTypes.${x}`)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label={i === 0 ? t('waitFirst') : t('wait')} className="w-28">
                    <Input
                      type="number"
                      min={0}
                      max={365}
                      value={s.waitDays}
                      onChange={(e) =>
                        setStep(i, {
                          ...s,
                          waitDays: Math.max(0, Math.min(365, Number(e.target.value) || 0)),
                        })
                      }
                    />
                  </Field>
                  <label className="mb-2 flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={s.businessDays}
                      onCheckedChange={(v) => setStep(i, { ...s, businessDays: v === true })}
                    />
                    {t('businessDays')}
                  </label>
                  <span className="flex-1" />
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
                    disabled={i === draft.steps.length - 1}
                    onClick={() => move(i, 1)}
                  />
                  <Button
                    variant="tertiary"
                    size="sm"
                    icon={X}
                    aria-label={t('removeStep')}
                    disabled={draft.steps.length === 1}
                    onClick={() => change({ steps: draft.steps.filter((_, j) => j !== i) })}
                  />
                </div>
                {s.actionType === 'send_email' ? (
                  <Field label={t('template')} help={t('emailHint')}>
                    <Select
                      value={s.templateId}
                      onChange={(e) => setStep(i, { ...s, templateId: e.target.value })}
                    >
                      <option value="">{t('choose')}</option>
                      {(templates.data ?? []).map((tpl) => (
                        <option key={tpl.id} value={tpl.id}>
                          {tpl.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                ) : s.actionType === 'create_task' ? (
                  <Field label={t('taskSubject')} required>
                    <Input
                      value={s.subject}
                      maxLength={200}
                      onChange={(e) => setStep(i, { ...s, subject: e.target.value })}
                    />
                  </Field>
                ) : (
                  <Field label={t('message')} required>
                    <Textarea
                      value={s.message}
                      rows={2}
                      maxLength={300}
                      onChange={(e) => setStep(i, { ...s, message: e.target.value })}
                    />
                  </Field>
                )}
              </li>
            ))}
          </ol>
          {draft.steps.length < AUTOMATION_LIMITS.sequenceSteps ? (
            <Button
              className="mt-3"
              variant="tertiary"
              icon={Plus}
              onClick={() => change({ steps: [...draft.steps, defaultStep('send_email')] })}
            >
              {t('addStep')}
            </Button>
          ) : null}
        </Box>

        <Box title={t('exit')}>
          <div className="space-y-2">
            {EXITS[draft.entityType].map((x) => (
              <label key={x} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={draft.exitConditions.includes(x)}
                  onCheckedChange={(v) =>
                    change({
                      exitConditions:
                        v === true
                          ? [...draft.exitConditions, x]
                          : draft.exitConditions.filter((y) => y !== x),
                    })
                  }
                />
                {t(`exits.${x}`)}
              </label>
            ))}
          </div>
        </Box>

        <Box title={t('window')}>
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-wrap gap-2">
              {[1, 2, 3, 4, 5, 6, 7].map((d) => (
                <label key={d} className="flex items-center gap-1 text-sm">
                  <Checkbox
                    checked={draft.sendWindow.days.includes(d)}
                    onCheckedChange={(v) => {
                      const days =
                        v === true
                          ? [...draft.sendWindow.days, d].sort()
                          : draft.sendWindow.days.filter((x) => x !== d);
                      if (days.length > 0) change({ sendWindow: { ...draft.sendWindow, days } });
                    }}
                  />
                  {t(`weekdays.${d}`)}
                </label>
              ))}
            </div>
            <Field label={t('from')} className="w-28">
              <Input
                type="time"
                value={draft.sendWindow.from}
                onChange={(e) =>
                  change({ sendWindow: { ...draft.sendWindow, from: e.target.value } })
                }
              />
            </Field>
            <Field label={t('to')} className="w-28">
              <Input
                type="time"
                value={draft.sendWindow.to}
                onChange={(e) =>
                  change({ sendWindow: { ...draft.sendWindow, to: e.target.value } })
                }
              />
            </Field>
          </div>
          <p className="text-ink-3 mt-2 text-xs">{t('windowHint')}</p>
        </Box>
      </fieldset>
      {deleting && sequence ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setDeleting(false)}
          title={t('deleteTitle', { name: sequence.name })}
          description={t('deleteDescription')}
          confirmLabel={t('delete')}
          danger
          loading={remove.isPending}
          onConfirm={() =>
            remove.mutate(sequence.id, {
              onSuccess: () => {
                toast({ title: t('deleted') });
                router.push('/automations?tab=sequences');
              },
              onError: showError,
            })
          }
        />
      ) : null}
    </div>
  );
}

function Box({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-line bg-surface rounded-lg border p-4">
      <h2 className="mb-3 text-xs font-semibold tracking-wide uppercase">{title}</h2>
      {children}
    </section>
  );
}
