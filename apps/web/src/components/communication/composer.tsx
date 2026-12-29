'use client';

import {
  EMAIL_LIMITS,
  type ComposeContextQuery,
  type ComposeEmail,
  type EmailThreadDto,
  type RichTextNode,
} from '@crm/contracts';
import {
  Banner,
  Button,
  Checkbox,
  Combobox,
  Dialog,
  Field,
  Input,
  RichTextEditor,
  Select,
  Skeleton,
  toast,
  type RichTextDoc,
} from '@crm/ui';
import { Mail, Paperclip } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { Chips, EMAIL } from '@/components/activities/fields';
import { toLocalInput } from '@/components/customers/custom-fields';
import { LoadError } from '@/components/load-error';
import { renderTemplate, useComposeContext, useSendEmail, useTemplates } from '@/lib/communication';
import { useFormErrors } from '@/lib/use-form-errors';
import { localToIso, replySubject, useCanSend } from './bits';

const FOLLOW_UP_DAYS = [2, 3, 5, 7, 14] as const;
const EMPTY: RichTextNode = { type: 'doc', content: [{ type: 'paragraph' }] };

/** Agrega la firma al final, separada por una línea en blanco. */
const withSignature = (doc: RichTextNode, signature: RichTextNode | null): RichTextNode =>
  signature?.content?.length
    ? { ...doc, content: [...(doc.content ?? []), { type: 'paragraph' }, ...signature.content] }
    : doc;

/** Desde dónde se escribe: la ficha (sus registros) o un hilo al que se responde. */
export interface ComposeOrigin {
  customerId?: string;
  leadId?: string;
  opportunityId?: string;
  proposalId?: string;
  /** Persona destinataria por defecto, para las variables de la plantilla. */
  personId?: string;
  thread?: EmailThreadDto;
}

