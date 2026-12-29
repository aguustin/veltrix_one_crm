'use client';

import type { EmailThreadRow } from '@crm/contracts';
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Segmented,
  type ColumnDef,
} from '@crm/ui';
import { ArrowDownLeft, ArrowUpRight, Mail, Plus } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityRecords } from '@/components/activities/bits';
import { SequencesTab } from '@/components/automations/list';
import { Member, When } from '@/components/customers/bits';
import { HelpButton } from '@/components/help/help';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { useThreads } from '@/lib/communication';
import { useDebounced } from '@/lib/use-debounced';
import { EmailStatusBadge, useCanSend } from './bits';
import { ComposeDialog } from './composer';
import { TemplatesTab } from './templates';
import { ThreadPanel } from './thread';
import { ConversationPanel, useCanWhatsApp, WhatsAppTab } from './whatsapp';

const TABS = ['emails', 'whatsapp', 'templates', 'sequences'] as const;
type Tab = (typeof TABS)[number];
const FILTERS = ['all', 'mine', 'sent', 'received', 'unlinked'] as const;
type Filter = (typeof FILTERS)[number];

/** Comunicación (M10, docs/ux-ui.md): correos registrados y plantillas. */
export function CommunicationPage() {
  const t = useTranslations('communication');
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const canSend = useCanSend();
  const { can, hasFeature } = useSession();
  const whatsapp = useCanWhatsApp();
  // Secuencias (docs/ux-ui.md §7.12): las mismas de Automatizaciones, a mano desde Comunicación.
  const tabs = TABS.filter(
    (x) =>
      (x !== 'sequences' || (hasFeature('crm.automations') && can('automations.view'))) &&
      (x !== 'whatsapp' || whatsapp.view),
  );
  const raw = params.get('tab') as Tab | null;
  const tab: Tab = raw && tabs.includes(raw) ? raw : 'emails';
  const thread = params.get('thread');
  const conversation = params.get('wa');
  const [composing, setComposing] = useState(false);

  const set = useCallback(
    (next: Record<string, string | null>) => {
      const search = new URLSearchParams(window.location.search);
      for (const [k, v] of Object.entries(next)) {
        if (v === null) search.delete(k);
        else search.set(k, v);
      }
      const s = search.toString();
      router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
    },
    [pathname, router],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        help={<HelpButton />}
        title={t('title')}
        description={t('description')}
        actions={
          canSend ? (
            <Button variant="primary" icon={Plus} onClick={() => setComposing(true)}>
              {t('compose')}
            </Button>
          ) : null
        }
      />
      <div className="mb-3">
        <Segmented
          label={t('tabsLabel')}
          value={tab}
          onChange={(v) =>
            set({ tab: v === 'emails' ? null : v, filter: null, q: null, thread: null, wa: null })
          }
          options={tabs.map((x) => ({ value: x, label: t(`tabs.${x}`) }))}
        />
      </div>
      {tab === 'whatsapp' ? (
        <WhatsAppTab set={set} />
      ) : tab === 'templates' ? (
        <TemplatesTab />
      ) : tab === 'sequences' ? (
        <SequencesTab />
      ) : (
        <EmailsTab set={set} />
      )}
      {thread ? <ThreadPanel id={thread} onClose={() => set({ thread: null })} /> : null}
      {conversation ? (
        <ConversationPanel id={conversation} onClose={() => set({ wa: null })} />
      ) : null}
      {composing ? (
        <ComposeDialog
          origin={{}}
          onClose={() => setComposing(false)}
          onSent={(sent) => set({ tab: null, thread: sent.id })}
        />
      ) : null}
    </div>
  );
}

function EmailsTab({ set }: { set: (next: Record<string, string | null>) => void }) {
  const t = useTranslations('communication');
  const params = useSearchParams();
  const rawFilter = params.get('filter') as Filter | null;
  const filter: Filter = rawFilter && FILTERS.includes(rawFilter) ? rawFilter : 'all';
  const [text, setText] = useState(params.get('q') ?? '');
  const q = useDebounced(text.trim());
  useEffect(() => {
    if (q !== (new URLSearchParams(window.location.search).get('q') ?? '')) set({ q: q || null });
  }, [q, set]);
  const query = useMemo(() => ({ filter, ...(q ? { q } : {}) }), [filter, q]);
  const list = useThreads(query);
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const columns = useColumns();
  return (
    <>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <Segmented
          label={t('filterLabel')}
          value={filter}
          onChange={(v) => set({ filter: v === 'all' ? null : v })}
          options={FILTERS.map((x) => ({ value: x, label: t(`filters.${x}`) }))}
        />
        <Field label={t('search')} className="w-72">
          <Input type="search" value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
      </div>
      {list.error && !list.data ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : (
        <DataTable<EmailThreadRow>
          caption={t('tabs.emails')}
          columns={columns}
          data={rows}
          getRowId={(r) => r.id}
          loading={list.isPending}
          fill
          keyboard
          onRowClick={(r) => set({ thread: r.id })}
          hasMore={list.hasNextPage}
          loadingMore={list.isFetchingNextPage}
          onLoadMore={() => void list.fetchNextPage()}
          empty={
            <EmptyState
              icon={Mail}
              title={t(q || filter !== 'all' ? 'empty.filtered' : 'empty.title')}
              description={q || filter !== 'all' ? undefined : t('empty.hint')}
            />
          }
        />
      )}
    </>
  );
}

function useColumns(): ColumnDef<EmailThreadRow>[] {
  const t = useTranslations('communication');
  return useMemo(() => {
    const column = (
      id: string,
      cell: (r: EmailThreadRow) => React.ReactNode,
      size: number,
    ): ColumnDef<EmailThreadRow> => ({
      id,
      header: t(`columns.${id}`),
      meta: { label: t(`columns.${id}`) },
      cell: ({ row }) => cell(row.original),
      size,
    });
    return [
      column(
        'subject',
        (r) => (
          <span className="flex min-w-0 items-center gap-2">
            {r.hasInbound ? (
              <ArrowDownLeft size={14} aria-label={t('hasReplies')} className="text-ink-3" />
            ) : (
              <ArrowUpRight size={14} aria-label={t('outboundOnly')} className="text-ink-3" />
            )}
            <span className="truncate font-medium">{r.subject}</span>
            {r.messageCount > 1 ? (
              <span className="text-ink-3 shrink-0 text-xs">{r.messageCount}</span>
            ) : null}
          </span>
        ),
        320,
      ),
      column(
        'participants',
        (r) => (
          <span className="truncate" title={r.participants.join(', ')}>
            {r.participants.join(', ') || '—'}
          </span>
        ),
        220,
      ),
      column(
        'records',
        (r) =>
          r.customers.length + r.leads.length + r.opportunities.length > 0 ? (
            <ActivityRecords activity={r} />
          ) : (
            <Badge tone="warn">{t('unlinked')}</Badge>
          ),
        220,
      ),
      column(
        'status',
        (r) => (
          <span className="flex items-center gap-2">
            <EmailStatusBadge status={r.lastStatus} />
            {r.openCount !== null ? (
              <span className="text-ink-3 text-xs">
                {t('openClicks', { opens: r.openCount, clicks: r.clickCount ?? 0 })}
              </span>
            ) : null}
          </span>
        ),
        170,
      ),
      column('owner', (r) => <Member member={r.owner} />, 160),
      column('lastMessageAt', (r) => <When iso={r.lastMessageAt} />, 130),
    ];
  }, [t]);
}
