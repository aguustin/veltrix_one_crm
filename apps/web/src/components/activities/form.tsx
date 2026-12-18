'use client';

import type { RichTextNode } from '@crm/contracts';
import { Checkbox, Field, Input, MultiSelect, RichTextEditor, Segmented, Select } from '@crm/ui';
import { ChevronDown } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import { ListSelect, MemberSelect } from '@/components/customers/pickers';
import { useSession } from '@/components/session';
import { asksOutcome } from '@/lib/activities';
import { knownNames } from '@/lib/customers';
import { defaultReminders, type Draft } from './draft';
import { ParticipantsField, RecordsField } from './fields';
import { RecurrenceField } from './recurrence';
import { ScopeDialog } from './scope-dialog';
import type { ActivityForm } from './use-activity-form';

const PRIORITIES = ['low', 'normal', 'high'] as const;
const DAY = 24 * 60;
const TIMED_REMINDERS = [0, 5, 15, 30, 60, 120, DAY, 2 * DAY, 7 * DAY];
const DAY_REMINDERS = [0, DAY, 2 * DAY, 7 * DAY];
const DURATIONS = [5, 15, 30, 45, 60, 90, 120];

/** "15 minutos antes"; en las de día completo, "El día anterior a las 9:00". */
export function useReminderText() {
  const t = useTranslations('activities.reminders');
  return useCallback(
    (minutes: number, allDay: boolean): string => {
      if (allDay) return t('allDay', { days: Math.round(minutes / DAY) });
      if (minutes === 0) return t('atTime');
      if (minutes % DAY === 0) return t('days', { count: minutes / DAY });
      if (minutes % 60 === 0) return t('hours', { count: minutes / 60 });
      return t('minutes', { count: minutes });
    },
    [t],
  );
}

/** Registrar algo que ya pasó o programarlo. */
export function LoggedSwitch({ form }: { form: ActivityForm }) {
  const t = useTranslations('activities');
  const { draft } = form;
  return (
    <Segmented
      label={t('when')}
      value={draft.logged ? 'log' : 'schedule'}
      onChange={(v) => form.setKind({ type: draft.type, logged: v === 'log' })}
      options={[
        { value: 'log', label: t('log') },
        { value: 'schedule', label: t('schedule') },
      ]}
    />
  );
}

