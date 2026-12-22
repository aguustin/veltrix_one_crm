'use client';

import type { RenewalRow, ServiceRow, ServiceStatus } from '@crm/contracts';
import {
  Button,
  DataTable,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Segmented,
  Select,
  type ColumnDef,
} from '@crm/ui';
import { CalendarClock, Plus, SearchX } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ProductPicker } from '@/components/catalog/discounts';
import { CustomerLink, Member, When } from '@/components/customers/bits';
import { CustomerSelect, MemberSelect } from '@/components/customers/pickers';
import { HelpButton } from '@/components/help/help';
import { LoadError } from '@/components/load-error';
import { Money } from '@/components/proposals/bits';
import { useSession } from '@/components/session';
import { opportunityHref } from '@/lib/opportunities';
import { serviceHref, useRenewals, useServices } from '@/lib/renewals';
import { useDebounced } from '@/lib/use-debounced';
import { useFormat } from '@/lib/use-format';
import {
  DueIn,
  HealthBadge,
  RenewalStatusBadge,
  SERVICE_STATUSES,
  ServiceLink,
  ServiceStatusBadge,
  Variation,
} from './bits';
import { ServiceFormDialog } from './dialogs';

const TABS = ['upcoming', 'services', 'history'] as const;
type Tab = (typeof TABS)[number];
const WINDOWS = ['30', '60', '90'] as const;

function OpportunityCell({ o }: { o: RenewalRow['opportunity'] }) {
  if (!o) return <span className="text-ink-3">—</span>;
  return o.restricted ? (
    <span className="text-ink-3 truncate">{o.name}</span>
  ) : (
    <Link href={opportunityHref(o.id)} className="truncate hover:underline">
      {o.name}
    </Link>
  );
}

function useRenewalColumns(history: boolean): ColumnDef<RenewalRow>[] {
  const t = useTranslations('renewals.columns');
  const format = useFormat();
  return useMemo(() => {
    const column = (
      id: string,
      cell: (r: RenewalRow) => React.ReactNode,
      size: number,
    ): ColumnDef<RenewalRow> => ({
      id,
      header: t(id),
      size,
      enableSorting: false,
      cell: ({ row }) => cell(row.original),
      meta: { label: t(id) },
    });
    return [
      column('service', (r) => <ServiceLink service={r.service} />, 220),
      column('party', (r) => <CustomerLink customer={r.party} />, 200),
      ...(history
        ? [
            column('dueDate', (r) => format.day(r.dueDate), 130),
            column('outcome', (r) => <RenewalStatusBadge status={r.status} />, 140),
            column('from', (r) => <Money value={r.from.amount} currency={r.from.currency} />, 130),
            column(
              'to',
              (r) => (r.to ? <Money value={r.to.amount} currency={r.to.currency} /> : '—'),
              130,
            ),
            column('variation', (r) => <Variation pct={r.variationPct} />, 100),
            column('decidedAt', (r) => (r.decidedAt ? <When iso={r.decidedAt} /> : null), 150),
            column('decidedBy', (r) => (r.decidedBy ? <Member member={r.decidedBy} /> : null), 170),
          ]
        : [
            column('health', (r) => <HealthBadge status={r.health} />, 110),
            column('dueDate', (r) => <DueIn day={r.dueDate} />, 210),
            column(
              'amount',
              (r) => <Money value={r.from.amount} currency={r.from.currency} />,
              130,
            ),
            column('status', (r) => <RenewalStatusBadge status={r.status} />, 140),
            column('opportunity', (r) => <OpportunityCell o={r.opportunity} />, 200),
            column('owner', (r) => <Member member={r.owner} />, 170),
          ]),
    ];
  }, [t, format, history]);
}

