'use client';

import type { ActorType, AuditCategory, AuditPage, AuditRow } from '@crm/contracts';
import {
  Banner,
  DataTable,
  Drawer,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Segmented,
  Select,
  type ColumnDef,
} from '@crm/ui';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ScrollText } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { Changes } from '@/components/customers/history';
import { MemberSelect } from '@/components/customers/pickers';
import { ExportButton } from '@/components/export-button';
import { LoadError } from '@/components/load-error';
import { api } from '@/lib/client-api';
import { useDebounced } from '@/lib/use-debounced';
import { useFormat } from '@/lib/use-format';
import { HelpButton } from '@/components/help/help';
import { SecurityAlertsCard } from './security-alerts';

const CATEGORIES: AuditCategory[] = [
  'data',
  'assignment',
  'permissions',
  'administration',
  'security',
  'automation',
  'data_exchange',
];
const ACTORS: ActorType[] = ['member', 'system', 'automation', 'import', 'api', 'platform'];
/** Entidades que registra la auditoría hoy. */
const ENTITIES = [
  'party',
  'lead',
  'opportunity',
  'proposal',
  'activity',
  'note',
  'file',
  'product',
  'price_list',
  'discount_rule',
  'member',
  'role',
  'organization',
  'settings',
  'custom_field',
  'tag',
  'lead_status',
  'pipeline',
  'activity_template',
] as const;
const HREF: Record<string, (id: string) => string> = {
  party: (id) => `/customers/${id}`,
  lead: (id) => `/leads/${id}`,
  opportunity: (id) => `/opportunities/${id}`,
  proposal: (id) => `/proposals/${id}`,
  product: (id) => `/catalog/products/${id}`,
};

interface Filters {
  view: 'all' | 'security';
  from: string;
  to: string;
  actorId: string | null;
  actorType: string;
  category: string;
  entityType: string;
  action: string;
}

function useActionLabel() {
  const t = useTranslations('history');
  return (action: string) => {
    const key = `actions.${action.replace('.', '_')}`;
    return t.has(key) ? t(key) : action;
  };
}

