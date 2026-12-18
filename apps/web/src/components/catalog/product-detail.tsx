'use client';

import type { ProductDto } from '@crm/contracts';
import {
  Badge,
  Banner,
  Button,
  buttonClass,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Field,
  IconButton,
  Input,
  RichText,
  Select,
  Skeleton,
  Tabs,
  toast,
  type RichTextDoc,
  type TabItem,
} from '@crm/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Pencil, Plus, Power, SearchX, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { History } from '@/components/customers/history';
import { LoadError } from '@/components/load-error';
import { ProposalStatusBadge, todayIso } from '@/components/proposals/bits';
import { useSession } from '@/components/session';
import { productHref, refreshCatalog, usePriceLists, useProduct } from '@/lib/catalog';
import { api, ApiError } from '@/lib/client-api';
import { proposalHref } from '@/lib/proposals';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import { useLabel } from '@/lib/use-label';
import { useListValues } from '@/components/customers/pickers';
import { ProductDialog } from './product-dialog';

export function ProductDetail({ id }: { id: string }) {
  const t = useTranslations('catalog');
  const product = useProduct(id);
  if (product.error && !product.data) {
    if (product.error instanceof ApiError && product.error.status === 404)
      return (
        <EmptyState
          icon={SearchX}
          title={t('productNotFound')}
          actions={
            <Link href="/catalog" className={buttonClass()}>
              {t('backToCatalog')}
            </Link>
          }
        />
      );
    return <LoadError error={product.error} retry={product.refetch} />;
  }
  if (!product.data) return <Skeleton className="h-64" />;
  return <Detail product={product.data} />;
}

