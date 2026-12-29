'use client';

import type {
  WhatsAppConversationDto,
  WhatsAppConversationRow,
  WhatsAppMessageDto,
  WhatsAppTemplateDto,
} from '@crm/contracts';
import { WHATSAPP_TEXT_MAX, WHATSAPP_WINDOW_HOURS } from '@crm/contracts';
import {
  Badge,
  Banner,
  Button,
  DataTable,
  Dialog,
  Drawer,
  EmptyState,
  Field,
  Input,
  Segmented,
  Select,
  Skeleton,
  Textarea,
  toast,
  type ColumnDef,
} from '@crm/ui';
import {
  Check,
  CheckCheck,
  Clock,
  Link2,
  MessageCircle,
  Paperclip,
  Plus,
  Send,
  ShieldCheck,
  ShieldOff,
  TriangleAlert,
} from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityRecords } from '@/components/activities/bits';
import type { NamedRecord } from '@/components/activities/draft';
import { RecordsField } from '@/components/activities/fields';
import { When } from '@/components/customers/bits';
import { QuickCaptureDialog } from '@/components/leads/create';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { useDebounced } from '@/lib/use-debounced';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';
import {
  useConversation,
  useConversations,
  useSendWhatsApp,
  useStartConversation,
  useUpdateConsent,
  useUpdateConversationLinks,
  useWhatsAppSender,
  useWhatsAppTemplates,
  whatsappFileUrl,
} from '@/lib/whatsapp';

const FILTERS = ['all', 'mine', 'unlinked'] as const;
type Filter = (typeof FILTERS)[number];

/** WhatsApp del plan y permiso de envío. */
export function useCanWhatsApp(): { view: boolean; send: boolean } {
  const { can, hasFeature } = useSession();
  const on = hasFeature('crm.integrations.whatsapp');
  return { view: on && can('communication.view'), send: on && can('communication.send') };
}

/** Comunicación → WhatsApp: conversaciones de los números de la organización (E16). */
export function WhatsAppTab({
  set,
  record,
}: {
  set: (next: Record<string, string | null>) => void;
  /** Desde una ficha: sólo las conversaciones vinculadas al registro. */
  record?: { customerId?: string; leadId?: string; opportunityId?: string };
}) {
  const t = useTranslations('whatsapp');
  const params = useSearchParams();
  const { access } = useSession();
  const rawFilter = params.get('filter') as Filter | null;
  // "Sin vincular" es la bandeja de quien ve toda la organización (D35).
  const filters = FILTERS.filter(
    (f) => f !== 'unlinked' || access.permissions['communication.view'] === 'org',
  );
  const filter: Filter = rawFilter && filters.includes(rawFilter) ? rawFilter : 'all';
  const [text, setText] = useState(record ? '' : (params.get('q') ?? ''));
  const q = useDebounced(text.trim());
  useEffect(() => {
    if (record) return;
    if (q !== (new URLSearchParams(window.location.search).get('q') ?? '')) set({ q: q || null });
  }, [q, set, record]);
  const query = useMemo(
    () => ({ filter: record ? 'all' : filter, ...(q ? { q } : {}), ...record }) as const,
    [filter, q, record],
  );
  const list = useConversations(query);
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const columns = useColumns();
  return (
    <>
      {record ? null : (
        <div className="mb-3 flex flex-wrap items-end gap-3">
          <Segmented
            label={t('filterLabel')}
            value={filter}
            onChange={(v) => set({ filter: v === 'all' ? null : v })}
            options={filters.map((x) => ({ value: x, label: t(`filters.${x}`) }))}
          />
          <Field label={t('search')} className="w-72">
            <Input type="search" value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
        </div>
      )}
      {list.error && !list.data ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : (
        <DataTable<WhatsAppConversationRow>
          caption={t('title')}
          columns={columns}
          data={rows}
          getRowId={(r) => r.id}
          loading={list.isPending}
          fill={!record}
          keyboard
          onRowClick={(r) => set({ wa: r.id })}
          hasMore={list.hasNextPage}
          loadingMore={list.isFetchingNextPage}
          onLoadMore={() => void list.fetchNextPage()}
          empty={
            <EmptyState
              icon={MessageCircle}
              title={t(q || filter !== 'all' ? 'empty.filtered' : 'empty.title')}
              description={q || filter !== 'all' ? undefined : t('empty.hint')}
            />
          }
        />
      )}
    </>
  );
}

