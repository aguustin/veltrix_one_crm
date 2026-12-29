'use client';

import type { CommentDto, CommentPage, CommentTarget, RichTextNode } from '@crm/contracts';
import {
  Banner,
  Button,
  EmptyState,
  IconButton,
  Menu,
  MenuItem,
  MenuSeparator,
  RichText,
  RichTextEditor,
  Skeleton,
} from '@crm/ui';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Ellipsis, MessagesSquare, Pencil, Reply, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { LoadError } from '@/components/load-error';
import { api } from '@/lib/client-api';
import { useMentionSearch } from '@/lib/mentions';
import { useErrors } from '@/lib/use-errors';
import { Member, When } from './bits';

const PATH: Record<CommentTarget, string> = {
  customer: 'customers',
  lead: 'leads',
  opportunity: 'opportunities',
  proposal: 'proposals',
  activity: 'activities',
  service: 'services',
};

/** E13: conversación en hilos sobre un registro, con menciones. */
export function Comments({ target, id }: { target: CommentTarget; id: string }) {
  const t = useTranslations('comments');
  const queryKey = ['comments', target, id];
  const comments = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }) =>
      api<CommentPage>(
        `${PATH[target]}/${id}/comments${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ''}`,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const threads = comments.data?.pages.flatMap((p) => p.items) ?? [];
  const canComment = comments.data?.pages[0]?.canComment ?? false;
  return (
    <div className="flex flex-col gap-4">
      {canComment ? <CommentComposer target={target} id={id} /> : null}
      {comments.error && !comments.data ? (
        <LoadError error={comments.error} retry={comments.refetch} />
      ) : comments.isPending ? (
        <Skeleton className="h-24 w-full" />
      ) : threads.length === 0 ? (
        <EmptyState icon={MessagesSquare} title={t('empty')} description={t('emptyBody')} />
      ) : (
        <ul className="flex flex-col gap-3">
          {threads.map((thread) => (
            <li key={thread.id} className="flex flex-col gap-2">
              <CommentCard comment={thread} target={target} id={id} canReply={canComment} />
              {thread.replies.length > 0 ? (
                <ul className="border-line ml-4 flex flex-col gap-2 border-l pl-3">
                  {thread.replies.map((r) => (
                    <li key={r.id}>
                      <CommentCard comment={r} target={target} id={id} canReply={false} />
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {comments.hasNextPage ? (
        <div className="flex justify-center">
          <Button
            loading={comments.isFetchingNextPage}
            onClick={() => void comments.fetchNextPage()}
          >
            {t('more')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function CommentComposer({
  target,
  id,
  parentId,
  onDone,
}: {
  target: CommentTarget;
  id: string;
  parentId?: string;
  onDone?: () => void;
}) {
  const t = useTranslations('comments');
  const client = useQueryClient();
  const { showError } = useErrors();
  const mentions = useMentionSearch(target, id);
  const [round, setRound] = useState(0);
  const [body, setBody] = useState<RichTextNode | null>(null);
  const [unnotified, setUnnotified] = useState<string[]>([]);
  const create = useMutation({
    mutationFn: () =>
      api<CommentDto>(`${PATH[target]}/${id}/comments`, {
        method: 'POST',
        body: { body, ...(parentId ? { parentId } : {}) },
      }),
    onSuccess: async (saved) => {
      setBody(null);
      setRound((n) => n + 1);
      setUnnotified(saved.unnotified.map((m) => m.name));
      await client.invalidateQueries({ queryKey: ['comments', target, id] });
      onDone?.();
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
        autoFocus={Boolean(parentId)}
        label={t(parentId ? 'reply' : 'new')}
        placeholder={t('placeholder')}
        onChange={(doc, isEmpty) => setBody(isEmpty ? null : doc)}
        onSubmit={submit}
        mentions={mentions}
      />
      {unnotified.length > 0 ? (
        <Banner tone="warn">{t('unnotified', { names: unnotified.join(', ') })}</Banner>
      ) : null}
      <div className="flex justify-end gap-2">
        {onDone ? <Button onClick={onDone}>{t('cancel')}</Button> : null}
        <Button variant="primary" disabled={!body} loading={create.isPending} onClick={submit}>
          {t(parentId ? 'sendReply' : 'send')}
        </Button>
      </div>
    </div>
  );
}

function CommentCard({
  comment: c,
  target,
  id,
  canReply,
}: {
  comment: CommentDto;
  target: CommentTarget;
  id: string;
  canReply: boolean;
}) {
  const t = useTranslations();
  const client = useQueryClient();
  const { showError } = useErrors();
  const mentions = useMentionSearch(target, id);
  const [editing, setEditing] = useState(false);
  const [replying, setReplying] = useState(false);
  const [body, setBody] = useState<RichTextNode | null>(c.body);
  const refresh = () => client.invalidateQueries({ queryKey: ['comments', target, id] });
  const update = useMutation({
    mutationFn: () => api<CommentDto>(`comments/${c.id}`, { method: 'PATCH', body: { body } }),
    onSuccess: () => setEditing(false),
    onError: showError,
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: () => api(`comments/${c.id}`, { method: 'DELETE' }),
    onError: showError,
    onSettled: refresh,
  });
  return (
    <article className="border-line-strong bg-surface rounded-md border p-3">
      <header className="mb-1.5 flex flex-wrap items-center gap-2 text-sm">
        <Member member={c.author} />
        <span className="text-ink-3 text-xs">
          <When iso={c.createdAt} />
          {c.editedAt ? ` · ${t('comments.edited')}` : null}
        </span>
        {(c.can.edit || c.can.delete) && !editing ? (
          <span className="ml-auto">
            <Menu
              trigger={
                <IconButton
                  icon={Ellipsis}
                  size="sm"
                  label={t('comments.actions')}
                  tooltip={false}
                />
              }
            >
              {c.can.edit ? (
                <MenuItem icon={Pencil} onSelect={() => setEditing(true)}>
                  {t('common.edit')}
                </MenuItem>
              ) : null}
              {c.can.delete ? (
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
      {editing && c.body ? (
        <div className="flex flex-col gap-2">
          <RichTextEditor
            autoFocus
            label={t('comments.edit')}
            initial={c.body}
            onChange={(doc, isEmpty) => setBody(isEmpty ? null : doc)}
            onSubmit={() => body && update.mutate()}
            mentions={mentions}
          />
          <div className="flex justify-end gap-2">
            <Button onClick={() => setEditing(false)}>{t('common.cancel')}</Button>
            <Button
              variant="primary"
              disabled={!body}
              loading={update.isPending}
              onClick={() => update.mutate()}
            >
              {t('common.save')}
            </Button>
          </div>
        </div>
      ) : c.body ? (
        <RichText doc={c.body} />
      ) : (
        <p className="text-ink-3 text-sm italic">{t('comments.deleted')}</p>
      )}
      {c.unnotified.length > 0 ? (
        <p className="text-warn mt-1 text-xs">
          {t('comments.unnotified', { names: c.unnotified.map((m) => m.name).join(', ') })}
        </p>
      ) : null}
      {canReply && c.body && !editing ? (
        replying ? (
          <div className="mt-2">
            <CommentComposer
              target={target}
              id={id}
              parentId={c.id}
              onDone={() => setReplying(false)}
            />
          </div>
        ) : (
          <Button
            size="sm"
            variant="tertiary"
            icon={Reply}
            className="mt-1"
            onClick={() => setReplying(true)}
          >
            {t('comments.replyAction')}
          </Button>
        )
      ) : null}
    </article>
  );
}