function Detail({ product: p }: { product: ProductDto }) {
  const t = useTranslations('catalog');
  const ui = useTranslations();
  const router = useRouter();
  const client = useQueryClient();
  const label = useLabel();
  const { can } = useSession();
  const { showError } = useErrors();
  const [editing, setEditing] = useState(false);
  const [confirmDeactivate, setConfirmDeactivate] = useState(false);
  const [tab, setTab] = useState('data');
  const units = useListValues('unit');
  const unit = units.find((u) => u.id === p.unitId);
  const toggle = useMutation({
    mutationFn: () =>
      api(`catalog/products/${p.id}`, {
        method: 'PATCH',
        body: { isActive: !p.isActive, version: p.version },
      }),
    onSuccess: () => {
      setConfirmDeactivate(false);
      void refreshCatalog(client);
    },
    onError: showError,
  });
  const remove = useMutation({
    mutationFn: () => api(`catalog/products/${p.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast({ title: t('productDeleted', { name: p.name }) });
      void refreshCatalog(client);
      router.push('/catalog');
    },
    onError: showError,
  });
  const tabs: TabItem[] = [
    {
      value: 'data',
      label: t('tabsDetail.data'),
      content: (
        <div className="flex flex-col gap-4">
          <dl className="grid grid-cols-[160px_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-ink-2">{t('fields.kind')}</dt>
            <dd>{t(`kinds.${p.kind}`)}</dd>
            <dt className="text-ink-2">{t('fields.code')}</dt>
            <dd>{p.code ?? '—'}</dd>
            {p.nameI18n?.en ? (
              <>
                <dt className="text-ink-2">{t('fields.nameEn')}</dt>
                <dd>{p.nameI18n.en}</dd>
              </>
            ) : null}
            <dt className="text-ink-2">{t('fields.category')}</dt>
            <dd>{p.category ? label(p.category.name) : '—'}</dd>
            <dt className="text-ink-2">{t('fields.unit')}</dt>
            <dd>{unit ? label(unit.label) : '—'}</dd>
            <dt className="text-ink-2">{t('fields.recurrence')}</dt>
            <dd>
              {ui(`proposals.recurrence.${p.recurrence}`)}
              {p.defaultTermMonths ? ` · ${t('termMonths', { count: p.defaultTermMonths })}` : ''}
            </dd>
            {p.kind === 'bundle' ? (
              <>
                <dt className="text-ink-2">{t('fields.bundlePricing')}</dt>
                <dd>{t(`bundlePricing.${p.bundlePricing ?? 'sum_of_items'}`)}</dd>
              </>
            ) : null}
          </dl>
          {p.description ? <RichText doc={p.description as RichTextDoc} /> : null}
          {p.kind === 'bundle' ? (
            <section>
              <h2 className="mb-2 font-semibold">{t('components')}</h2>
              <ul className="flex flex-col gap-1 text-sm">
                {p.items.map((i) => (
                  <li key={i.id}>
                    <Link href={productHref(i.product.id)} className="hover:underline">
                      {i.product.name}
                    </Link>{' '}
                    × {Number(i.quantity)}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {p.inBundles.length > 0 ? (
            <section>
              <h2 className="mb-2 font-semibold">{t('inBundles')}</h2>
              <ul className="flex flex-col gap-1 text-sm">
                {p.inBundles.map((b) => (
                  <li key={b.id}>
                    <Link href={productHref(b.id)} className="hover:underline">
                      {b.name}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      ),
    },
    { value: 'prices', label: t('tabsDetail.prices'), content: <Prices product={p} /> },
    {
      value: 'usage',
      label: t('tabsDetail.usage'),
      content: (
        <div className="flex flex-col gap-3 text-sm">
          <p>{t('openProposals', { count: p.usage.openProposals })}</p>
          <ul className="divide-line flex flex-col divide-y">
            {p.usage.recentProposals.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center gap-2 py-2">
                <Link
                  href={proposalHref(x.id)}
                  className="font-medium tabular-nums hover:underline"
                >
                  {x.number}
                </Link>
                <span className="truncate">{x.title}</span>
                <ProposalStatusBadge status={x.status as never} />
              </li>
            ))}
          </ul>
        </div>
      ),
    },
    ...(can('audit.view')
      ? [
          {
            value: 'history',
            label: t('tabsDetail.history'),
            content: (
              <History path={`catalog/products/${p.id}`} queryKey={['catalog', 'product', p.id]} />
            ),
          },
        ]
      : []),
  ];
  return (
    <>
      <header className="mb-4">
        <Link
          href="/catalog"
          className="text-ink-2 hover:text-ink mb-2 inline-flex items-center gap-1 text-sm"
        >
          <ArrowLeft size={14} aria-hidden />
          {t('backToCatalog')}
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold">
            {p.name}
            {p.code ? <span className="text-ink-2 text-sm font-normal">{p.code}</span> : null}
            {p.isActive ? <Badge tone="ok">{t('active')}</Badge> : <Badge>{t('inactive')}</Badge>}
          </h1>
          {p.can.edit ? (
            <div className="flex flex-wrap gap-2">
              <Button icon={Pencil} onClick={() => setEditing(true)}>
                {t('edit')}
              </Button>
              <Button
                icon={Power}
                loading={toggle.isPending}
                onClick={() => (p.isActive ? setConfirmDeactivate(true) : toggle.mutate())}
              >
                {t(p.isActive ? 'deactivate' : 'activate')}
              </Button>
              {p.can.delete ? (
                <IconButton
                  icon={Trash2}
                  label={t('deleteProduct')}
                  onClick={() => remove.mutate()}
                />
              ) : null}
            </div>
          ) : null}
        </div>
      </header>
      <Tabs label={t('productTabs')} value={tab} onChange={setTab} items={tabs} />
      {editing ? <ProductDialog product={p} onClose={() => setEditing(false)} /> : null}
      <ConfirmDialog
        open={confirmDeactivate}
        onOpenChange={setConfirmDeactivate}
        title={t('deactivateTitle', { name: p.name })}
        description={
          p.usage.openProposals > 0
            ? t('deactivateInUse', { count: p.usage.openProposals })
            : t('deactivateBody')
        }
        confirmLabel={t('deactivate')}
        loading={toggle.isPending}
        onConfirm={() => toggle.mutate()}
      />
    </>
  );
}

/** Precios por lista: el habitual y los temporales, con su vigencia (D33). */
function Prices({ product: p }: { product: ProductDto }) {
  const t = useTranslations('catalog');
  const format = useFormat();
  const client = useQueryClient();
  const { showError } = useErrors();
  const [adding, setAdding] = useState(false);
  const remove = useMutation({
    mutationFn: (priceId: string) => api(`catalog/prices/${priceId}`, { method: 'DELETE' }),
    onSettled: () => refreshCatalog(client),
    onError: showError,
  });
  const byList = new Map<string, ProductDto['prices']>();
  for (const price of p.prices)
    byList.set(price.priceList.id, [...(byList.get(price.priceList.id) ?? []), price]);
  const today = todayIso();
  return (
    <div className="flex flex-col gap-4">
      {p.kind === 'bundle' && p.bundlePricing === 'sum_of_items' ? (
        <Banner tone="info">{t('bundleSumHint')}</Banner>
      ) : null}
      {p.can.edit && !(p.kind === 'bundle' && p.bundlePricing === 'sum_of_items') ? (
        <div>
          <Button icon={Plus} onClick={() => setAdding(true)}>
            {t('addPrice')}
          </Button>
        </div>
      ) : null}
      {byList.size === 0 ? <p className="text-ink-2 text-sm">{t('noPrices')}</p> : null}
      {[...byList.values()].map((prices) => {
        const list = (prices[0] as ProductDto['prices'][number]).priceList;
        return (
          <section key={list.id}>
            <h2 className="mb-1 font-semibold">
              {list.name} · {list.currency}
            </h2>
            <ul className="flex flex-col gap-1 text-sm">
              {prices
                .sort((a, b) =>
                  a.validTo === null
                    ? -1
                    : b.validTo === null
                      ? 1
                      : a.validFrom.localeCompare(b.validFrom),
                )
                .map((x) => {
                  const current =
                    x.validFrom <= today && (x.validTo === null || x.validTo >= today);
                  return (
                    <li key={x.id} className="flex flex-wrap items-center gap-2">
                      <span className="font-medium tabular-nums">
                        {format.money(x.unitPrice, list.currency)}
                      </span>
                      <span className="text-ink-2">
                        {x.validTo === null
                          ? t('regularSince', { date: format.day(x.validFrom) })
                          : `${format.day(x.validFrom)} – ${format.day(x.validTo)}`}
                      </span>
                      {x.validTo !== null ? (
                        <Badge tone={current ? 'warn' : 'neutral'}>{t('temporary')}</Badge>
                      ) : null}
                      {p.can.edit ? (
                        <IconButton
                          icon={Trash2}
                          label={t('deletePrice')}
                          onClick={() => remove.mutate(x.id)}
                        />
                      ) : null}
                    </li>
                  );
                })}
            </ul>
          </section>
        );
      })}
      {adding ? <PriceDialog product={p} onClose={() => setAdding(false)} /> : null}
    </div>
  );
}

function PriceDialog({ product, onClose }: { product: ProductDto; onClose: () => void }) {
  const t = useTranslations();
  const client = useQueryClient();
  const errors = useFormErrors();
  const lists = (usePriceLists().data ?? []).filter((l) => l.isActive);
  const [priceListId, setPriceListId] = useState('');
  const [unitPrice, setUnitPrice] = useState('');
  const [validFrom, setValidFrom] = useState(todayIso());
  const [validTo, setValidTo] = useState('');
  const save = useMutation({
    mutationFn: () =>
      api('catalog/prices', {
        method: 'POST',
        body: {
          priceListId: priceListId || lists[0]?.id,
          productId: product.id,
          unitPrice: unitPrice.trim().replace(',', '.'),
          validFrom,
          validTo: validTo || null,
        },
      }),
    onSuccess: () => {
      void refreshCatalog(client);
      onClose();
    },
    onError: errors.fromApi,
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('catalog.addPrice')}
      description={t('catalog.priceHint')}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            {t('ui.save')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('catalog.priceList')} error={errors.errorOf('priceListId')}>
          <Select
            value={priceListId || lists[0]?.id || ''}
            onChange={(e) => setPriceListId(e.target.value)}
          >
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name} · {l.currency}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('catalog.fields.unitPrice')} required error={errors.errorOf('unitPrice')}>
          <Input
            inputMode="decimal"
            value={unitPrice}
            onChange={(e) => setUnitPrice(e.target.value)}
          />
        </Field>
        <Field label={t('catalog.fields.validFrom')} error={errors.errorOf('validFrom')}>
          <Input type="date" value={validFrom} onChange={(e) => setValidFrom(e.target.value)} />
        </Field>
        <Field
          label={t('catalog.fields.validTo')}
          hint={t('catalog.validToHint')}
          error={errors.errorOf('validTo')}
        >
          <Input
            type="date"
            min={validFrom}
            value={validTo}
            onChange={(e) => setValidTo(e.target.value)}
          />
        </Field>
      </div>
    </Dialog>
  );
}