function useColumns(): ColumnDef<WhatsAppConversationRow>[] {
  const t = useTranslations('whatsapp');
  return useMemo(() => {
    const column = (
      id: string,
      cell: (r: WhatsAppConversationRow) => React.ReactNode,
      size: number,
    ): ColumnDef<WhatsAppConversationRow> => ({
      id,
      header: t(`columns.${id}`),
      meta: { label: t(`columns.${id}`) },
      cell: ({ row }) => cell(row.original),
      size,
    });
    return [
      column(
        'contact',
        (r) => (
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate font-medium">{r.contactName ?? r.contactPhone}</span>
            {r.contactName ? (
              <span className="text-ink-3 shrink-0 text-xs">{r.contactPhone}</span>
            ) : null}
            {r.unreadCount > 0 ? (
              <Badge tone="accent">{t('unread', { count: r.unreadCount })}</Badge>
            ) : null}
          </span>
        ),
        260,
      ),
      column(
        'last',
        (r) => (
          <span className="text-ink-2 truncate" title={r.lastMessagePreview}>
            {r.lastMessagePreview || '—'}
          </span>
        ),
        300,
      ),
      column('linked', (r) => (r.linked ? null : <Badge tone="warn">{t('unlinked')}</Badge>), 110),
      column('number', (r) => <span className="truncate">{r.number.name}</span>, 150),
      column('owner', (r) => <span className="truncate">{r.owner?.name ?? '—'}</span>, 160),
      column('lastMessageAt', (r) => <When iso={r.lastMessageAt} />, 130),
    ];
  }, [t]);
}

// ── Conversación ───────────────────────────────────────────────
export function ConversationPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations('whatsapp');
  const conversation = useConversation(id);
  const [linking, setLinking] = useState(false);
  const [creatingLead, setCreatingLead] = useState(false);
  const links = useUpdateConversationLinks();
  const { showError } = useErrors();
  const data = conversation.data;
  const linked = data
    ? data.links.customers.length + data.links.leads.length + data.links.opportunities.length > 0
    : true;
  return (
    <Drawer
      open
      width={620}
      onOpenChange={(o) => !o && onClose()}
      title={
        data ? (
          <span className="truncate">
            {data.contactName ?? data.contactPhone}
            {data.contactName ? (
              <span className="text-ink-3 ml-2 text-sm font-normal">{data.contactPhone}</span>
            ) : null}
          </span>
        ) : (
          t('title')
        )
      }
      {...(data?.canSend ? { footer: <Composer conversation={data} /> } : {})}
    >
      {conversation.error ? (
        <LoadError error={conversation.error} retry={conversation.refetch} />
      ) : !data ? (
        <Skeleton className="h-64" />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="text-ink-2 flex flex-wrap items-center gap-2 text-sm">
            <span>{t('via', { number: `${data.number.name} · ${data.number.displayPhone}` })}</span>
            {data.owner ? <span>{t('ownerIs', { name: data.owner.name })}</span> : null}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {linked ? <ActivityRecords activity={data.links} /> : null}
            {data.canSend ? (
              <Button variant="tertiary" size="sm" icon={Link2} onClick={() => setLinking(true)}>
                {t('editLinks')}
              </Button>
            ) : null}
          </div>
          {!linked ? (
            <Banner
              tone="warn"
              {...(data.canSend
                ? {
                    action: (
                      <Button size="sm" icon={Plus} onClick={() => setCreatingLead(true)}>
                        {t('createLead')}
                      </Button>
                    ),
                  }
                : {})}
            >
              {t('unlinkedHint')}
            </Banner>
          ) : null}
          <Consent conversation={data} />
          <Messages conversation={data} />
        </div>
      )}
      {linking && data ? (
        <LinksDialog conversation={data} onClose={() => setLinking(false)} />
      ) : null}
      {creatingLead && data ? (
        <QuickCaptureDialog
          initial={{
            name: data.contactName ?? '',
            phone: data.contactPhone,
            type: 'whatsapp',
          }}
          onClose={() => setCreatingLead(false)}
          onCreated={(lead) =>
            links.mutate(
              {
                id: data.id,
                add: { customerIds: [], leadIds: [lead.id], opportunityIds: [] },
                remove: { customerIds: [], leadIds: [], opportunityIds: [] },
              },
              { onError: showError },
            )
          }
        />
      ) : null}
    </Drawer>
  );
}

