'use client';

import type { ProductCategory, ProductRow } from '@crm/contracts';
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  IconButton,
  Input,
  PageHeader,
  Segmented,
  Select,
  cn,
  toast,
  type ColumnDef,
} from '@crm/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, FolderPlus, Package, Pencil, Plus, Trash2, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { ExportButton } from '@/components/export-button';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import {
  categoryTree,
  productHref,
  refreshCatalog,
  useCategories,
  useProducts,
} from '@/lib/catalog';
import { api } from '@/lib/client-api';
import { useDebounced } from '@/lib/use-debounced';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';
import { useLabel } from '@/lib/use-label';
import { DiscountRules } from './discounts';
import { PriceLists } from './price-lists';
import { ProductDialog } from './product-dialog';
import { HelpButton } from '@/components/help/help';

const TABS = ['items', 'bundles', 'priceLists', 'discounts'] as const;
type Tab = (typeof TABS)[number];

/** Catálogo: productos y servicios, paquetes, listas de precios y descuentos (§7.7). */
export function CatalogPage() {
  const t = useTranslations('catalog');
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { can } = useSession();
  const raw = params.get('tab') as Tab | null;
  const tab: Tab = raw && TABS.includes(raw) ? raw : 'items';
  const [creating, setCreating] = useState(false);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        help={<HelpButton />}
        title={t('title')}
        actions={
          can('catalog.create') && (tab === 'items' || tab === 'bundles') ? (
            <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>
              {t(tab === 'bundles' ? 'newBundle' : 'newProduct')}
            </Button>
          ) : null
        }
      />
      <div className="mb-3 overflow-x-auto">
        <Segmented
          label={t('tabsLabel')}
          value={tab}
          onChange={(v) => router.replace(v === 'items' ? pathname : `${pathname}?tab=${v}`)}
          options={TABS.map((x) => ({ value: x, label: t(`tabs.${x}`) }))}
        />
      </div>
      {tab === 'items' || tab === 'bundles' ? <Products tab={tab} /> : null}
      {tab === 'priceLists' ? <PriceLists /> : null}
      {tab === 'discounts' ? <DiscountRules /> : null}
      {creating ? (
        <ProductDialog
          kind={tab === 'bundles' ? 'bundle' : 'product'}
          onClose={() => setCreating(false)}
        />
      ) : null}
    </div>
  );
}

function Products({ tab }: { tab: 'items' | 'bundles' }) {
  const t = useTranslations('catalog');
  const router = useRouter();
  const format = useFormat();
  const label = useLabel();
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [status, setStatus] = useState<'active' | 'inactive' | 'all'>('active');
  const [text, setText] = useState('');
  const q = useDebounced(text.trim());
  const query = {
    tab,
    status,
    ...(q ? { q } : {}),
    ...(categoryId ? { categoryId } : {}),
  };
  const list = useProducts(query);
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const columns = useMemo<ColumnDef<ProductRow>[]>(() => {
    const column = (
      id: string,
      cell: (r: ProductRow) => React.ReactNode,
      size: number,
    ): ColumnDef<ProductRow> => ({
      id,
      header: t(`columns.${id}`),
      size,
      enableSorting: false,
      cell: ({ row }) => cell(row.original),
      meta: { label: t(`columns.${id}`) },
    });
    return [
      column('code', (r) => <span className="tabular-nums">{r.code}</span>, 110),
      column(
        'name',
        (r) => (
          <Link href={productHref(r.id)} className="hover:text-accent-ink truncate hover:underline">
            {r.name}
          </Link>
        ),
        280,
      ),
      column('kind', (r) => t(`kinds.${r.kind}`), 110),
      column('category', (r) => (r.category ? label(r.category.name) : null), 170),
      column(
        'price',
        (r) =>
          r.defaultPrice ? (
            format.money(r.defaultPrice.unitPrice, r.defaultPrice.currency)
          ) : r.kind === 'bundle' && r.bundlePricing === 'sum_of_items' ? (
            t('bundlePricing.sum_of_items')
          ) : (
            <span className="text-ink-3">{t('noPrice')}</span>
          ),
        150,
      ),
      column('currencies', (r) => r.currencies.join(', '), 120),
      column(
        'status',
        (r) =>
          r.isActive ? <Badge tone="ok">{t('active')}</Badge> : <Badge>{t('inactive')}</Badge>,
        110,
      ),
    ];
  }, [t, label, format]);
  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
      <CategoryPanel selected={categoryId} onSelect={setCategoryId} />
      <div className="flex min-h-0 flex-col">
        <div className="mb-3 flex flex-wrap gap-2">
          <Input
            type="search"
            className="max-w-80"
            aria-label={t('search')}
            placeholder={t('search')}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <Select
            aria-label={t('statusFilter')}
            className="w-auto"
            value={status}
            onChange={(e) => setStatus(e.target.value as typeof status)}
          >
            <option value="active">{t('active')}</option>
            <option value="inactive">{t('inactive')}</option>
            <option value="all">{t('allStatuses')}</option>
          </Select>
          <ExportButton entity="products" query={query} />
        </div>
        {list.error && !list.data ? (
          <LoadError error={list.error} retry={list.refetch} />
        ) : (
          <DataTable<ProductRow>
            caption={t(`tabs.${tab}`)}
            columns={columns}
            data={rows}
            getRowId={(r) => r.id}
            loading={list.isPending}
            fill
            keyboard
            onRowClick={(r) => router.push(productHref(r.id))}
            hasMore={list.hasNextPage}
            loadingMore={list.isFetchingNextPage}
            onLoadMore={() => void list.fetchNextPage()}
            empty={<EmptyState icon={Package} title={t(`empty.${tab}`)} />}
          />
        )}
      </div>
    </div>
  );
}