/** Botón "Enviar correo" de una ficha. No aparece sin permiso o sin el módulo. */
export function ComposeButton({
  origin,
  label,
  variant = 'secondary',
}: {
  origin: ComposeOrigin;
  label?: string;
  variant?: 'primary' | 'secondary';
}) {
  const t = useTranslations('communication');
  const canSend = useCanSend();
  const [open, setOpen] = useState(false);
  if (!canSend) return null;
  return (
    <>
      <Button variant={variant} icon={Mail} onClick={() => setOpen(true)}>
        {label ?? t('compose')}
      </Button>
      {open ? <ComposeDialog origin={origin} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

const queryOf = (o: ComposeOrigin): ComposeContextQuery => {
  const thread = o.thread;
  const customerId = o.customerId ?? thread?.customers[0]?.id;
  const leadId = o.leadId ?? thread?.leads[0]?.id;
  const opportunityId = o.opportunityId ?? thread?.opportunities[0]?.id;
  return {
    ...(customerId ? { customerId } : {}),
    ...(leadId ? { leadId } : {}),
    ...(opportunityId ? { opportunityId } : {}),
    ...(o.proposalId ? { proposalId: o.proposalId } : {}),
  };
};

/** A quién se responde: quien escribió por última vez, o los destinatarios del último envío. */
const replyTo = (thread: EmailThreadDto): string[] => {
  const last = [...thread.messages].reverse();
  const inbound = last.find((m) => m.direction === 'inbound');
  if (inbound) return [inbound.from.address];
  return last.find((m) => m.direction === 'outbound')?.to.map((a) => a.address) ?? [];
};

export function ComposeDialog({
  origin,
  onClose,
  onSent,
}: {
  origin: ComposeOrigin;
  onClose: () => void;
  onSent?: (thread: EmailThreadDto) => void;
}) {
  const t = useTranslations('communication.composer');
  const query = useMemo(() => queryOf(origin), [origin]);
  const context = useComposeContext(query);
  const [dirty, setDirty] = useState(false);
  return (
    <Dialog
      open
      size="lg"
      dirty={dirty}
      onOpenChange={(o) => !o && onClose()}
      title={origin.thread ? t('replyTitle') : origin.proposalId ? t('proposalTitle') : t('title')}
      {...(context.data
        ? {
            description:
              context.data.senderVia === 'crm'
                ? t('from', { sender: senderText(context.data.sender) })
                : t('fromMailbox', {
                    sender: senderText(context.data.sender),
                    provider: context.data.senderVia,
                  }),
          }
        : {})}
    >
      {context.error ? (
        <LoadError error={context.error} retry={context.refetch} />
      ) : !context.data ? (
        <Skeleton className="h-80" />
      ) : (
        <ComposeForm
          origin={origin}
          query={query}
          context={context.data}
          onClose={onClose}
          onDirty={() => setDirty(true)}
          {...(onSent ? { onSent } : {})}
        />
      )}
    </Dialog>
  );
}

const senderText = (s: { address: string; name: string | null }) =>
  s.name ? `${s.name} <${s.address}>` : s.address;

type Context = NonNullable<ReturnType<typeof useComposeContext>['data']>;

function ComposeForm({
  origin,
  query,
  context,
  onClose,
  onDirty,
  onSent,
}: {
  origin: ComposeOrigin;
  query: ComposeContextQuery;
  context: Context;
  onClose: () => void;
  onDirty: () => void;
  onSent?: (thread: EmailThreadDto) => void;
}) {
  const t = useTranslations('communication.composer');
  const ui = useTranslations('ui');
  const errors = useFormErrors();
  const send = useSendEmail();
  const thread = origin.thread;
  const proposal = context.proposal;
  const primary = context.suggestions.find((s) => s.primary) ?? context.suggestions[0];

  const [to, setTo] = useState<string[]>(
    thread ? replyTo(thread) : primary ? [primary.address] : [],
  );
  const [cc, setCc] = useState<string[]>([]);
  const [bcc, setBcc] = useState<string[]>([]);
  const [showCopies, setShowCopies] = useState(false);
  const [subject, setSubject] = useState(
    thread
      ? replySubject(thread.subject)
      : proposal
        ? t('proposalSubject', { number: proposal.number })
        : '',
  );
  const [body, setBody] = useState<RichTextNode>(() => withSignature(EMPTY, context.signature));
  const [round, setRound] = useState(0);
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [missing, setMissing] = useState<string[]>([]);
  const [files, setFiles] = useState<string[]>([]);
  const [tracking, setTracking] = useState(false);
  const [followUp, setFollowUp] = useState('');
  const [scheduling, setScheduling] = useState(false);
  const [when, setWhen] = useState(() =>
    toLocalInput(new Date(Date.now() + 60 * 60_000).toISOString()),
  );
  const templates = useTemplates();
  const [applying, setApplying] = useState(false);

  const personId =
    origin.personId ?? context.suggestions.find((s) => to.includes(s.address))?.personId;

  const applyTemplate = async (id: string | null) => {
    setTemplateId(id);
    if (!id) return;
    setApplying(true);
    try {
      const rendered = await renderTemplate({
        templateId: id,
        context: {
          ...(personId ? { personId } : {}),
          ...(query.customerId ? { customerId: query.customerId } : {}),
          ...(query.leadId ? { leadId: query.leadId } : {}),
          ...(query.opportunityId ? { opportunityId: query.opportunityId } : {}),
          ...(proposal ? { proposalId: proposal.id } : {}),
        },
      });
      if (!thread) setSubject(rendered.subject);
      setBody(withSignature(rendered.body, context.signature));
      setRound((r) => r + 1);
      setMissing(rendered.missing);
      onDirty();
    } catch (e) {
      errors.fromApi(e);
    } finally {
      setApplying(false);
    }
  };

  const submit = () => {
    const scheduledAt = scheduling ? localToIso(when) : null;
    send.mutate(
      {
        to,
        cc,
        bcc,
        subject,
        body: body as ComposeEmail['body'],
        threadId: thread?.id ?? null,
        links: {
          customerIds: query.customerId ? [query.customerId] : [],
          leadIds: query.leadId ? [query.leadId] : [],
          opportunityIds: query.opportunityId ? [query.opportunityId] : [],
        },
        attachmentFileIds: files,
        proposal: proposal ? { id: proposal.id, version: proposal.version } : null,
        templateId,
        tracking,
        scheduledAt,
        followUpDays: followUp ? Number(followUp) : null,
      },
      {
        onSuccess: (sent) => {
          toast({ title: t(scheduledAt ? 'scheduled' : 'queued') });
          onSent?.(sent);
          onClose();
        },
        onError: errors.fromApi,
      },
    );
  };

  return (
    <div className="flex flex-col gap-4">
      {context.mailboxReconnect ? (
        <Banner tone="warn">
          {t.rich('mailboxReconnect', {
            link: (chunks) => (
              <Link href="/settings/me" className="underline">
                {chunks}
              </Link>
            ),
          })}
        </Banner>
      ) : null}
      <AddressField
        label={t('to')}
        value={to}
        onChange={(v) => {
          setTo(v);
          onDirty();
        }}
        suggestions={context.suggestions}
        error={errors.errorOf('to')}
        required
      />
      {showCopies ? (
        <>
          <AddressField
            label={t('cc')}
            value={cc}
            onChange={(v) => {
              setCc(v);
              onDirty();
            }}
            suggestions={context.suggestions}
            error={errors.errorOf('cc')}
          />
          <AddressField
            label={t('bcc')}
            value={bcc}
            onChange={(v) => {
              setBcc(v);
              onDirty();
            }}
            suggestions={context.suggestions}
            error={errors.errorOf('bcc')}
          />
        </>
      ) : (
        <div>
          <Button variant="tertiary" size="sm" onClick={() => setShowCopies(true)}>
            {t('addCopies')}
          </Button>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-[1fr_16rem]">
        <Field label={t('subject')} required error={errors.errorOf('subject')}>
          <Input
            value={subject}
            maxLength={300}
            onChange={(e) => {
              setSubject(e.target.value);
              onDirty();
            }}
          />
        </Field>
        <Field label={t('template')}>
          <Select
            value={templateId ?? ''}
            disabled={applying || !templates.data?.length}
            onChange={(e) => void applyTemplate(e.target.value || null)}
          >
            <option value="">{templates.data?.length ? t('noTemplate') : t('noTemplates')}</option>
            {(templates.data ?? []).map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {missing.length > 0 ? (
        <Banner tone="warn">{t('missingVariables', { list: missing.join(', ') })}</Banner>
      ) : null}
      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium">{t('body')}</span>
        <RichTextEditor
          key={round}
          label={t('body')}
          initial={body as RichTextDoc}
          onChange={(doc) => {
            setBody(doc as RichTextNode);
            onDirty();
          }}
          onSubmit={submit}
        />
        {errors.errorOf('body') ? (
          <p className="text-danger text-xs">{errors.errorOf('body')}</p>
        ) : null}
      </div>
      {proposal || context.files.length > 0 ? (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 text-sm font-medium">{t('attachments')}</legend>
          {proposal ? (
            <p className="text-ink-2 flex items-center gap-2 text-sm">
              <Paperclip size={14} aria-hidden />
              {t('proposalPdf', { number: proposal.number, version: proposal.versionNumber })}
            </p>
          ) : null}
          {context.files.map((f) => (
            <label key={f.id} className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={files.includes(f.id)}
                disabled={!files.includes(f.id) && files.length >= EMAIL_LIMITS.attachments}
                onCheckedChange={(c) =>
                  setFiles(c ? [...files, f.id] : files.filter((x) => x !== f.id))
                }
              />
              <span className="truncate">{f.filename}</span>
            </label>
          ))}
          {errors.errorOf('attachmentFileIds') ? (
            <p className="text-danger text-xs">{errors.errorOf('attachmentFileIds')}</p>
          ) : null}
        </fieldset>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('followUp')} hint={t('followUpHint')}>
          <Select value={followUp} onChange={(e) => setFollowUp(e.target.value)}>
            <option value="">{t('noFollowUp')}</option>
            {FOLLOW_UP_DAYS.map((d) => (
              <option key={d} value={d}>
                {t('followUpDays', { days: d })}
              </option>
            ))}
          </Select>
        </Field>
        {proposal ? null : (
          <div className="flex flex-col gap-2">
            <label className="flex items-center gap-2 text-sm font-medium">
              <Checkbox checked={scheduling} onCheckedChange={(c) => setScheduling(c === true)} />
              {t('schedule')}
            </label>
            {scheduling ? (
              <Field label={t('scheduleAt')} error={errors.errorOf('scheduledAt')}>
                <Input
                  type="datetime-local"
                  value={when}
                  onChange={(e) => setWhen(e.target.value)}
                />
              </Field>
            ) : null}
          </div>
        )}
      </div>
      {context.trackingAvailable ? (
        <label className="flex items-start gap-2 text-sm">
          <Checkbox
            className="mt-0.5"
            checked={tracking}
            onCheckedChange={(c) => setTracking(c === true)}
          />
          <span>
            {t('tracking')}
            <span className="text-ink-2 block text-xs">{t('trackingHint')}</span>
          </span>
        </label>
      ) : null}
      <div className="border-line -mx-5 mt-1 flex justify-end gap-2 border-t px-5 pt-3">
        <Button variant="tertiary" onClick={onClose}>
          {ui('cancel')}
        </Button>
        <Button
          variant="primary"
          icon={Mail}
          loading={send.isPending}
          disabled={to.length === 0 || !subject.trim() || applying}
          onClick={submit}
        >
          {scheduling && !proposal ? t('scheduleSend') : t('send')}
        </Button>
      </div>
    </div>
  );
}

/** Destinatarios: los contactos del registro o un correo escrito a mano. */
function AddressField({
  label,
  value,
  onChange,
  suggestions,
  error,
  required,
}: {
  label: string;
  value: string[];
  onChange: (value: string[]) => void;
  suggestions: Context['suggestions'];
  error?: string | undefined;
  required?: boolean;
}) {
  const t = useTranslations('communication.composer');
  const [query, setQuery] = useState('');
  const text = query.trim().toLowerCase();
  const names = new Map(suggestions.map((s) => [s.address, s.name]));
  const options = suggestions
    .filter((s) => !value.includes(s.address))
    .filter((s) => !text || s.address.includes(text) || s.name.toLowerCase().includes(text))
    .map((s) => ({ value: s.address, label: s.name, hint: s.address }));
  const add = (address: string) => {
    const a = address.trim().toLowerCase();
    if (a && !value.includes(a) && value.length < EMAIL_LIMITS.recipients) onChange([...value, a]);
  };
  return (
    <Field label={label} required={required ?? false} error={error}>
      <div className="flex flex-col gap-1.5">
        <Chips
          items={value.map((a) => ({ key: a, name: names.has(a) ? `${names.get(a)} <${a}>` : a }))}
          onRemove={(a) => onChange(value.filter((x) => x !== a))}
        />
        <Combobox
          value={null}
          aria-label={label}
          placeholder={t('addRecipient')}
          options={options}
          onSearch={setQuery}
          onChange={(v) => v && add(v)}
          {...(EMAIL.test(text) && !value.includes(text)
            ? { onCreate: add, createLabel: (email: string) => t('addAddress', { email }) }
            : {})}
        />
      </div>
    </Field>
  );
}