function Messages({ conversation: c }: { conversation: WhatsAppConversationDto }) {
  const t = useTranslations('whatsapp');
  const end = useRef<HTMLLIElement>(null);
  const last = c.messages.at(-1)?.id;
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [last]);
  if (c.messages.length === 0) return <p className="text-ink-2 text-sm">{t('noMessages')}</p>;
  return (
    <ol className="flex flex-col gap-2" aria-label={t('messages')}>
      {c.messages.map((m) => (
        <li
          key={m.id}
          className={m.direction === 'inbound' ? 'flex justify-start' : 'flex justify-end'}
        >
          <Bubble conversationId={c.id} message={m} />
        </li>
      ))}
      <li ref={end} aria-hidden />
    </ol>
  );
}

const STATUS_ICON = {
  queued: Clock,
  sent: Check,
  delivered: CheckCheck,
  read: CheckCheck,
} as const;

function Bubble({
  conversationId,
  message: m,
}: {
  conversationId: string;
  message: WhatsAppMessageDto;
}) {
  const t = useTranslations('whatsapp');
  const format = useFormat();
  const { showError } = useErrors();
  const inbound = m.direction === 'inbound';
  const Icon = m.status in STATUS_ICON ? STATUS_ICON[m.status as keyof typeof STATUS_ICON] : null;
  const download = (fileId: string) =>
    whatsappFileUrl(conversationId, fileId).then(
      ({ url }) => window.open(url, '_blank', 'noopener'),
      showError,
    );
  return (
    <article
      className={
        inbound
          ? 'border-line bg-surface max-w-[85%] rounded-md border px-3 py-2'
          : 'bg-accent-subtle max-w-[85%] rounded-md px-3 py-2'
      }
    >
      {m.type === 'template' && m.templateName ? (
        <p className="text-ink-3 mb-1 text-xs">{t('templateSent', { name: m.templateName })}</p>
      ) : null}
      {m.body ? <p className="text-sm break-words whitespace-pre-wrap">{m.body}</p> : null}
      {!m.body && !m.file ? (
        <p className="text-ink-2 text-sm italic">
          {t.has(`types.${m.type}`) ? t(`types.${m.type}`) : t('types.other')}
        </p>
      ) : null}
      {m.file ? (
        <Button
          size="sm"
          className="mt-2"
          icon={Paperclip}
          disabled={m.file.scanStatus !== 'clean'}
          onClick={() => m.file && void download(m.file.id)}
          {...(m.file.scanStatus !== 'clean' ? { title: t(`scan.${m.file.scanStatus}`) } : {})}
        >
          {m.file.filename}
        </Button>
      ) : null}
      {m.errorDetail && m.status === 'failed' ? (
        <p className="text-danger mt-1 flex items-center gap-1 text-xs">
          <TriangleAlert size={12} aria-hidden />
          {t.has(`failure.${m.errorDetail}`) ? t(`failure.${m.errorDetail}`) : m.errorDetail}
        </p>
      ) : m.errorDetail && inbound && t.has(`media.${m.errorDetail}`) ? (
        <p className="text-ink-2 mt-1 text-xs">{t(`media.${m.errorDetail}`)}</p>
      ) : null}
      <footer className="text-ink-3 mt-1 flex items-center justify-end gap-2 text-xs">
        {m.sentBy ? <span>{m.sentBy.name}</span> : null}
        <time dateTime={m.at}>{format.dateTime(m.at)}</time>
        {!inbound && Icon ? (
          <Icon
            size={14}
            aria-label={t(`status.${m.status}`)}
            className={m.status === 'read' ? 'text-accent-ink' : undefined}
          />
        ) : null}
        {!inbound && m.status === 'failed' ? (
          <span className="text-danger">{t('status.failed')}</span>
        ) : null}
      </footer>
    </article>
  );
}

