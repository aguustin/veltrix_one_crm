'use client';

import {
  MAILBOX_BACKFILL_DAYS,
  MailboxExclusion,
  type MailboxConnection,
  type MailboxProvider,
} from '@crm/contracts';
import { Badge, Banner, Button, Card, ConfirmDialog, Field, Input, Skeleton, toast } from '@crm/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { z } from 'zod';
import { Chips } from '@/components/activities/fields';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import {
  useDisconnectMailbox,
  useMyMailbox,
  useStartMailbox,
  useUpdateMailbox,
} from '@/lib/mailbox';
import { useFormat } from '@/lib/use-format';
import { useFormErrors } from '@/lib/use-form-errors';

const ExclusionInput = z.object({ exclusion: MailboxExclusion });

/** E15: buzón de Gmail u Outlook. Se muestra en Preferencias a quien puede enviar correos. */
export function MailboxCard() {
  const { can, hasFeature } = useSession();
  const enabled = can('communication.send') && hasFeature('crm.communication');
  const mine = useMyMailbox(enabled);
  if (!enabled) return null;
  if (mine.data && mine.data.providers.length === 0 && !mine.data.connection) return null;
  return (
    <Card className="mt-4 max-w-160">
      {mine.error ? (
        <LoadError error={mine.error} retry={mine.refetch} />
      ) : !mine.data ? (
        <Skeleton className="h-32" />
      ) : mine.data.connection ? (
        <Connected
          key={mine.data.connection.version}
          connection={mine.data.connection}
          available={mine.data.providers.includes(mine.data.connection.provider)}
        />
      ) : (
        <Connect providers={mine.data.providers} />
      )}
    </Card>
  );
}

function Connect({ providers }: { providers: MailboxProvider[] }) {
  const t = useTranslations('settings.mailbox');
  const start = useStartMailbox();
  const errors = useFormErrors();
  return (
    <div className="flex flex-col gap-3">
      <h2 className="font-semibold">{t('title')}</h2>
      <p className="text-ink-2 text-sm">{t('intro', { days: MAILBOX_BACKFILL_DAYS })}</p>
      <ul className="text-ink-2 list-disc ps-5 text-sm">
        <li>{t('ruleKnown')}</li>
        <li>{t('ruleInternal')}</li>
        <li>{t('ruleSend')}</li>
      </ul>
      <div className="flex flex-wrap gap-2">
        {providers.map((p) => (
          <Button
            key={p}
            variant="primary"
            loading={start.isPending && start.variables === p}
            onClick={() => start.mutate(p, { onError: errors.fromApi })}
          >
            {t(`connect.${p}`)}
          </Button>
        ))}
      </div>
    </div>
  );
}

function Connected({
  connection: c,
  available,
}: {
  connection: MailboxConnection;
  available: boolean;
}) {
  const t = useTranslations('settings.mailbox');
  const ui = useTranslations('ui');
  const f = useFormat();
  const errors = useFormErrors();
  const start = useStartMailbox();
  const save = useUpdateMailbox();
  const disconnect = useDisconnectMailbox();
  const [exclusions, setExclusions] = useState(c.exclusions);
  const [draft, setDraft] = useState('');
  const [confirming, setConfirming] = useState(false);

  const add = () => {
    const parsed = errors.check(ExclusionInput, { exclusion: draft });
    if (!parsed) return;
    if (!exclusions.includes(parsed.exclusion)) setExclusions([...exclusions, parsed.exclusion]);
    setDraft('');
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold">{t('title')}</h2>
        <Badge tone={c.status === 'active' ? 'ok' : 'warn'}>{t(`status.${c.status}`)}</Badge>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-ink-2">{t('account')}</dt>
        <dd>
          {c.address} · {t(`provider.${c.provider}`)}
        </dd>
        <dt className="text-ink-2">{t('lastSync')}</dt>
        <dd>{c.lastSyncedAt ? f.relative(c.lastSyncedAt) : t('pending')}</dd>
        <dt className="text-ink-2">{t('since')}</dt>
        <dd>{f.date(c.syncedFrom)}</dd>
      </dl>
      {c.status === 'reauth_required' ? (
        <Banner tone="warn">
          <div className="flex flex-wrap items-center gap-3">
            <span>{t('reauth')}</span>
            {available ? (
              <Button
                size="sm"
                loading={start.isPending}
                onClick={() => start.mutate(c.provider, { onError: errors.fromApi })}
              >
                {t('reconnect')}
              </Button>
            ) : null}
          </div>
        </Banner>
      ) : c.lastError ? (
        <Banner tone="warn">{t('syncError')}</Banner>
      ) : null}
      {!available ? <Banner tone="info">{t('notInPlan')}</Banner> : null}

      <div className="flex flex-col gap-2">
        <Field
          label={t('exclusions')}
          hint={t('exclusionsHint')}
          error={errors.errorOf('exclusion')}
        >
          <div className="flex max-w-120 gap-2">
            <Input
              value={draft}
              placeholder={t('exclusionPlaceholder')}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  add();
                }
              }}
            />
            <Button onClick={add}>{t('add')}</Button>
          </div>
        </Field>
        <Chips
          items={exclusions.map((x) => ({ key: x, name: x }))}
          onRemove={(key) => setExclusions(exclusions.filter((x) => x !== key))}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          loading={save.isPending}
          onClick={() =>
            save.mutate(
              { exclusions, version: c.version },
              { onSuccess: () => toast({ title: t('saved') }), onError: errors.fromApi },
            )
          }
        >
          {ui('save')}
        </Button>
        <Button variant="tertiary" onClick={() => setConfirming(true)}>
          {t('disconnect')}
        </Button>
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('disconnectTitle')}
        description={t('disconnectBody')}
        confirmLabel={t('disconnect')}
        danger
        loading={disconnect.isPending}
        onConfirm={() =>
          disconnect.mutate(undefined, {
            onSuccess: () => {
              setConfirming(false);
              toast({ title: t('disconnected') });
            },
          })
        }
      />
    </div>
  );
}