/** Campos de una actividad. Los menos usados, detrás de "Más campos". */
export function ActivityFields({
  form,
  compact = false,
}: {
  form: ActivityForm;
  /** En el compositor de la ficha el registro ya se conoce. */
  compact?: boolean;
}) {
  const t = useTranslations();
  const { can } = useSession();
  const reminderText = useReminderText();
  const { draft, set, errorOf, activity } = form;
  const { type, logged } = draft;
  const [more, setMore] = useState(
    () =>
      draft.categoryId !== null ||
      draft.location !== '' ||
      draft.participants.length > 0 ||
      draft.recurrence !== null ||
      draft.description !== null,
  );
  const hasDuration = type === 'call' || type === 'meeting';
  const canAssign = activity ? activity.can.assign : can('activities.assign');
  const canRepeat = !logged && draft.date !== '';
  const reminderOptions = [
    ...new Set([...(draft.allDay ? DAY_REMINDERS : TIMED_REMINDERS), ...draft.reminders]),
  ].sort((a, b) => a - b);
  const linked = draft.customers.length + draft.leads.length + draft.opportunities.length;
  const records = (
    <Field
      label={t('activities.fields.customerIds')}
      hint={type === 'task' && linked === 0 ? t('activities.personalHint') : undefined}
      error={errorOf('customerIds')}
      required={type !== 'task'}
      className="sm:col-span-2"
    >
      <RecordsField
        value={draft.customers}
        onChange={(customers) => set({ customers })}
        leads={draft.leads}
        onLeadsChange={(leads) => set({ leads })}
        opportunities={draft.opportunities}
        onOpportunitiesChange={(opportunities) => set({ opportunities })}
      />
    </Field>
  );

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field
        label={t('activities.fields.subject')}
        required={type === 'task'}
        error={errorOf('subject')}
        className="sm:col-span-2"
      >
        <Input
          autoFocus={!compact}
          maxLength={300}
          value={draft.subject}
          placeholder={form.suggested || undefined}
          onChange={(e) => set({ subject: e.target.value })}
        />
      </Field>
      {compact ? null : records}
      <div className="flex flex-col gap-1.5">
        <Field
          label={t(
            logged
              ? 'activities.fields.completedAt'
              : type === 'meeting'
                ? 'activities.fields.startAt'
                : 'activities.fields.dueAt',
          )}
          required={type !== 'task'}
          error={errorOf('at')}
        >
          <span className="flex gap-2">
            <Input
              type="date"
              aria-label={t('activities.fields.date')}
              className="min-w-0 flex-1"
              value={draft.date}
              onChange={(e) => set({ date: e.target.value })}
            />
            {draft.allDay ? null : (
              <Input
                type="time"
                aria-label={t('activities.fields.time')}
                className="w-28 shrink-0"
                value={draft.time}
                onChange={(e) => set({ time: e.target.value })}
              />
            )}
          </span>
        </Field>
        {logged ? null : (
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={draft.allDay}
              onCheckedChange={(v) => {
                const allDay = v === true;
                set({
                  allDay,
                  time: draft.time || '09:00',
                  // Las anticipaciones de una hora no sirven para un día completo, ni al revés.
                  reminders:
                    draft.reminders.length > 0
                      ? defaultReminders(allDay, form.defaults.reminder ?? 15)
                      : [],
                });
              }}
            />
            {t('activities.allDay')}
          </label>
        )}
      </div>
      {hasDuration && !draft.allDay ? (
        <Field label={t('activities.fields.durationMinutes')} error={errorOf('durationMinutes')}>
          <Input
            type="number"
            min={1}
            max={20160}
            list="activity-durations"
            inputMode="numeric"
            value={draft.duration}
            onChange={(e) => set({ duration: e.target.value })}
          />
          <datalist id="activity-durations">
            {DURATIONS.map((d) => (
              <option key={d} value={d} />
            ))}
          </datalist>
        </Field>
      ) : null}
      {logged && asksOutcome(type) ? (
        <Field label={t('activities.fields.outcomeId')} error={errorOf('outcomeId')}>
          <ListSelect
            list={type === 'call' ? 'call_outcome' : 'meeting_outcome'}
            value={draft.outcomeId}
            onChange={(outcomeId) => set({ outcomeId })}
          />
        </Field>
      ) : null}
      {type === 'call' || type === 'email' ? (
        <Field label={t('activities.fields.direction')}>
          <Select
            value={draft.direction}
            onChange={(e) => set({ direction: e.target.value as Draft['direction'] })}
          >
            <option value="outbound">{t('activities.directions.outbound')}</option>
            <option value="inbound">{t('activities.directions.inbound')}</option>
          </Select>
        </Field>
      ) : null}
      {logged ? null : (
        <>
          <Field label={t('activities.fields.priority')}>
            <Select
              value={draft.priority}
              onChange={(e) => set({ priority: e.target.value as Draft['priority'] })}
            >
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {t(`activities.priorities.${p}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('activities.fields.ownerId')} error={errorOf('ownerId')}>
            <MemberSelect
              value={draft.owner.id}
              selectedLabel={draft.owner.name}
              disabled={!canAssign}
              onChange={(id) => id && set({ owner: { id, name: knownNames.get(id) ?? '' } })}
            />
          </Field>
          {draft.date ? (
            <Field label={t('activities.fields.reminders')} error={errorOf('reminders')}>
              <MultiSelect
                options={reminderOptions.map((m) => ({
                  value: String(m),
                  label: reminderText(m, draft.allDay),
                }))}
                value={draft.reminders.map(String)}
                onChange={(v) => set({ reminders: v.map(Number).slice(0, 5) })}
                placeholder={t('activities.noReminders')}
              />
            </Field>
          ) : null}
        </>
      )}
      <div className="sm:col-span-2">
        <button
          type="button"
          aria-expanded={more}
          onClick={() => setMore((v) => !v)}
          className="text-ink-2 hover:text-ink inline-flex items-center gap-1 rounded-sm text-sm font-medium"
        >
          <ChevronDown size={14} aria-hidden className={more ? 'rotate-180' : undefined} />
          {t(more ? 'activities.lessFields' : 'activities.moreFields')}
        </button>
      </div>
      {more ? (
        <>
          {compact ? records : null}
          {canRepeat ? (
            <RecurrenceField
              key={form.round}
              value={draft.recurrence}
              date={draft.date}
              onChange={(recurrence) => set({ recurrence })}
              errorOf={errorOf}
            />
          ) : null}
          <Field label={t('activities.fields.categoryId')} error={errorOf('categoryId')}>
            <ListSelect
              list="activity_category"
              value={draft.categoryId}
              onChange={(categoryId) => set({ categoryId })}
            />
          </Field>
          {type === 'meeting' ? (
            <Field label={t('activities.fields.location')} error={errorOf('location')}>
              <Input
                maxLength={500}
                value={draft.location}
                onChange={(e) => set({ location: e.target.value })}
              />
            </Field>
          ) : null}
          {type === 'task' && linked === 0 ? null : (
            <Field
              label={t('activities.fields.participants')}
              error={errorOf('participants')}
              className="sm:col-span-2"
            >
              <ParticipantsField
                value={draft.participants}
                onChange={(participants) => set({ participants })}
              />
            </Field>
          )}
        </>
      ) : null}
      {more || logged ? (
        <div className="flex flex-col gap-1 sm:col-span-2">
          <span className="text-sm font-medium">{t('activities.fields.description')}</span>
          <RichTextEditor
            key={form.round}
            label={t('activities.fields.description')}
            {...(draft.description ? { initial: draft.description } : {})}
            onChange={(doc, isEmpty) =>
              set({ description: isEmpty ? null : (doc as RichTextNode) })
            }
            onSubmit={() => form.submit()}
          />
        </div>
      ) : null}
      {form.askingScope ? (
        <ScopeDialog
          title={t('activities.scope.editTitle')}
          confirmLabel={t('common.save')}
          saving={form.saving}
          // Cambiar la repetición afecta, como mínimo, a las siguientes.
          {...(form.ruleChanged ? { scopes: ['following', 'all'] as const } : {})}
          onClose={form.cancelScope}
          onConfirm={form.submit}
        />
      ) : null}
    </div>
  );
}