/** Árbol de categorías: filtra el listado; quien edita el catálogo las crea y renombra. */
function CategoryPanel({
  selected,
  onSelect,
}: {
  selected: string | null;
  onSelect: (id: string | null) => void;
}) {
  const t = useTranslations('catalog');
  const label = useLabel();
  const client = useQueryClient();
  const { showError } = useErrors();
  const { can } = useSession();
  const categories = useCategories();
  const tree = categoryTree(categories.data ?? []);
  const [adding, setAdding] = useState<{ parentId: string | null } | null>(null);
  const [editing, setEditing] = useState<ProductCategory | null>(null);
  const [name, setName] = useState('');
  const done = () => {
    setAdding(null);
    setEditing(null);
    setName('');
    void refreshCatalog(client);
  };
  const create = useMutation({
    mutationFn: () =>
      api('catalog/categories', {
        method: 'POST',
        body: { name: { es: name.trim() }, parentId: adding?.parentId ?? null },
      }),
    onSuccess: done,
    onError: showError,
  });
  const rename = useMutation({
    mutationFn: (c: ProductCategory) =>
      api(`catalog/categories/${c.id}`, {
        method: 'PATCH',
        body: { name: { ...c.name, es: name.trim() }, version: c.version },
      }),
    onSuccess: done,
    onError: showError,
  });
  const remove = useMutation({
    mutationFn: (c: ProductCategory) => api(`catalog/categories/${c.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast({ title: t('categoryDeleted') });
      onSelect(null);
      done();
    },
    onError: showError,
  });
  const form = (submit: () => void, pending: boolean) => (
    <span className="flex items-center gap-1">
      <Input
        autoFocus
        aria-label={t('categoryName')}
        value={name}
        maxLength={120}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && name.trim()) submit();
          if (e.key === 'Escape') done();
        }}
      />
      <IconButton
        icon={Check}
        label={t('saveCategory')}
        disabled={!name.trim() || pending}
        onClick={submit}
      />
      <IconButton icon={X} label={t('cancel')} onClick={done} />
    </span>
  );
  return (
    <nav
      aria-label={t('categories')}
      className="border-line-strong flex flex-col gap-1 rounded-md border p-2 text-sm"
    >
      <div className="flex items-center justify-between px-1">
        <span className="font-semibold">{t('categories')}</span>
        {can('catalog.create') ? (
          <IconButton
            icon={FolderPlus}
            label={t('newCategory')}
            onClick={() => {
              setEditing(null);
              setName('');
              setAdding({ parentId: selected });
            }}
          />
        ) : null}
      </div>
      {categories.error ? <LoadError error={categories.error} retry={categories.refetch} /> : null}
      <button
        type="button"
        className={cn(
          'rounded-sm px-2 py-1 text-left hover:bg-muted',
          selected === null && 'bg-accent-subtle text-accent-ink',
        )}
        onClick={() => onSelect(null)}
      >
        {t('allCategories')}
      </button>
      {tree.map(({ category: c, depth }) =>
        editing?.id === c.id ? (
          <div key={c.id} style={{ paddingLeft: depth * 12 }}>
            {form(() => rename.mutate(c), rename.isPending)}
          </div>
        ) : (
          <div key={c.id} className="group flex items-center" style={{ paddingLeft: depth * 12 }}>
            <button
              type="button"
              className={cn(
                'min-w-0 flex-1 truncate rounded-sm px-2 py-1 text-left hover:bg-muted',
                selected === c.id && 'bg-accent-subtle text-accent-ink',
              )}
              onClick={() => onSelect(c.id)}
            >
              {label(c.name)} <span className="text-ink-3">{c.productCount}</span>
            </button>
            {can('catalog.edit') ? (
              <span className="hidden group-focus-within:flex group-hover:flex">
                <IconButton
                  icon={Pencil}
                  label={t('renameCategory')}
                  onClick={() => {
                    setAdding(null);
                    setName(c.name.es);
                    setEditing(c);
                  }}
                />
                {can('catalog.delete') ? (
                  <IconButton
                    icon={Trash2}
                    label={t('deleteCategory')}
                    onClick={() => remove.mutate(c)}
                  />
                ) : null}
              </span>
            ) : null}
          </div>
        ),
      )}
      {adding ? form(() => create.mutate(), create.isPending) : null}
    </nav>
  );
}