// ── Consentimiento ─────────────────────────────────────────────
function Consent({ conversation: c }: { conversation: WhatsAppConversationDto }) {
  const t = useTranslations('whatsapp.consent');
  const format = useFormat();
  const { showError } = useErrors();
  const update = useUpdateConsent();
  const [granting, setGranting] = useState(false);
  const status = c.consent.status;
  const revoke = () =>
    update.mutate(
      { id: c.id, body: { status: 'revoked', version: c.consent.version } },
      { onSuccess: () => toast({ title: t('revoked') }), onError: showError },
    );
  return (
    <div className="border-line flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm">
      {status === 'granted' ? (
        <Badge tone="ok" icon={ShieldCheck}>
          {t('granted')}
        </Badge>
      ) : status === 'revoked' ? (
        <Badge tone="danger" icon={ShieldOff}>
          {t('optedOut')}
        </Badge>
      ) : (
        <Badge>{t('none')}</Badge>
      )}
      <span className="text-ink-2 min-w-0 flex-1 text-xs">
        {status === 'granted' && c.consent.at
          ? t('grantedDetail', {
              source: t(`sources.${c.consent.source ?? 'other'}`),
              when: format.date(c.consent.at),
            })
          : status === 'revoked' && c.consent.at
            ? t('revokedDetail', { when: format.date(c.consent.at) })
            : t('noneDetail')}
      </span>
      {c.canSend ? (
        status === 'granted' ? (
          <Button size="sm" variant="tertiary" loading={update.isPending} onClick={revoke}>
            {t('revoke')}
          </Button>
        ) : (
          <Button size="sm" variant="tertiary" onClick={() => setGranting(true)}>
            {t('record')}
          </Button>
        )
      ) : null}
      {granting ? <GrantDialog conversation={c} onClose={() => setGranting(false)} /> : null}
    </div>
  );
}

const SOURCES = ['form', 'verbal', 'written', 'other'] as const;

