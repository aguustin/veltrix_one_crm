'use client';

import type { ActivityRow, ActivityType } from '@crm/contracts';
import { Button, Segmented } from '@crm/ui';
import { StickyNote } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { NoteComposer } from '@/components/customers/notes';
import { useSession } from '@/components/session';
import type { RecordTarget } from '@/lib/records';
import { TYPE_ICON } from './bits';
import { FollowUpBanner } from './complete';
import { blankDraft, type Draft } from './draft';
import { ActivityFields, LoggedSwitch } from './form';
import { useActivityForm } from './use-activity-form';
import { useDraftDefaults } from './use-draft-defaults';

type Tab = 'note' | ActivityType;
const TABS: ActivityType[] = ['call', 'meeting', 'email', 'task'];

/** Compositor de la ficha: Nota · Llamada · Reunión · Correo · Tarea (docs/ux-ui.md §6.4). */
export function Composer({
  record,
  links,
}: {
  record: RecordTarget;
  /** Lo que se vincula a cada actividad nueva. */
  links: Pick<Draft, 'customers' | 'leads' | 'opportunities'>;
}) {
  const t = useTranslations('activities');
  const { can } = useSession();
  const canNote = record.canEdit;
  const canLog = can('activities.create');
  const [tab, setTab] = useState<Tab>(canNote ? 'note' : 'call');
  const [logged, setLogged] = useState<ActivityRow | null>(null);
  if (!canNote && !canLog) return null;
  return (
    <section
      aria-label={t('composer')}
      className="border-line-strong flex flex-col gap-3 rounded-md border p-3"
    >
      <div>
        <Segmented<Tab>
          label={t('composer')}
          value={tab}
          onChange={setTab}
          options={[
            ...(canNote ? [{ value: 'note' as const, label: t('note'), icon: StickyNote }] : []),
            ...(canLog
              ? TABS.map((x) => ({ value: x, label: t(`types.${x}`), icon: TYPE_ICON[x] }))
              : []),
          ]}
        />
      </div>
      {logged ? <FollowUpBanner activity={logged} onClose={() => setLogged(null)} /> : null}
      {tab === 'note' ? (
        <NoteComposer record={record} />
      ) : (
        <ActivityComposer key={tab} type={tab} links={links} onLogged={setLogged} />
      )}
    </section>
  );
}

function ActivityComposer({
  type,
  links,
  onLogged,
}: {
  type: ActivityType;
  links: Pick<Draft, 'customers' | 'leads' | 'opportunities'>;
  onLogged: (activity: ActivityRow | null) => void;
}) {
  const t = useTranslations('activities');
  const defaults = useDraftDefaults();
  const blank = (logged: boolean) => blankDraft({ type, logged, ...links }, defaults);
  const form = useActivityForm({
    initial: blank(type !== 'task'),
    onSaved: (saved) => {
      form.reset(blank(form.draft.logged));
      onLogged(saved.status === 'completed' ? saved : null);
    },
  });
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        form.submit();
      }}
    >
      {type === 'call' || type === 'meeting' ? (
        <div>
          <LoggedSwitch form={form} />
        </div>
      ) : null}
      <ActivityFields key={form.round} form={form} compact />
      <div className="flex justify-end">
        <Button type="submit" variant="primary" loading={form.saving}>
          {t(form.draft.logged ? 'log' : 'schedule')}
        </Button>
      </div>
    </form>
  );
}
