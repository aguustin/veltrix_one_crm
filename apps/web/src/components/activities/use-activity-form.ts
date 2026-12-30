'use client';

import {
  CreateActivitySchema,
  UpdateActivitySchema,
  type ActivityDto,
  type SeriesScope,
} from '@crm/contracts';
import { toast } from '@crm/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import { refreshActivities, useActivityActions, useTimezone } from '@/lib/activities';
import { api } from '@/lib/client-api';
import { useFormErrors } from '@/lib/use-form-errors';
import { blankDraft, defaultReminders, suggestedTime, toBody, type Draft } from './draft';
import { useDraftDefaults } from './use-draft-defaults';
import { track } from '@/lib/usage';

export type ActivityForm = ReturnType<typeof useActivityForm>;

/** Estado y guardado del formulario, en el diálogo y en el compositor de la ficha. */
export function useActivityForm({
  initial,
  activity,
  onSaved,
}: {
  initial: Draft;
  /** Al editar. */
  activity?: ActivityDto | undefined;
  onSaved: (saved: ActivityDto) => void;
}) {
  const t = useTranslations();
  const client = useQueryClient();
  const timezone = useTimezone();
  const defaults = useDraftDefaults();
  const { errorOf, check, fromApi, clear } = useFormErrors();
  const { remove } = useActivityActions();
  const [draft, setDraft] = useState(initial);
  const [base, setBase] = useState(initial);
  /** Cambia cuando el contenido viene de afuera, para montar de nuevo el editor de texto. */
  const [round, setRound] = useState(0);
  const [askingScope, setAskingScope] = useState(false);

  const set = useCallback((patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch })), []);
  const replace = useCallback((next: Draft) => {
    setDraft(next);
    setRound((n) => n + 1);
  }, []);
  const reset = useCallback(
    (next: Draft) => {
      replace(next);
      setBase(next);
      clear();
    },
    [replace, clear],
  );

  const save = useMutation({
    mutationFn: (body: object) =>
      activity
        ? api<ActivityDto>(`activities/${activity.id}`, { method: 'PATCH', body })
        : api<ActivityDto>('activities', { method: 'POST', body }),
    onSuccess: (saved) => {
      if (!activity) track('activity_created');
      setAskingScope(false);
      toast(
        activity
          ? { title: t('common.saved') }
          : {
              title: t(draft.logged ? 'activities.logged' : 'activities.created'),
              action: {
                label: t('common.undo'),
                onClick: () =>
                  remove.mutate({ id: saved.id, scope: saved.recurring ? 'all' : 'this' }),
              },
            },
      );
      onSaved(saved);
    },
    onError: (error) => {
      setAskingScope(false);
      fromApi(error);
    },
    onSettled: () => refreshActivities(client),
  });

  const ruleChanged = JSON.stringify(draft.recurrence) !== JSON.stringify(base.recurrence);
  const suggested =
    draft.type === 'task'
      ? ''
      : (draft.customers[0] ?? draft.leads[0])
        ? t(`activities.defaultSubjects.${draft.type}`, {
            name: (draft.customers[0] ?? draft.leads[0])!.name,
          })
        : t(`activities.types.${draft.type}`);

  const submit = (scope?: SeriesScope) => {
    const zone = draft.allDay && activity ? activity.timezone : timezone;
    const body = toBody({ ...draft, subject: draft.subject.trim() || suggested }, zone);
    if (!activity) {
      const repeats = draft.recurrence && !draft.logged && draft.date;
      const valid = check(CreateActivitySchema, {
        ...body,
        type: draft.type,
        status: draft.logged ? 'completed' : 'planned',
        ...(repeats ? { recurrence: draft.recurrence } : {}),
      });
      if (valid) save.mutate(valid);
      return;
    }
    const valid = check(UpdateActivitySchema, {
      ...body,
      version: activity.version,
      scope: scope ?? 'this',
      ...(ruleChanged ? { recurrence: draft.recurrence } : {}),
    });
    if (!valid) setAskingScope(false);
    // De una serie se pregunta qué ocurrencias cambian.
    else if (activity.recurring && activity.status === 'planned' && !scope) setAskingScope(true);
    else save.mutate(valid);
  };

  /** Cambiar el tipo o si ya ocurrió propone otra fecha, salvo que ya se haya elegido una. */
  const setKind = (patch: Pick<Draft, 'type' | 'logged'>) =>
    setDraft((d) => {
      const before = suggestedTime(d.type, d.logged, defaults);
      const isUntouched = d.date === before.date && d.allDay === before.allDay;
      const next = {
        ...d,
        ...patch,
        ...(isUntouched || d.logged !== patch.logged
          ? suggestedTime(patch.type, patch.logged, defaults)
          : {}),
      };
      return {
        ...next,
        duration: d.duration || (patch.type === 'meeting' ? '60' : ''),
        outcomeId: d.type === patch.type ? d.outcomeId : null,
        reminders:
          next.allDay === d.allDay ? d.reminders : defaultReminders(next.allDay, defaults.reminder),
      };
    });

  return {
    activity,
    draft,
    /** Asunto que se guarda si no se escribe uno. */
    suggested,
    defaults,
    round,
    errorOf,
    saving: save.isPending,
    dirty: JSON.stringify(draft) !== JSON.stringify(base) && !save.isSuccess,
    ruleChanged,
    askingScope,
    set,
    setKind,
    replace,
    reset,
    blank: (patch: Partial<Draft>) => blankDraft(patch, defaults),
    submit,
    cancelScope: () => setAskingScope(false),
  };
}
