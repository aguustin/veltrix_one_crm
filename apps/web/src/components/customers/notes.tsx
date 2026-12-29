'use client';

import type { NoteDto, RichTextNode } from '@crm/contracts';
import {
  Badge,
  Button,
  Checkbox,
  IconButton,
  Menu,
  MenuItem,
  MenuSeparator,
  RichText,
  RichTextEditor,
  toast,
} from '@crm/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ellipsis, Lock, Pencil, Pin, PinOff, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api } from '@/lib/client-api';
import { recordKey, recordPath, type RecordTarget } from '@/lib/records';
import { useMentionSearch } from '@/lib/mentions';
import { useErrors } from '@/lib/use-errors';
import { Member, When } from './bits';

/** Una nota cambia la línea de tiempo y las fijadas de la ficha. */
type Target = Pick<RecordTarget, 'type' | 'id'>;

function useNotesRefresh(record: Target) {
  const client = useQueryClient();
  return () =>
    Promise.all(
      ['timeline', 'pinned', 'history'].map((part) =>
        client.invalidateQueries({ queryKey: [...recordKey(record), part] }),
      ),
    );
}

export function NoteComposer({ record, onSaved }: { record: Target; onSaved?: () => void }) {
  const t = useTranslations('notes');
  const { showError } = useErrors();
  const refresh = useNotesRefresh(record);
  // Al guardar se monta un editor nuevo y vacío.
  const [round, setRound] = useState(0);
  const [body, setBody] = useState<RichTextNode | null>(null);
  const [isPrivate, setPrivate] = useState(false);
  const mentions = useMentionSearch(record.type, record.id);
  const create = useMutation({
    mutationFn: () =>
      api<NoteDto>(`${recordPath(record)}/notes`, {
        method: 'POST',
        body: { body, visibility: isPrivate ? 'private' : 'shared' },
      }),
    onSuccess: async () => {
      setBody(null);
      setRound((n) => n + 1);
      await refresh();
      onSaved?.();
    },
    onError: showError,
  });
  const submit = () => {
    if (body && !create.isPending) create.mutate();
  };
  return (
    <div className="flex flex-col gap-2">
      <RichTextEditor
        key={round}
        label={t('new')}
        placeholder={t('placeholder')}
        onChange={(doc, isEmpty) => setBody(isEmpty ? null : doc)}
        onSubmit={submit}
        mentions={isPrivate ? undefined : mentions}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={isPrivate} onCheckedChange={(v) => setPrivate(v === true)} />
          {t('private')}
        </label>
        <Button variant="primary" disabled={!body} loading={create.isPending} onClick={submit}>
          {t('add')}
        </Button>
      </div>
    </div>
  );
}

export function NoteCard({ note, record }: { note: NoteDto; record: Target }) {
  const t = useTranslations();
  const { showError } = useErrors();
  const refresh = useNotesRefresh(record);
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState<RichTextNode | null>(note.body);
  const [isPrivate, setPrivate] = useState(note.visibility === 'private');

  const update = useMutation({
    mutationFn: (patch: object) =>
      api<NoteDto>(`notes/${note.id}`, {
        method: 'PATCH',
        body: { ...patch, version: note.version },
      }),
    onSuccess: () => setEditing(false),
    onError: showError,
    onSettled: refresh,
  });
  const restore = useMutation({
    mutationFn: () => api(`notes/${note.id}/restore`, { method: 'POST' }),
    onError: showError,
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: () => api(`notes/${note.id}`, { method: 'DELETE' }),
    onSuccess: () =>
      toast({
        title: t('notes.deleted'),
        action: { label: t('common.undo'), onClick: () => restore.mutate() },
      }),
    onError: showError,
    onSettled: refresh,
  });

  const save = () => {
    if (body) update.mutate({ body, visibility: isPrivate ? 'private' : 'shared' });
  };
  const { can } = note;
  return (
    <article className="border-line-strong bg-surface rounded-md border p-3">
      <header className="mb-1.5 flex flex-wrap items-center gap-2 text-sm">
        <Member member={note.author} />
        <span className="text-ink-3 text-xs">
          <When iso={note.createdAt} />
        </span>
        {note.visibility === 'private' ? (
          <Badge icon={Lock}>{t('notes.privateBadge')}</Badge>
        ) : null}
        {note.isPinned ? (
          <Badge icon={Pin} tone="accent">
            {t('notes.pinned')}
          </Badge>
        ) : null}
        {(can.edit || can.pin || can.delete) && !editing ? (
          <span className="ml-auto">
            <Menu
              trigger={
                <IconButton icon={Ellipsis} size="sm" label={t('notes.actions')} tooltip={false} />
              }
            >
              {can.pin ? (
                <MenuItem
                  icon={note.isPinned ? PinOff : Pin}
                  onSelect={() => update.mutate({ isPinned: !note.isPinned })}
                >
                  {t(note.isPinned ? 'notes.unpin' : 'notes.pin')}
                </MenuItem>
              ) : null}
              {can.edit ? (
                <MenuItem icon={Pencil} onSelect={() => setEditing(true)}>
                  {t('common.edit')}
                </MenuItem>
              ) : null}
              {can.delete ? (
                <>
                  <MenuSeparator />
                  <MenuItem icon={Trash2} danger onSelect={() => remove.mutate()}>
                    {t('common.delete')}
                  </MenuItem>
                </>
              ) : null}
            </Menu>
          </span>
        ) : null}
      </header>
      {editing ? (
        <div className="flex flex-col gap-2">
          <RichTextEditor
            autoFocus
            label={t('notes.edit')}
            initial={note.body}
            onChange={(doc, isEmpty) => setBody(isEmpty ? null : doc)}
            onSubmit={save}
          />
          <div className="flex flex-wrap items-center gap-2">
            <label className="mr-auto flex items-center gap-2 text-sm">
              <Checkbox checked={isPrivate} onCheckedChange={(v) => setPrivate(v === true)} />
              {t('notes.private')}
            </label>
            <Button
              onClick={() => {
                setBody(note.body);
                setPrivate(note.visibility === 'private');
                setEditing(false);
              }}
            >
              {t('ui.cancel')}
            </Button>
            <Button variant="primary" disabled={!body} loading={update.isPending} onClick={save}>
              {t('common.save')}
            </Button>
          </div>
        </div>
      ) : (
        <RichText doc={note.body} />
      )}
    </article>
  );
}

/** Notas fijadas. No ocupa lugar si no hay. */
export function PinnedNotes({ record }: { record: Target }) {
  const t = useTranslations('notes');
  const { data } = useQuery({
    queryKey: [...recordKey(record), 'pinned'],
    queryFn: () => api<{ items: NoteDto[] }>(`${recordPath(record)}/notes/pinned`),
  });
  if (!data?.items.length) return null;
  return (
    <section className="mb-4">
      <h3 className="mb-2 text-sm font-semibold">{t('pinnedTitle')}</h3>
      <div className="flex flex-col gap-2">
        {data.items.map((n) => (
          <NoteCard key={`${n.id}-${n.version}`} note={n} record={record} />
        ))}
      </div>
    </section>
  );
}
