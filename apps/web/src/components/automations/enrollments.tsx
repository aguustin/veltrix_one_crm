'use client';

import type { SequenceEntity } from '@crm/contracts';
import { Badge, Button, Dialog, Field, Select, toast } from '@crm/ui';
import { ListOrdered, Plus } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useSession } from '@/components/session';
import {
  sequenceHref,
  useEnroll,
  useEnrollments,
  useExitEnrollment,
  useSequences,
} from '@/lib/automations';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';

const TONE = { active: 'accent', paused: 'warn', completed: 'ok', exited: 'neutral' } as const;

/** Secuencias del registro en la ficha: en curso y terminadas, con alta y baja manual. */
export function RecordSequences({
  entity,
  recordId,
  canEdit,
}: {
  entity: SequenceEntity;
  recordId: string;
  canEdit: boolean;
}) {
  const t = useTranslations('automations.enrollments');
  const { can, hasFeature } = useSession();
  const visible = hasFeature('crm.automations') && can('automations.view');
  const list = useEnrollments({ recordId }, visible);
  const exit = useExitEnrollment();
  const format = useFormat();
  const { showError } = useErrors();
  const [adding, setAdding] = useState(false);
  if (!visible) return null;
  const items = list.data ?? [];
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium">{t('title')}</h3>
        {canEdit ? (
          <Button size="sm" variant="tertiary" icon={Plus} onClick={() => setAdding(true)}>
            {t('enroll')}
          </Button>
        ) : null}
      </div>
      {items.length === 0 ? <p className="text-ink-3 text-sm">{t('none')}</p> : null}
      <ul className="space-y-2">
        {items.map((e) => (
          <li key={e.id} className="border-line rounded-md border p-2 text-sm">
            <div className="flex items-center justify-between gap-2">
              <Link
                href={sequenceHref(e.sequence.id)}
                className="truncate font-medium hover:underline"
              >
                <ListOrdered size={14} aria-hidden className="text-ink-3 mr-1 inline" />
                {e.sequence.name}
              </Link>
              <Badge tone={TONE[e.status]}>{t(`statuses.${e.status}`)}</Badge>
            </div>
            <p className="text-ink-3 mt-1 text-xs">
              {e.status === 'active' || e.status === 'paused'
                ? t('progress', { step: e.currentStep + 1, total: e.sequence.stepCount }) +
                  (e.nextRunAt ? ` · ${t('next', { at: format.dateTime(e.nextRunAt) })}` : '')
                : e.exitReason
                  ? t(`exitReasons.${e.exitReason}`)
                  : t('completed')}
            </p>
            {e.lastError ? <p className="text-danger text-xs">{e.lastError}</p> : null}
            {e.can.exit ? (
              <Button
                size="sm"
                variant="tertiary"
                className="mt-1"
                loading={exit.isPending}
                onClick={() =>
                  exit.mutate(e.id, {
                    onSuccess: () => toast({ title: t('exited') }),
                    onError: showError,
                  })
                }
              >
                {t('exit')}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {adding ? (
        <EnrollDialog entity={entity} recordId={recordId} onClose={() => setAdding(false)} />
      ) : null}
    </section>
  );
}

function EnrollDialog({
  entity,
  recordId,
  onClose,
}: {
  entity: SequenceEntity;
  recordId: string;
  onClose: () => void;
}) {
  const t = useTranslations('automations.enrollments');
  const sequences = useSequences();
  const enroll = useEnroll();
  const { showError } = useErrors();
  const [sequenceId, setSequenceId] = useState('');
  const options = (sequences.data ?? []).filter(
    (s) => s.entityType === entity && s.status === 'active',
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('enrollTitle')}
      footer={
        <>
          <Button variant="tertiary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            disabled={!sequenceId}
            loading={enroll.isPending}
            onClick={() =>
              enroll.mutate(
                { sequenceId, recordId },
                {
                  onSuccess: () => {
                    toast({ title: t('enrolled') });
                    onClose();
                  },
                  onError: showError,
                },
              )
            }
          >
            {t('enroll')}
          </Button>
        </>
      }
    >
      <Field label={t('sequence')} help={options.length === 0 ? t('noActive') : undefined}>
        <Select value={sequenceId} onChange={(e) => setSequenceId(e.target.value)}>
          <option value="">{t('choose')}</option>
          {options.map((s) => (
            <option key={s.id} value={s.id}>
              {t('option', { name: s.name, steps: s.stepCount })}
            </option>
          ))}
        </Select>
      </Field>
    </Dialog>
  );
}