/** Auditoría (docs/ux-ui.md §7.18): consulta sin acciones de edición ni eliminación. */
export function AuditPageView() {
  const t = useTranslations('settings.auditPage');
  const format = useFormat();
  const actionLabel = useActionLabel();
  const [filters, setFilters] = useState<Filters>({
    view: 'all',
    from: '',
    to: '',
    actorId: null,
    actorType: '',
    category: '',
    entityType: '',
    action: '',
  });
  const action = useDebounced(filters.action.trim());
  const [open, setOpen] = useState<AuditRow | null>(null);
  const set = (next: Partial<Filters>) => setFilters((f) => ({ ...f, ...next }));

  const search = useMemo(() => {
    const p = new URLSearchParams({ view: filters.view, limit: '50' });
    if (filters.from) p.set('from', filters.from);
    if (filters.to) p.set('to', filters.to);
    if (filters.actorId) p.set('actorId', filters.actorId);
    if (filters.actorType) p.set('actorType', filters.actorType);
    if (filters.category) p.set('category', filters.category);
    if (filters.entityType) p.set('entityType', filters.entityType);
    if (action) p.set('action', action);
    return p.toString();
  }, [filters, action]);

  const list = useInfiniteQuery({
    queryKey: ['audit', search],
    queryFn: ({ pageParam }) =>
      api<AuditPage>(
        `audit?${search}${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);

  const columns = useMemo<ColumnDef<AuditRow>[]>(() => {
    const column = (
      id: string,
      cell: (r: AuditRow) => React.ReactNode,
      size: number,
    ): ColumnDef<AuditRow> => ({
      id,
      header: t(`columns.${id}`),
      size,
      enableSorting: false,
      cell: ({ row }) => cell(row.original),
      meta: { label: t(`columns.${id}`) },
    });
    return [
      column('occurredAt', (r) => format.dateTime(r.occurredAt), 170),
      column('actor', (r) => r.actor?.name ?? t(`actors.${r.actorType}`), 180),
      column('action', (r) => actionLabel(r.action), 220),
      column('entity', (r) => <EntityLink row={r} />, 200),
      column('category', (r) => t(`categories.${r.category}`), 150),
      column('summary', (r) => <span className="truncate">{summary(r)}</span>, 240),
      column('ip', (r) => r.ip ?? '', 130),
    ];
  }, [t, format, actionLabel]);

  const filtered =
    filters.from ||
    filters.to ||
    filters.actorId ||
    filters.actorType ||
    filters.category ||
    filters.entityType ||
    action;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        help={<HelpButton />}
        title={t('title')}
        description={t('description')}
        actions={
          <ExportButton
            entity="audit"
            query={Object.fromEntries(
              Object.entries({ ...filters, action }).filter(([, v]) => Boolean(v)),
            )}
          />
        }
      />
      <div className="mb-3">
        <Segmented
          label={t('viewLabel')}
          value={filters.view}
          onChange={(v) => set({ view: v as Filters['view'], category: '' })}
          options={[
            { value: 'all', label: t('views.all') },
            { value: 'security', label: t('views.security') },
          ]}
        />
      </div>
      {filters.view === 'security' ? (
        <>
          <div className="mb-3">
            <Banner tone="info">{t('securityNote')}</Banner>
          </div>
          <SecurityAlertsCard />
        </>
      ) : null}
      <div className="mb-3 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        <Field label={t('filters.from')}>
          <Input type="date" value={filters.from} onChange={(e) => set({ from: e.target.value })} />
        </Field>
        <Field label={t('filters.to')}>
          <Input type="date" value={filters.to} onChange={(e) => set({ to: e.target.value })} />
        </Field>
        <Field label={t('filters.actor')}>
          <MemberSelect
            value={filters.actorId}
            onChange={(v) => set({ actorId: v, actorType: v ? '' : filters.actorType })}
            clearable
            placeholder={t('filters.anyone')}
          />
        </Field>
        <Field label={t('filters.actorType')}>
          <Select
            value={filters.actorType}
            onChange={(e) => set({ actorType: e.target.value, actorId: null })}
          >
            <option value="">{t('filters.any')}</option>
            {ACTORS.map((a) => (
              <option key={a} value={a}>
                {t(`actors.${a}`)}
              </option>
            ))}
          </Select>
        </Field>
        {filters.view === 'all' ? (
          <Field label={t('filters.category')}>
            <Select value={filters.category} onChange={(e) => set({ category: e.target.value })}>
              <option value="">{t('filters.any')}</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {t(`categories.${c}`)}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        <Field label={t('filters.entity')}>
          <Select value={filters.entityType} onChange={(e) => set({ entityType: e.target.value })}>
            <option value="">{t('filters.any')}</option>
            {ENTITIES.map((x) => (
              <option key={x} value={x}>
                {t(`entities.${x}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('filters.action')}>
          <Input
            value={filters.action}
            placeholder={t('filters.actionPlaceholder')}
            onChange={(e) => set({ action: e.target.value })}
          />
        </Field>
      </div>
      {list.error && !list.data ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : (
        <DataTable<AuditRow>
          caption={t('title')}
          columns={columns}
          data={rows}
          getRowId={(r) => r.id}
          loading={list.isPending}
          fill
          keyboard
          onRowClick={setOpen}
          hasMore={list.hasNextPage}
          loadingMore={list.isFetchingNextPage}
          onLoadMore={() => void list.fetchNextPage()}
          empty={
            <EmptyState icon={ScrollText} title={filtered ? t('emptyFiltered') : t('empty')} />
          }
        />
      )}
      <Drawer
        open={open !== null}
        onOpenChange={(o) => !o && setOpen(null)}
        title={open ? actionLabel(open.action) : ''}
        description={open ? format.dateTime(open.occurredAt) : undefined}
      >
        {open ? <Detail row={open} /> : null}
      </Drawer>
    </div>
  );
}

function summary(r: AuditRow): string {
  const keys = Object.keys(r.changes);
  return keys.length > 0 ? keys.slice(0, 4).join(', ') + (keys.length > 4 ? '…' : '') : '';
}

function EntityLink({ row }: { row: AuditRow }) {
  const t = useTranslations('settings.auditPage');
  const label = t.has(`entities.${row.entityType}`)
    ? t(`entities.${row.entityType}`)
    : row.entityType;
  const href = row.entityId ? HREF[row.entityType]?.(row.entityId) : undefined;
  return href ? (
    <Link href={href} className="truncate hover:underline" onClick={(e) => e.stopPropagation()}>
      {label}
    </Link>
  ) : (
    <span className="truncate">{label}</span>
  );
}

function Detail({ row }: { row: AuditRow }) {
  const t = useTranslations('settings.auditPage');
  const context = Object.entries(row.context ?? {});
  return (
    <div className="flex flex-col gap-5 text-sm">
      <dl className="grid grid-cols-[9rem_1fr] gap-x-3 gap-y-1.5">
        <dt className="text-ink-3">{t('columns.actor')}</dt>
        <dd>{row.actor?.name ?? t(`actors.${row.actorType}`)}</dd>
        <dt className="text-ink-3">{t('columns.category')}</dt>
        <dd>{t(`categories.${row.category}`)}</dd>
        <dt className="text-ink-3">{t('columns.entity')}</dt>
        <dd className="min-w-0 break-words">
          <EntityLink row={row} />
          {row.entityId ? <span className="text-ink-3 block text-xs">{row.entityId}</span> : null}
        </dd>
        <dt className="text-ink-3">{t('detail.action')}</dt>
        <dd className="font-mono text-xs">{row.action}</dd>
        <dt className="text-ink-3">{t('columns.ip')}</dt>
        <dd>{row.ip ?? '—'}</dd>
        <dt className="text-ink-3">{t('detail.userAgent')}</dt>
        <dd className="min-w-0 break-words text-xs">{row.userAgent ?? '—'}</dd>
        <dt className="text-ink-3">{t('detail.requestId')}</dt>
        <dd className="font-mono text-xs">{row.requestId ?? '—'}</dd>
      </dl>
      <section>
        <h3 className="mb-1 font-medium">{t('detail.changes')}</h3>
        {Object.keys(row.changes).length > 0 ? (
          <Changes changes={row.changes} />
        ) : (
          <p className="text-ink-3">{t('detail.noChanges')}</p>
        )}
      </section>
      {context.length > 0 ? (
        <section>
          <h3 className="mb-1 font-medium">{t('detail.context')}</h3>
          <dl className="grid grid-cols-[9rem_1fr] gap-x-3 gap-y-1">
            {context.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-ink-3">{k}</dt>
                <dd className="min-w-0 font-mono text-xs break-words">
                  {typeof v === 'string' ? v : JSON.stringify(v)}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}
    </div>
  );
}