function useServiceColumns(): ColumnDef<ServiceRow>[] {
  const t = useTranslations('renewals.columns');
  const rt = useTranslations('proposals.recurrence');
  const format = useFormat();
  return useMemo(() => {
    const column = (
      id: string,
      cell: (r: ServiceRow) => React.ReactNode,
      size: number,
    ): ColumnDef<ServiceRow> => ({
      id,
      header: t(id),
      size,
      enableSorting: false,
      cell: ({ row }) => cell(row.original),
      meta: { label: t(id) },
    });
    return [
      column('service', (r) => <ServiceLink service={r} />, 220),
      column('party', (r) => <CustomerLink customer={r.party} />, 200),
      column('status', (r) => <ServiceStatusBadge status={r.status} />, 130),
      column('product', (r) => r.product?.name ?? null, 160),
      column(
        'recurringAmount',
        (r) => (
          <span>
            <Money value={r.recurringAmount} currency={r.currency} />
            <span className="text-ink-2"> · {rt(r.recurrence)}</span>
          </span>
        ),
        190,
      ),
      column('startDate', (r) => (r.currentTerm ? format.day(r.currentTerm.startDate) : null), 130),
      column(
        'endDate',
        (r) => (r.currentTerm?.endDate ? format.day(r.currentTerm.endDate) : '—'),
        130,
      ),
      column(
        'renewal',
        (r) => (r.renewal ? <RenewalStatusBadge status={r.renewal.status} /> : null),
        140,
      ),
      column('health', (r) => <HealthBadge status={r.health} />, 110),
      column('owner', (r) => <Member member={r.owner} />, 170),
    ];
  }, [t, rt, format]);
}

/** Servicios y renovaciones (M08, docs/ux-ui.md §7.8). */
export function RenewalsPage() {
  const t = useTranslations('renewals');
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { can } = useSession();
  const raw = params.get('tab') as Tab | null;
  const tab: Tab = raw && TABS.includes(raw) ? raw : 'upcoming';
  const [creating, setCreating] = useState(false);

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
          can('services.create') ? (
            <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>
              {t('new')}
            </Button>
          ) : null
        }
      />
      <div className="mb-3">
        <Segmented
          label={t('tabsLabel')}
          value={tab}
          onChange={(v) => set({ tab: v === 'upcoming' ? null : v, status: null, days: null })}
          options={TABS.map((x) => ({ value: x, label: t(`tabs.${x}`) }))}
        />
      </div>
      {tab === 'services' ? (
        <ServicesTab set={set} />
      ) : (
        <RenewalsTab history={tab === 'history'} set={set} />
      )}
      {creating ? <ServiceFormDialog onClose={() => setCreating(false)} /> : null}
    </div>
  );
}

type SetParams = (next: Record<string, string | null>) => void;

function RenewalsTab({ history, set }: { history: boolean; set: SetParams }) {
  const t = useTranslations('renewals');
  const router = useRouter();
  const params = useSearchParams();
  const rawDays = params.get('days');
  const days = rawDays && (WINDOWS as readonly string[]).includes(rawDays) ? rawDays : '90';
  const [ownerId, setOwnerId] = useState<string | null>(params.get('ownerId'));
  const query = useMemo(
    () => ({
      tab: history ? ('history' as const) : ('upcoming' as const),
      days: Number(days),
      ...(ownerId ? { ownerId } : {}),
    }),
    [history, days, ownerId],
  );
  const list = useRenewals(query);
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const columns = useRenewalColumns(history);
  return (
    <>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        {!history ? (
          <Segmented
            label={t('window')}
            value={days}
            onChange={(v) => set({ days: v === '90' ? null : v })}
            options={WINDOWS.map((d) => ({
              value: d,
              label: t('windowDays', { days: Number(d) }),
            }))}
          />
        ) : null}
        <div className="w-60">
          <MemberSelect
            aria-label={t('columns.owner')}
            placeholder={t('filters.owner')}
            clearable
            value={ownerId}
            onChange={(v) => {
              setOwnerId(v);
              set({ ownerId: v });
            }}
          />
        </div>
      </div>
      {!history ? <p className="text-ink-2 mb-2 text-sm">{t('overdueAlwaysShown')}</p> : null}
      {list.error && !list.data ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : (
        <DataTable<RenewalRow>
          caption={t(history ? 'tabs.history' : 'tabs.upcoming')}
          columns={columns}
          data={rows}
          getRowId={(r) => r.id}
          loading={list.isPending}
          fill
          keyboard
          onRowClick={(r) => router.push(serviceHref(r.service.id))}
          hasMore={list.hasNextPage}
          loadingMore={list.isFetchingNextPage}
          onLoadMore={() => void list.fetchNextPage()}
          empty={
            <EmptyState
              icon={CalendarClock}
              title={t(history ? 'empty.history' : 'empty.upcoming')}
              description={history ? undefined : t('empty.upcomingHint')}
            />
          }
        />
      )}
    </>
  );
}

