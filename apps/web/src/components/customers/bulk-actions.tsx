'use client';

import {
  BULK_LIMIT,
  type BulkCustomers,
  type BulkResult,
  type CustomerRow,
  type RelationshipStatus,
} from '@crm/contracts';
import { Button, ConfirmDialog, Dialog, Field, Menu, MenuItem, Switch, toast } from '@crm/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Merge, Tag, Trash2, UserRoundPen } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { refreshCustomers } from '@/lib/customers';
import { useErrors } from '@/lib/use-errors';
import { STATUSES } from './bits';
import { MemberSelect, TagSelect, TeamSelect } from './pickers';

type Action = BulkCustomers['action'];
/** Más allá de esta cantidad, eliminar exige escribir el número (docs/ux-ui.md §6.6). */
const TYPE_TO_CONFIRM = 50;

/** Acciones sobre los registros seleccionados. Cada uno comprueba su permiso en la API. */
export function BulkActions({ rows, clear }: { rows: CustomerRow[]; clear: () => void }) {
  const t = useTranslations('customers.bulk');
  const router = useRouter();
  const client = useQueryClient();
  const { can } = useSession();
  const { showError } = useErrors();
  const [dialog, setDialog] = useState<'assign' | 'tags' | 'delete' | null>(null);
  const count = rows.length;
  const ids = rows.map((r) => r.id);

  const run = useMutation({
    mutationFn: ({ ids: target, action }: { ids: string[]; action: Action }) =>
      api<BulkResult>('customers/bulk', { method: 'POST', body: { ids: target, action } }),
    onSuccess: ({ done, failed }, { action }) => {
      setDialog(null);
      clear();
      const undo =
        action.type === 'delete' && done.length > 0
          ? {
              action: {
                label: t('undo'),
                onClick: () => run.mutate({ ids: done, action: { type: 'restore' } }),
              },
            }
          : {};
      toast({
        title: t(`done.${action.type}`, { count: done.length }),
        ...(failed.length > 0 ? { description: t('failed', { count: failed.length }) } : {}),
        ...undo,
      });
    },
    onError: showError,
    onSettled: () => refreshCustomers(client),
  });
  const submit = (action: Action) => run.mutate({ ids, action });

  if (count > BULK_LIMIT)
    return <span className="text-ink-2 text-sm">{t('limit', { max: BULK_LIMIT })}</span>;

  const [a, b] = rows;
  const mergeable = count === 2 && a?.kind === b?.kind;
  return (
    <>
      {can('customers.assign') ? (
        <Button icon={UserRoundPen} onClick={() => setDialog('assign')}>
          {t('assign')}
        </Button>
      ) : null}
      {can('customers.edit') ? (
        <>
          <Button icon={Tag} onClick={() => setDialog('tags')}>
            {t('tags')}
          </Button>
          <Menu
            align="start"
            trigger={
              <Button>
                {t('status')}
                <ChevronDown size={14} strokeWidth={1.5} aria-hidden />
              </Button>
            }
          >
            <StatusItems
              onPick={(relationshipStatus) => submit({ type: 'status', relationshipStatus })}
            />
          </Menu>
        </>
      ) : null}
      {can('customers.merge') && mergeable ? (
        <Button icon={Merge} onClick={() => router.push(`/customers/merge?a=${a!.id}&b=${b!.id}`)}>
          {t('merge')}
        </Button>
      ) : null}
      {can('customers.delete') ? (
        <Button icon={Trash2} onClick={() => setDialog('delete')}>
          {t('delete')}
        </Button>
      ) : null}

      {dialog === 'assign' ? (
        <AssignDialog
          count={count}
          saving={run.isPending}
          onClose={() => setDialog(null)}
          onSave={submit}
        />
      ) : null}
      {dialog === 'tags' ? (
        <TagsDialog
          count={count}
          saving={run.isPending}
          onClose={() => setDialog(null)}
          onSave={submit}
        />
      ) : null}
      <ConfirmDialog
        open={dialog === 'delete'}
        onOpenChange={(open) => !open && setDialog(null)}
        title={t('deleteTitle', { count })}
        description={t('deleteBody')}
        confirmLabel={t('deleteAction', { count })}
        danger
        loading={run.isPending}
        {...(count > TYPE_TO_CONFIRM
          ? { typeToConfirm: { value: String(count), label: t('typeCount', { count }) } }
          : {})}
        onConfirm={() => submit({ type: 'delete' })}
      />
    </>
  );
}

function StatusItems({ onPick }: { onPick: (status: RelationshipStatus) => void }) {
  const t = useTranslations('customers.statuses');
  return STATUSES.map((s) => (
    <MenuItem key={s} onSelect={() => onPick(s)}>
      {t(s)}
    </MenuItem>
  ));
}

interface DialogProps {
  count: number;
  saving: boolean;
  onClose: () => void;
  onSave: (action: Action) => void;
}

function AssignDialog({ count, saving, onClose, onSave }: DialogProps) {
  const t = useTranslations();
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const [changeTeam, setChangeTeam] = useState(false);
  const [teamId, setTeamId] = useState<string | null>(null);
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('customers.bulk.assignTitle', { count })}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant="primary"
            loading={saving}
            disabled={!ownerId && !changeTeam}
            onClick={() =>
              onSave({
                type: 'assign',
                ...(ownerId ? { ownerId } : {}),
                ...(changeTeam ? { teamId } : {}),
              })
            }
          >
            {t('customers.bulk.assignAction', { count })}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('customers.columns.owner')} hint={t('customers.bulk.ownerHint')}>
          <MemberSelect clearable value={ownerId} onChange={setOwnerId} />
        </Field>
        <Field label={t('customers.bulk.changeTeam')}>
          <Switch checked={changeTeam} onCheckedChange={setChangeTeam} />
        </Field>
        {changeTeam ? (
          <Field label={t('customers.columns.team')}>
            <TeamSelect value={teamId} onChange={setTeamId} />
          </Field>
        ) : null}
      </div>
    </Dialog>
  );
}

function TagsDialog({ count, saving, onClose, onSave }: DialogProps) {
  const t = useTranslations();
  const [add, setAdd] = useState<string[]>([]);
  const [remove, setRemove] = useState<string[]>([]);
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('customers.bulk.tagsTitle', { count })}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant="primary"
            loading={saving}
            disabled={add.length + remove.length === 0}
            onClick={() => onSave({ type: 'tags', add, remove })}
          >
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('customers.bulk.addTags')}>
          <TagSelect
            value={add}
            onChange={(v) => {
              setAdd(v);
              setRemove((all) => all.filter((x) => !v.includes(x)));
            }}
          />
        </Field>
        <Field label={t('customers.bulk.removeTags')}>
          <TagSelect
            value={remove}
            onChange={(v) => {
              setRemove(v);
              setAdd((all) => all.filter((x) => !v.includes(x)));
            }}
          />
        </Field>
      </div>
    </Dialog>
  );
}
