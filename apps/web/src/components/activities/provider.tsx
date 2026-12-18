'use client';

import type { ActivityDto, ActivityRow, CustomerDto } from '@crm/contracts';
import { Dialog, Drawer, Field } from '@crm/ui';
import { useQueryClient } from '@tanstack/react-query';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { NoteComposer } from '@/components/customers/notes';
import { customerRef } from '@/lib/records';
import { CustomerSelect } from '@/components/customers/pickers';
import { useSession } from '@/components/session';
import { asksOutcome, toLocal, useActivityActions, useTimezone } from '@/lib/activities';
import { CompleteDialog, FollowUp } from './complete';
import { ActivityDialog } from './dialog';
import { blankDraft, draftOf, linksOf, type Draft, type NamedRecord } from './draft';
import { ActivityPanel } from './panel';
import { ScopeDialog } from './scope-dialog';
import { ActivityUiContext, type ActivityUi, type PanelTab } from './ui-context';
import { useDraftDefaults } from './use-draft-defaults';

type Open =
  | { kind: 'form'; initial: Draft; activity?: ActivityDto }
  | { kind: 'complete'; activity: ActivityRow }
  | { kind: 'followUp'; activity: ActivityRow }
  | { kind: 'remove'; activity: ActivityRow; onDone?: (() => void) | undefined }
  | { kind: 'note'; record: NamedRecord | null };

/** Menos que esto es una llamada que no llegó a hacerse. */
const MIN_CALL_MS = 5_000;
const MAX_CALL_MS = 3 * 60 * 60_000;
const RECORD_PATH = /^\/customers\/([0-9a-f-]{36})$/;

export function ActivityUiProvider({ children }: { children: ReactNode }) {
  const t = useTranslations();
  const client = useQueryClient();
  const pathname = usePathname();
  const { can } = useSession();
  const timezone = useTimezone();
  const defaults = useDraftDefaults();
  const { remove, setStatus } = useActivityActions();
  const [viewing, setViewing] = useState<{ id: string; tab: PanelTab } | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const call = useRef<{ record: NamedRecord; at: number } | null>(null);
  const close = () => setOpen(null);

  // Al cambiar de pantalla, el panel que quedó abierto ya no corresponde.
  useEffect(() => setViewing(null), [pathname]);

  /** Registros de la ficha abierta. */
  const current = () => {
    const id = RECORD_PATH.exec(pathname)?.[1];
    const customer = id ? client.getQueryData<CustomerDto>(['customer', id]) : undefined;
    return customer ? linksOf(customer) : [];
  };

  const ui: ActivityUi = {
    open: (id, tab = 'details') => setViewing({ id, tab }),
    create: (initial = {}) =>
      setOpen({
        kind: 'form',
        initial: blankDraft({ customers: current(), ...initial }, defaults),
      }),
    edit: (activity) => setOpen({ kind: 'form', activity, initial: draftOf(activity, timezone) }),
    toggle: (activity) => {
      if (activity.status === 'planned' && asksOutcome(activity.type))
        setOpen({ kind: 'complete', activity });
      else
        setStatus.mutate({
          activity,
          status: activity.status === 'completed' ? 'planned' : 'completed',
        });
    },
    remove: (activity, onDone) => {
      if (activity.recurring) return setOpen({ kind: 'remove', activity, onDone });
      remove.mutate({ id: activity.id }, { onSuccess: onDone });
    },
    note: () => setOpen({ kind: 'note', record: current()[0] ?? null }),
    called: (record) => {
      call.current = { record, at: Date.now() };
    },
  };
  // El contexto no cambia con cada apertura: las listas largas no vuelven a dibujarse.
  const latest = useRef(ui);
  latest.current = ui;
  const stable = useMemo<ActivityUi>(
    () => ({
      open: (...a) => latest.current.open(...a),
      create: (...a) => latest.current.create(...a),
      edit: (...a) => latest.current.edit(...a),
      toggle: (...a) => latest.current.toggle(...a),
      remove: (...a) => latest.current.remove(...a),
      note: () => latest.current.note(),
      called: (...a) => latest.current.called(...a),
    }),
    [],
  );

  // Al volver de una llamada iniciada desde el CRM, se ofrece registrarla con la hora ya completa.
  const canCreate = can('activities.create');
  useEffect(() => {
    const onVisibility = () => {
      const made = call.current;
      if (document.hidden || !made) return;
      call.current = null;
      const elapsed = Date.now() - made.at;
      if (!canCreate || elapsed < MIN_CALL_MS || elapsed > MAX_CALL_MS) return;
      latest.current.create({
        type: 'call',
        logged: true,
        customers: [made.record],
        ...toLocal(new Date(made.at).toISOString(), timezone),
        duration: String(Math.max(1, Math.round(elapsed / 60_000))),
      });
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [canCreate, timezone]);

  const followUp = (activity: ActivityRow) =>
    setOpen(canCreate ? { kind: 'followUp', activity } : null);

  return (
    <ActivityUiContext.Provider value={stable}>
      {children}
      {viewing ? (
        <Drawer
          open
          onOpenChange={(next) => !next && setViewing(null)}
          title={t('activities.panel')}
          width={520}
        >
          <ActivityPanel
            key={viewing.id}
            id={viewing.id}
            initialTab={viewing.tab}
            onClose={() => setViewing(null)}
          />
        </Drawer>
      ) : null}
      {open?.kind === 'form' ? (
        <ActivityDialog
          initial={open.initial}
          activity={open.activity}
          onClose={close}
          onSaved={(saved) => {
            const isInteraction = !open.activity && saved.status === 'completed';
            if (isInteraction) followUp(saved);
            else close();
          }}
        />
      ) : null}
      {open?.kind === 'complete' ? (
        <CompleteDialog
          activity={open.activity}
          onClose={close}
          onDone={() => followUp(open.activity)}
        />
      ) : null}
      {open?.kind === 'followUp' ? (
        <Dialog
          open
          onOpenChange={(next) => !next && close()}
          title={t('activities.followUp.title')}
          description={open.activity.customers[0]?.name}
        >
          <FollowUp activity={open.activity} onClose={close} />
        </Dialog>
      ) : null}
      {open?.kind === 'remove' ? (
        <ScopeDialog
          title={t('activities.scope.deleteTitle')}
          confirmLabel={t('common.delete')}
          danger
          saving={remove.isPending}
          onClose={close}
          onConfirm={(scope) =>
            remove.mutate(
              { id: open.activity.id, scope },
              {
                onSuccess: () => {
                  open.onDone?.();
                  close();
                },
              },
            )
          }
        />
      ) : null}
      {open?.kind === 'note' ? <NoteDialog record={open.record} onClose={close} /> : null}
    </ActivityUiContext.Provider>
  );
}

/** Nota rápida desde el botón "+": primero, a qué registro corresponde. */
function NoteDialog({ record, onClose }: { record: NamedRecord | null; onClose: () => void }) {
  const t = useTranslations();
  const [id, setId] = useState(record?.id ?? null);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} title={t('notes.new')}>
      <div className="flex flex-col gap-4">
        <Field label={t('notes.record')} required>
          <CustomerSelect
            value={id}
            onChange={setId}
            {...(record ? { selectedLabel: record.name } : {})}
          />
        </Field>
        {id ? <NoteComposer key={id} record={customerRef(id)} onSaved={onClose} /> : null}
      </div>
    </Dialog>
  );
}
