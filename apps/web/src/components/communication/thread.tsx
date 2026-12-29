'use client';

import type { EmailMessageDto, EmailThreadDto } from '@crm/contracts';
import { Badge, Button, ConfirmDialog, Dialog, Drawer, RichText, Skeleton, toast } from '@crm/ui';
import { Eye, Link2, MousePointerClick, Paperclip, Reply } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ActivityRecords } from '@/components/activities/bits';
import { RecordsField } from '@/components/activities/fields';
import type { NamedRecord } from '@/components/activities/draft';
import { Member } from '@/components/customers/bits';
import { LoadError } from '@/components/load-error';
import { attachmentUrl, useCancelScheduled, useThread, useUpdateLinks } from '@/lib/communication';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';
import { EmailStatusBadge } from './bits';
import { ComposeDialog } from './composer';

/** Hilo abierto desde la lista o desde la bitácora de un registro. */
export function ThreadPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations('communication.thread');
  const thread = useThread(id);
  const [replying, setReplying] = useState(false);
  const [linking, setLinking] = useState(false);
  const data = thread.data;
  return (
    <Drawer
      open
      width={680}
      onOpenChange={(o) => !o && onClose()}
      title={data ? <span className="truncate">{data.subject}</span> : t('title')}
      {...(data?.can.send
        ? {
            footer: (
              <Button variant="primary" icon={Reply} onClick={() => setReplying(true)}>
                {t('reply')}
              </Button>
            ),
          }
        : {})}
    >
      {thread.error ? (
        <LoadError error={thread.error} retry={thread.refetch} />
      ) : !data ? (
        <Skeleton className="h-64" />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <ActivityRecords activity={data} />
            {data.can.link ? (
              <Button variant="tertiary" size="sm" icon={Link2} onClick={() => setLinking(true)}>
                {t('editLinks')}
              </Button>
            ) : null}
          </div>
          {data.customers.length + data.leads.length + data.opportunities.length === 0 ? (
            <p className="text-ink-2 text-sm">{t('unlinkedHint')}</p>
          ) : null}
          <ol className="flex flex-col gap-3">
            {data.messages.map((m) => (
              <li key={m.id}>
                <Message thread={data} message={m} />
              </li>
            ))}
          </ol>
        </div>
      )}
      {replying && data ? (
        <ComposeDialog origin={{ thread: data }} onClose={() => setReplying(false)} />
      ) : null}
      {linking && data ? <LinksDialog thread={data} onClose={() => setLinking(false)} /> : null}
    </Drawer>
  );
}

const who = (a: { address: string; name: string | null }) =>
  a.name ? `${a.name} <${a.address}>` : a.address;

