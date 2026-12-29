'use client';

import type { ActivityDto, ActivityTemplateDto, ActivityType } from '@crm/contracts';
import { addDays } from '@crm/shared/time';
import { Button, Dialog, Field, Segmented, Select } from '@crm/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toLocal, useActivityTemplates } from '@/lib/activities';
import { TYPE_ICON } from './bits';
import type { Draft } from './draft';
import { ActivityFields, LoggedSwitch } from './form';
import { useActivityForm, type ActivityForm } from './use-activity-form';

export const ACTIVITY_TYPES: ActivityType[] = ['call', 'meeting', 'email', 'task'];

/** Alta y edición. */
export function ActivityDialog({
  initial,
  activity,
  onClose,
  onSaved,
}: {
  initial: Draft;
  activity?: ActivityDto | undefined;
  onClose: () => void;
  onSaved: (saved: ActivityDto) => void;
}) {
  const t = useTranslations();
  const form = useActivityForm({ initial, activity, onSaved });
  const { draft } = form;
  return (
    <Dialog
      open
      size="lg"
      onOpenChange={(open) => !open && onClose()}
      title={t(activity ? 'activities.editTitle' : 'activities.createTitle')}
      dirty={form.dirty}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button type="submit" form="activity" variant="primary" loading={form.saving}>
            {t(activity ? 'common.save' : draft.logged ? 'activities.log' : 'activities.schedule')}
          </Button>
        </>
      }
    >
      <form
        id="activity"
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          form.submit();
        }}
      >
        {activity ? null : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Segmented
                label={t('activities.fields.type')}
                value={draft.type}
                onChange={(type) =>
                  form.setKind({ type, logged: type === 'task' ? false : draft.logged })
                }
                options={ACTIVITY_TYPES.map((x) => ({
                  value: x,
                  label: t(`activities.types.${x}`),
                  icon: TYPE_ICON[x],
                }))}
              />
              {draft.type === 'task' ? null : <LoggedSwitch form={form} />}
            </div>
            {draft.logged ? null : <TemplateSelect form={form} />}
          </>
        )}
        {/* Una plantilla puede traer campos que estaban ocultos. */}
        <ActivityFields key={form.round} form={form} />
      </form>
    </Dialog>
  );
}

/** Rellena asunto, descripción, duración, categoría, prioridad y vencimiento. */
function TemplateSelect({ form }: { form: ActivityForm }) {
  const t = useTranslations('activities');
  const { data: templates = [] } = useActivityTemplates(true);
  const [chosen, setChosen] = useState('');
  if (templates.length === 0) return null;
  const { draft, defaults } = form;
  const apply = (x: ActivityTemplateDto) => {
    const today = toLocal(defaults.now.toISOString(), defaults.timezone).date;
    const { customers, participants, owner } = draft;
    form.replace(
      form.blank({
        type: x.type,
        customers,
        participants,
        owner,
        subject: x.subject,
        description: x.description,
        categoryId: x.categoryId,
        priority: x.priority,
        ...(x.durationMinutes ? { duration: String(x.durationMinutes) } : {}),
        ...(x.defaultDueOffsetDays === null
          ? {}
          : { date: addDays(today, x.defaultDueOffsetDays) }),
      }),
    );
  };
  return (
    <Field label={t('template')}>
      <Select
        value={chosen}
        onChange={(e) => {
          setChosen(e.target.value);
          const found = templates.find((x) => x.id === e.target.value);
          if (found) apply(found);
        }}
      >
        <option value="">{t('noTemplate')}</option>
        {templates.map((x) => (
          <option key={x.id} value={x.id}>
            {x.name}
          </option>
        ))}
      </Select>
    </Field>
  );
}