function GrantDialog({
  conversation: c,
  onClose,
}: {
  conversation: WhatsAppConversationDto;
  onClose: () => void;
}) {
  const t = useTranslations('whatsapp.consent');
  const ui = useTranslations('ui');
  const { showError } = useErrors();
  const update = useUpdateConsent();
  const [source, setSource] = useState<(typeof SOURCES)[number]>('form');
  const [note, setNote] = useState('');
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('recordTitle')}
      description={t('recordHint')}
      footer={
        <>
          <Button variant="tertiary" onClick={onClose}>
            {ui('cancel')}
          </Button>
          <Button
            variant="primary"
            loading={update.isPending}
            onClick={() =>
              update.mutate(
                {
                  id: c.id,
                  body: {
                    status: 'granted',
                    source,
                    ...(note.trim() ? { note: note.trim() } : {}),
                    version: c.consent.version,
                  },
                },
                {
                  onSuccess: () => {
                    toast({ title: t('recorded') });
                    onClose();
                  },
                  onError: showError,
                },
              )
            }
          >
            {ui('save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={t('source')}>
          <Select
            value={source}
            onChange={(e) => setSource(e.target.value as (typeof SOURCES)[number])}
          >
            {SOURCES.map((s) => (
              <option key={s} value={s}>
                {t(`sources.${s}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('note')}>
          <Textarea value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}

// ── Redactor ───────────────────────────────────────────────────
/**
 * Dentro de las 24 h desde el último mensaje del contacto se escribe libre; fuera, sólo con una
 * plantilla aprobada y el consentimiento registrado (D35).
 */
function Composer({ conversation: c }: { conversation: WhatsAppConversationDto }) {
  const t = useTranslations('whatsapp.composer');
  const format = useFormat();
  const { showError } = useErrors();
  const send = useSendWhatsApp();
  const [text, setText] = useState('');
  const [templating, setTemplating] = useState(false);
  const open = c.windowEndsAt !== null && new Date(c.windowEndsAt) > new Date();
  // Dado de baja: sólo se le contesta si volvió a escribir después de la baja.
  const lastInbound = c.windowEndsAt
    ? new Date(c.windowEndsAt).getTime() - WHATSAPP_WINDOW_HOURS * 3600_000
    : null;
  const optedOut =
    c.consent.status === 'revoked' &&
    !(
      open &&
      lastInbound !== null &&
      c.consent.at &&
      lastInbound > new Date(c.consent.at).getTime()
    );
  if (optedOut) return <Banner tone="danger">{t('optedOut')}</Banner>;
  return (
    <div className="flex w-full flex-col gap-2">
      {open ? (
        <>
          <p className="text-ink-3 text-xs">
            {t('windowOpen', { until: format.dateTime(c.windowEndsAt as string) })}
          </p>
          <div className="flex items-end gap-2">
            <Textarea
              aria-label={t('message')}
              className="flex-1"
              rows={2}
              value={text}
              maxLength={WHATSAPP_TEXT_MAX}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && text.trim()) {
                  e.preventDefault();
                  send.mutate(
                    { id: c.id, body: { type: 'text', text: text.trim() } },
                    { onSuccess: () => setText(''), onError: showError },
                  );
                }
              }}
            />
            <Button
              variant="primary"
              icon={Send}
              loading={send.isPending}
              disabled={!text.trim()}
              onClick={() =>
                send.mutate(
                  { id: c.id, body: { type: 'text', text: text.trim() } },
                  { onSuccess: () => setText(''), onError: showError },
                )
              }
            >
              {t('send')}
            </Button>
          </div>
          <div>
            <Button size="sm" variant="tertiary" onClick={() => setTemplating(true)}>
              {t('useTemplate')}
            </Button>
          </div>
        </>
      ) : (
        <Banner
          tone={c.consent.status === 'granted' ? 'info' : 'warn'}
          action={
            c.consent.status === 'granted' ? (
              <Button size="sm" variant="primary" onClick={() => setTemplating(true)}>
                {t('useTemplate')}
              </Button>
            ) : null
          }
        >
          {c.consent.status === 'granted' ? t('windowClosed') : t('needsConsent')}
        </Banner>
      )}
      {templating ? <TemplateDialog conversation={c} onClose={() => setTemplating(false)} /> : null}
    </div>
  );
}

const fill = (body: string, params: string[]) =>
  body.replace(/\{\{(\d+)\}\}/g, (m, i: string) => params[Number(i) - 1] || m);

function TemplateDialog({
  conversation: c,
  onClose,
}: {
  conversation: WhatsAppConversationDto;
  onClose: () => void;
}) {
  const t = useTranslations('whatsapp.composer');
  const ui = useTranslations('ui');
  const { showError } = useErrors();
  const templates = useWhatsAppTemplates(c.number.id);
  const send = useSendWhatsApp();
  const [chosen, setChosen] = useState<WhatsAppTemplateDto | null>(null);
  const [params, setParams] = useState<string[]>([]);
  const items = templates.data ?? [];
  const ready = chosen !== null && params.every((p) => p.trim());
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('templateTitle')}
      description={t('templateHint')}
      footer={
        <>
          <Button variant="tertiary" onClick={onClose}>
            {ui('cancel')}
          </Button>
          <Button
            variant="primary"
            icon={Send}
            disabled={!ready}
            loading={send.isPending}
            onClick={() =>
              chosen &&
              send.mutate(
                {
                  id: c.id,
                  body: {
                    type: 'template',
                    templateId: chosen.id,
                    params: params.map((p) => p.trim()),
                  },
                },
                { onSuccess: onClose, onError: showError },
              )
            }
          >
            {t('send')}
          </Button>
        </>
      }
    >
      {templates.error ? (
        <LoadError error={templates.error} retry={templates.refetch} />
      ) : templates.isPending ? (
        <Skeleton className="h-24" />
      ) : items.length === 0 ? (
        <p className="text-ink-2 text-sm">{t('noTemplates')}</p>
      ) : (
        <div className="flex flex-col gap-3">
          <Field label={t('template')}>
            <Select
              value={chosen?.id ?? ''}
              onChange={(e) => {
                const next = items.find((x) => x.id === e.target.value) ?? null;
                setChosen(next);
                setParams(Array.from({ length: next?.paramCount ?? 0 }, () => ''));
              }}
            >
              <option value="">{t('chooseTemplate')}</option>
              {items.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name} · {x.language}
                </option>
              ))}
            </Select>
          </Field>
          {params.map((p, i) => (
            <Field key={i} label={t('param', { n: i + 1 })}>
              <Input
                value={p}
                maxLength={1000}
                onChange={(e) =>
                  setParams((xs) => xs.map((x, j) => (j === i ? e.target.value : x)))
                }
              />
            </Field>
          ))}
          {chosen ? (
            <div className="bg-accent-subtle rounded-md px-3 py-2 text-sm whitespace-pre-wrap">
              {fill(chosen.bodyText, params)}
            </div>
          ) : null}
        </div>
      )}
    </Dialog>
  );
}

// ── Vínculos ───────────────────────────────────────────────────
function LinksDialog({
  conversation: c,
  onClose,
}: {
  conversation: WhatsAppConversationDto;
  onClose: () => void;
}) {
  const t = useTranslations('whatsapp');
  const ui = useTranslations('ui');
  const { showError } = useErrors();
  const update = useUpdateConversationLinks();
  const named = (xs: { id: string; name: string }[]): NamedRecord[] =>
    xs.map((x) => ({ id: x.id, name: x.name }));
  const [customers, setCustomers] = useState(named(c.links.customers));
  const [leads, setLeads] = useState(named(c.links.leads));
  const [opportunities, setOpportunities] = useState(named(c.links.opportunities));
  const diff = (before: { id: string }[], after: NamedRecord[]) => ({
    add: after.filter((x) => !before.some((b) => b.id === x.id)).map((x) => x.id),
    remove: before.filter((b) => !after.some((x) => x.id === b.id)).map((b) => b.id),
  });
  const save = () => {
    const cu = diff(c.links.customers, customers);
    const l = diff(c.links.leads, leads);
    const o = diff(c.links.opportunities, opportunities);
    update.mutate(
      {
        id: c.id,
        add: { customerIds: cu.add, leadIds: l.add, opportunityIds: o.add },
        remove: { customerIds: cu.remove, leadIds: l.remove, opportunityIds: o.remove },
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

// ── Iniciar desde una ficha ────────────────────────────────────
/** Abre (o retoma) la conversación con un teléfono del registro. */
export function StartWhatsAppDialog({
  phones,
  record,
  onClose,
  onStarted,
}: {
  phones: string[];
  record: { customerId?: string; leadId?: string; opportunityId?: string };
  onClose: () => void;
  onStarted: (id: string) => void;
}) {
  const t = useTranslations('whatsapp.start');
  const ui = useTranslations('ui');
  const { showError } = useErrors();
  const numbers = useWhatsAppSender();
  const start = useStartConversation();
  const [numberId, setNumberId] = useState('');
  const [phone, setPhone] = useState(phones[0] ?? '');
  const options = numbers.data ?? [];
  const chosen = numberId || options[0]?.id || '';
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('title')}
      description={t('hint')}
      footer={
        <>
          <Button variant="tertiary" onClick={onClose}>
            {ui('cancel')}
          </Button>
          <Button
            variant="primary"
            disabled={!chosen || !phone.trim()}
            loading={start.isPending}
            onClick={() =>
              start.mutate(
                { numberId: chosen, phone: phone.trim(), ...record },
                { onSuccess: (c) => onStarted(c.id), onError: showError },
              )
            }
          >
            {t('open')}
          </Button>
        </>
      }
    >
      {numbers.isPending ? (
        <Skeleton className="h-16" />
      ) : options.length === 0 ? (
        <p className="text-ink-2 text-sm">{t('noNumbers')}</p>
      ) : (
        <div className="flex flex-col gap-3">
          {options.length > 1 ? (
            <Field label={t('from')}>
              <Select value={chosen} onChange={(e) => setNumberId(e.target.value)}>
                {options.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name} · {n.displayPhone}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          <Field label={t('to')} hint={t('toHint')}>
            {phones.length > 1 ? (
              <Select value={phone} onChange={(e) => setPhone(e.target.value)}>
                {phones.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </Select>
            ) : (
              <Input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" />
            )}
          </Field>
        </div>
      )}
    </Dialog>
  );
}

const PHONE_TYPES = new Set(['phone', 'mobile', 'whatsapp']);

/** Pestaña WhatsApp de una ficha: sus conversaciones y el inicio de una nueva. */
export function RecordWhatsApp({
  record,
  contactPoints = [],
}: {
  record: { customerId?: string; leadId?: string; opportunityId?: string };
  contactPoints?: { type: string; value: string }[];
}) {
  const t = useTranslations('whatsapp');
  const { send } = useCanWhatsApp();
  const [open, setOpen] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const phones = contactPoints.filter((c) => PHONE_TYPES.has(c.type)).map((c) => c.value);
  return (
    <div className="flex flex-col gap-3">
      {send ? (
        <div>
          <Button icon={MessageCircle} onClick={() => setStarting(true)}>
            {t('start.title')}
          </Button>
        </div>
      ) : null}
      <WhatsAppTab record={record} set={(next) => setOpen(next.wa ?? null)} />
      {open ? <ConversationPanel id={open} onClose={() => setOpen(null)} /> : null}
      {starting ? (
        <StartWhatsAppDialog
          phones={phones}
          record={record}
          onClose={() => setStarting(false)}
          onStarted={(id) => {
            setStarting(false);
            setOpen(id);
          }}
        />
      ) : null}
    </div>
  );
}