function Message({ thread, message: m }: { thread: EmailThreadDto; message: EmailMessageDto }) {
  const t = useTranslations('communication.thread');
  const format = useFormat();
  const { showError } = useErrors();
  const cancel = useCancelScheduled();
  const [confirming, setConfirming] = useState(false);
  const download = (fileId: string) =>
    attachmentUrl(thread.id, fileId).then(
      ({ url }) => window.open(url, '_blank', 'noopener'),
      showError,
    );
  return (
    <article
      className={
        m.direction === 'inbound'
          ? 'border-line bg-surface rounded-md border p-3'
          : 'border-line bg-muted/40 rounded-md border p-3'
      }
    >
      <header className="mb-2 flex flex-wrap items-start gap-x-3 gap-y-1 text-sm">
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{who(m.from)}</p>
          <p className="text-ink-2 truncate text-xs">
            {t('toList', { list: m.to.map(who).join(', ') })}
            {m.cc.length > 0 ? ` · ${t('ccList', { list: m.cc.map(who).join(', ') })}` : ''}
            {m.bcc.length > 0 ? ` · ${t('bccList', { list: m.bcc.map(who).join(', ') })}` : ''}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {m.status !== 'received' ? <EmailStatusBadge status={m.status} /> : null}
          <time dateTime={m.at} className="text-ink-2 text-xs">
            {format.dateTime(m.at)}
          </time>
        </div>
      </header>
      {m.status === 'scheduled' && m.scheduledAt ? (
        <p className="text-ink-2 mb-2 text-xs">
          {t('scheduledFor', { when: format.dateTime(m.scheduledAt) })}
        </p>
      ) : null}
      {m.errorDetail && (m.status === 'failed' || m.status === 'bounced') ? (
        <p className="text-danger mb-2 text-xs">
          {t.has(`failure.${m.errorDetail}`) ? t(`failure.${m.errorDetail}`) : m.errorDetail}
        </p>
      ) : null}
      <Body message={m} />
      {m.attachments.length > 0 ? (
        <ul className="mt-3 flex flex-wrap gap-2">
          {m.attachments.map((f) => (
            <li key={f.id}>
              <Button
                size="sm"
                icon={Paperclip}
                disabled={f.scanStatus !== 'clean'}
                onClick={() => void download(f.id)}
                {...(f.scanStatus !== 'clean' ? { title: t(`scan.${f.scanStatus}`) } : {})}
              >
                {f.filename}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <footer className="text-ink-2 mt-3 flex flex-wrap items-center gap-3 text-xs">
        {m.sentBy ? <Member member={m.sentBy} /> : null}
        {m.tracking ? (
          <>
            <Badge icon={Eye}>{t('opens', { count: m.tracking.openCount })}</Badge>
            <Badge icon={MousePointerClick}>{t('clicks', { count: m.tracking.clickCount })}</Badge>
          </>
        ) : null}
        {m.followUpAt ? <span>{t('followUpAt', { when: format.date(m.followUpAt) })}</span> : null}
        {m.can.cancel ? (
          <Button size="sm" variant="tertiary" onClick={() => setConfirming(true)}>
            {t('cancelScheduled')}
          </Button>
        ) : null}
      </footer>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('cancelTitle')}
        description={t('cancelBody')}
        confirmLabel={t('cancelScheduled')}
        danger
        loading={cancel.isPending}
        onConfirm={() =>
          cancel.mutate(
            { threadId: thread.id, messageId: m.id },
            {
              onSuccess: () => {
                setConfirming(false);
                toast({ title: t('cancelled') });
              },
              onError: showError,
            },
          )
        }
      />
    </article>
  );
}

/**
 * Contenido del mensaje. Lo escrito en el CRM se muestra como texto enriquecido; lo recibido, ya
 * saneado por la API, dentro de un marco aislado: sin scripts y sin cargar imágenes remotas.
 */
function Body({ message: m }: { message: EmailMessageDto }) {
  const t = useTranslations('communication.thread');
  const [height, setHeight] = useState(120);
  if (m.bodyDoc) return <RichText doc={m.bodyDoc} />;
  if (!m.bodyHtml) return <p className="text-sm whitespace-pre-wrap">{m.bodyText}</p>;
  const doc =
    '<!DOCTYPE html><html><head><meta charset="utf-8">' +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: cid:; style-src 'unsafe-inline'">` +
    '<base target="_blank"><style>body{margin:0;font:14px/1.5 system-ui,sans-serif;color:#1f2937;word-break:break-word}img{max-width:100%;height:auto}</style>' +
    `</head><body>${m.bodyHtml}</body></html>`;
  return (
    <iframe
      title={t('messageBody')}
      srcDoc={doc}
      // Sin allow-scripts: el contenido no ejecuta código. allow-same-origin sólo para medir la altura.
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      referrerPolicy="no-referrer"
      className="w-full rounded-sm bg-white"
      style={{ height }}
      onLoad={(e) => {
        const body = e.currentTarget.contentDocument?.body;
        if (body) setHeight(Math.min(Math.max(body.scrollHeight + 16, 60), 2400));
      }}
    />
  );
}

/** Vincula o desvincula el hilo de clientes, oportunidades y leads. */
function LinksDialog({ thread, onClose }: { thread: EmailThreadDto; onClose: () => void }) {
  const t = useTranslations('communication.thread');
  const ui = useTranslations('ui');
  const { showError } = useErrors();
  const update = useUpdateLinks();
  const named = (xs: { id: string; name: string }[]): NamedRecord[] =>
    xs.map((x) => ({ id: x.id, name: x.name }));
  const [customers, setCustomers] = useState(named(thread.customers));
  const [leads, setLeads] = useState(named(thread.leads));
  const [opportunities, setOpportunities] = useState(named(thread.opportunities));
  const diff = (before: { id: string }[], after: NamedRecord[]) => ({
    add: after.filter((x) => !before.some((b) => b.id === x.id)).map((x) => x.id),
    remove: before.filter((b) => !after.some((x) => x.id === b.id)).map((b) => b.id),
  });
  const save = () => {
    const c = diff(thread.customers, customers);
    const l = diff(thread.leads, leads);
    const o = diff(thread.opportunities, opportunities);
    update.mutate(
      {
        id: thread.id,
        add: { customerIds: c.add, leadIds: l.add, opportunityIds: o.add },
        remove: { customerIds: c.remove, leadIds: l.remove, opportunityIds: o.remove },
      },
      {
        onSuccess: () => {
          toast({ title: t('linksSaved') });
          onClose();
        },
        onError: showError,
      },
    );
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('editLinks')}
      description={t('editLinksHint')}
      footer={
        <>
          <Button variant="tertiary" onClick={onClose}>
            {ui('cancel')}
          </Button>
          <Button variant="primary" loading={update.isPending} onClick={save}>
            {ui('save')}
          </Button>
        </>
      }
    >
      <RecordsField
        value={customers}
        onChange={setCustomers}
        leads={leads}
        onLeadsChange={setLeads}
        opportunities={opportunities}
        onOpportunitiesChange={setOpportunities}
      />
    </Dialog>
  );
}