function ServicesTab({ set }: { set: SetParams }) {
  const t = useTranslations('renewals');
  const router = useRouter();
  const params = useSearchParams();
  const rawStatus = params.get('status') as ServiceStatus | null;
  const status = rawStatus && SERVICE_STATUSES.includes(rawStatus) ? rawStatus : null;
  const [text, setText] = useState(params.get('q') ?? '');
  const q = useDebounced(text.trim());
  const [partyId, setPartyId] = useState<string | null>(params.get('partyId'));
  const [productId, setProductId] = useState<string | null>(params.get('productId'));
  const [ownerId, setOwnerId] = useState<string | null>(params.get('ownerId'));
  useEffect(() => {
    if (q !== (new URLSearchParams(window.location.search).get('q') ?? '')) set({ q: q || null });
  }, [q, set]);
  const query = useMemo(
    () => ({
      ...(q ? { q } : {}),
      ...(status ? { status } : {}),
      ...(partyId ? { partyId } : {}),
      ...(productId ? { productId } : {}),
      ...(ownerId ? { ownerId } : {}),
    }),
    [q, status, partyId, productId, ownerId],
  );
  const filtered = Object.keys(query).length > 0;
  const list = useServices(query);
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const columns = useServiceColumns();
  const clear = () => {
    setText('');
    setPartyId(null);
    setProductId(null);
    setOwnerId(null);
    set({ q: null, status: null, partyId: null, productId: null, ownerId: null });
  };
  return (
    <>
      <div className="mb-3 grid gap-3 sm:grid-cols-5">
        <Field label={t('search')}>
          <Input type="search" value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        <Field label={t('columns.status')}>
          <Select value={status ?? ''} onChange={(e) => set({ status: e.target.value || null })}>
            <option value="">{t('filters.allStatuses')}</option>
            {SERVICE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`statuses.${s}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('columns.party')}>
          <CustomerSelect
            clearable
            value={partyId}
            onChange={(v) => {
              setPartyId(v);
              set({ partyId: v });
            }}
          />
        </Field>
        <Field label={t('columns.product')}>
          <ProductPicker
            value={productId}
            onChange={(v) => {
              setProductId(v);
              set({ productId: v });
            }}
          />
        </Field>
        <Field label={t('columns.owner')}>
          <MemberSelect
            clearable
            value={ownerId}
            onChange={(v) => {
              setOwnerId(v);
              set({ ownerId: v });
            }}
          />
        </Field>
      </div>
      {list.error && !list.data ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : (
        <DataTable<ServiceRow>
          caption={t('tabs.services')}
          columns={columns}
          data={rows}
          getRowId={(r) => r.id}
          loading={list.isPending}
          fill
          keyboard
          onRowClick={(r) => router.push(serviceHref(r.id))}
          hasMore={list.hasNextPage}
          loadingMore={list.isFetchingNextPage}
          onLoadMore={() => void list.fetchNextPage()}
          empty={
            filtered ? (
              <EmptyState
                icon={SearchX}
                title={t('empty.filtered')}
                actions={<Button onClick={clear}>{t('filters.clear')}</Button>}
              />
            ) : (
              <EmptyState
                icon={CalendarClock}
                title={t('empty.services')}
                description={t('empty.servicesHint')}
              />
            )
          }
        />
      )}
    </>
  );
}
