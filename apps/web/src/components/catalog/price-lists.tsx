'use client';

import type { PriceListDto, PriceListItem } from '@crm/contracts';
import {
  Badge,
  Banner,
  Button,
  Checkbox,
  Combobox,
  Dialog,
  Drawer,
  EmptyState,
  Field,
  IconButton,
  Input,
  MultiSelect,
  Select,
  Skeleton,
  Switch,
  toast,
} from '@crm/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ListOrdered, Percent, Plus, Trash2, Users } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { CustomerSelect, ListMultiSelect } from '@/components/customers/pickers';
import { LoadError } from '@/components/load-error';
import { CurrencySelect } from '@/components/opportunities/create';
import { todayIso } from '@/components/proposals/bits';
import { useSession } from '@/components/session';
import { refreshCatalog, usePriceListItems, usePriceLists, useProducts } from '@/lib/catalog';
import { api } from '@/lib/client-api';
import { knownNames, useLookups } from '@/lib/customers';
import { useDebounced } from '@/lib/use-debounced';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';

const decimal = (v: string) => v.trim().replace(',', '.');

export function PriceLists() {
  const t = useTranslations('catalog');
  const format = useFormat();
  const { can } = useSession();
  const lists = usePriceLists();
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const current = lists.data?.find((l) => l.id === open) ?? null;
  if (lists.error && !lists.data) return <LoadError error={lists.error} retry={lists.refetch} />;
  if (!lists.data) return <Skeleton className="h-32" />;
  return (
    <div className="flex flex-col gap-3">
      {can('catalog.create') ? (
        <div>
          <Button icon={Plus} onClick={() => setCreating(true)}>
            {t('newPriceList')}
          </Button>
        </div>
      ) : null}
      {lists.data.length === 0 ? (
        <EmptyState icon={ListOrdered} title={t('empty.priceLists')} />
      ) : (
        <ul className="divide-line flex flex-col divide-y">
          {lists.data.map((l) => (
            <li key={l.id}>
              <button
                type="button"
                className="hover:bg-muted flex w-full flex-wrap items-center justify-between gap-3 rounded-sm px-2 py-3 text-left"
                onClick={() => setOpen(l.id)}
              >
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{l.name}</span>
                  <Badge>{l.currency}</Badge>
                  {l.isDefault ? <Badge tone="accent">{t('default')}</Badge> : null}
                  {l.isActive ? null : <Badge>{t('inactive')}</Badge>}
                </span>
                <span className="text-ink-2 flex flex-wrap gap-3 text-sm">
                  <span>{t('productCount', { count: l.productCount })}</span>
                  {l.validFrom || l.validTo ? (
                    <span>
                      {l.validFrom ? format.day(l.validFrom) : '…'} –{' '}
                      {l.validTo ? format.day(l.validTo) : '…'}
                    </span>
                  ) : null}
                  {l.parties.length + l.segmentIds.length > 0 ? (
                    <span>
                      {t('assignedCount', { count: l.parties.length + l.segmentIds.length })}
                    </span>
                  ) : null}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {creating ? <PriceListDialog onClose={() => setCreating(false)} /> : null}
      {current ? <PriceListEditor list={current} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

function PriceListDialog({ list, onClose }: { list?: PriceListDto; onClose: () => void }) {
  const t = useTranslations();
  const client = useQueryClient();
  const errors = useFormErrors();
  const { data: lookups } = useLookups();
  const [name, setName] = useState(list?.name ?? '');
  const [currency, setCurrency] = useState(list?.currency ?? lookups?.currencies[0] ?? '');
  const [isDefault, setIsDefault] = useState(list?.isDefault ?? false);
  const [isActive, setIsActive] = useState(list?.isActive ?? true);
  const [validFrom, setValidFrom] = useState(list?.validFrom ?? '');
  const [validTo, setValidTo] = useState(list?.validTo ?? '');
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: name.trim(),
        isDefault,
        isActive,
        validFrom: validFrom || null,
        validTo: validTo || null,
      };
      return list
        ? api(`catalog/price-lists/${list.id}`, {
            method: 'PATCH',
            body: { ...body, version: list.version },
          })
        : api('catalog/price-lists', { method: 'POST', body: { ...body, currency } });
    },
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
      title={list ? t('catalog.editPriceList') : t('catalog.newPriceList')}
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
        <Field label={t('catalog.fields.name')} required error={errors.errorOf('name')}>
          <Input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('catalog.fields.currency')} error={errors.errorOf('currency')}>
          {list ? (
            <Input value={currency} disabled />
          ) : (
            <CurrencySelect value={currency} onChange={setCurrency} />
          )}
        </Field>
        <Field label={t('catalog.fields.validFrom')} error={errors.errorOf('validFrom')}>
          <Input type="date" value={validFrom} onChange={(e) => setValidFrom(e.target.value)} />
        </Field>
        <Field label={t('catalog.fields.validTo')} error={errors.errorOf('validTo')}>
          <Input type="date" value={validTo} onChange={(e) => setValidTo(e.target.value)} />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={isDefault} onCheckedChange={(v) => setIsDefault(v === true)} />
          {t('catalog.defaultForCurrency')}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={isActive} onCheckedChange={setIsActive} />
          {t('catalog.active')}
        </label>
      </div>
    </Dialog>
  );
}

/** Editor de la lista: precios por producto, carga masiva por porcentaje y asignación. */
function PriceListEditor({ list, onClose }: { list: PriceListDto; onClose: () => void }) {
  const t = useTranslations('catalog');
  const ui = useTranslations('ui');
  const client = useQueryClient();
  const { showError } = useErrors();
  const { can } = useSession();
  const items = usePriceListItems(list.id);
  const [dialog, setDialog] = useState<'edit' | 'bulk' | 'assign' | null>(null);
  const [temporaryFor, setTemporaryFor] = useState<PriceListItem['product'] | null>(null);
  const editable = can('catalog.edit');
  const remove = useMutation({
    mutationFn: () => api(`catalog/price-lists/${list.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void refreshCatalog(client);
      onClose();
    },
    onError: showError,
  });
  return (
    <Drawer
      open
      width={760}
      onOpenChange={(o) => !o && onClose()}
      title={`${list.name} · ${list.currency}`}
      footer={<Button onClick={onClose}>{ui('close')}</Button>}
    >
      <div className="flex flex-col gap-4">
        {editable ? (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => setDialog('edit')}>
              {t('editPriceList')}
            </Button>
            <Button size="sm" icon={Percent} onClick={() => setDialog('bulk')}>
              {t('bulk.title')}
            </Button>
            <Button size="sm" icon={Users} onClick={() => setDialog('assign')}>
              {t('assign.title')}
            </Button>
            {can('catalog.delete') ? (
              <Button size="sm" variant="danger" icon={Trash2} onClick={() => remove.mutate()}>
                {t('deletePriceList')}
              </Button>
            ) : null}
          </div>
        ) : null}
        {items.error && !items.data ? (
          <LoadError error={items.error} retry={items.refetch} />
        ) : !items.data ? (
          <Skeleton className="h-32" />
        ) : (
          <table className="w-full text-sm">
            <caption className="sr-only">{t('prices')}</caption>
            <thead className="text-ink-2 border-line border-b text-left">
              <tr>
                <th className="py-2 pr-3 font-medium">{t('columns.name')}</th>
                <th className="py-2 pr-3 font-medium">{t('regularPrice')}</th>
                <th className="py-2 font-medium">{t('temporaryPrices')}</th>
              </tr>
            </thead>
            <tbody>
              {items.data.map((item) => (
                <tr key={item.product.id} className="border-line border-b align-top">
                  <td className="py-2 pr-3">
                    {item.product.name}
                    {item.product.code ? (
                      <span className="text-ink-3"> · {item.product.code}</span>
                    ) : null}
                  </td>
                  <td className="py-2 pr-3">
                    <RegularPrice list={list} item={item} editable={editable} />
                  </td>
                  <td className="py-2">
                    <TemporaryPrices
                      list={list}
                      item={item}
                      editable={editable}
                      onAdd={() => setTemporaryFor(item.product)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {editable ? <AddProductPrice list={list} items={items.data ?? []} /> : null}
      </div>
      {dialog === 'edit' ? <PriceListDialog list={list} onClose={() => setDialog(null)} /> : null}
      {dialog === 'bulk' ? <BulkDialog list={list} onClose={() => setDialog(null)} /> : null}
      {dialog === 'assign' ? <AssignDialog list={list} onClose={() => setDialog(null)} /> : null}
      {temporaryFor ? (
        <TemporaryDialog list={list} product={temporaryFor} onClose={() => setTemporaryFor(null)} />
      ) : null}
    </Drawer>
  );
}

function usePriceMutation() {
  const client = useQueryClient();
  const { showError } = useErrors();
  return useMutation({
    mutationFn: ({
      method,
      path,
      body,
    }: {
      method: 'POST' | 'PATCH' | 'DELETE';
      path: string;
      body?: unknown;
    }) => api(path, { method, body }),
    onSuccess: () => refreshCatalog(client),
    onError: showError,
  });
}

function RegularPrice({
  list,
  item,
  editable,
}: {
  list: PriceListDto;
  item: PriceListItem;
  editable: boolean;
}) {
  const t = useTranslations('catalog');
  const format = useFormat();
  const [value, setValue] = useState<string | null>(null);
  const mutate = usePriceMutation();
  if (!editable || value === null)
    return (
      <button
        type="button"
        disabled={!editable}
        className="tabular-nums enabled:hover:underline"
        onClick={() => setValue(item.regular ? Number(item.regular.unitPrice).toString() : '')}
      >
        {item.regular ? format.money(item.regular.unitPrice, list.currency) : t('setPrice')}
      </button>
    );
  const commit = () => {
    const v = decimal(value);
    setValue(null);
    if (!v) return;
    if (item.regular)
      mutate.mutate({
        method: 'PATCH',
        path: `catalog/prices/${item.regular.id}`,
        body: { unitPrice: v },
      });
    else
      mutate.mutate({
        method: 'POST',
        path: 'catalog/prices',
        body: {
          priceListId: list.id,
          productId: item.product.id,
          unitPrice: v,
          validFrom: todayIso(),
        },
      });
  };
  return (
    <Input
      autoFocus
      inputMode="decimal"
      aria-label={t('regularPrice')}
      className="w-32"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') setValue(null);
      }}
    />
  );
}

function TemporaryPrices({
  list,
  item,
  editable,
  onAdd,
}: {
  list: PriceListDto;
  item: PriceListItem;
  editable: boolean;
  onAdd: () => void;
}) {
  const t = useTranslations('catalog');
  const format = useFormat();
  const mutate = usePriceMutation();
  return (
    <div className="flex flex-col gap-1">
      {item.temporary.map((p) => (
        <span key={p.id} className="flex items-center gap-2">
          <span className="tabular-nums">{format.money(p.unitPrice, list.currency)}</span>
          <span className="text-ink-2">
            {format.day(p.validFrom)} – {format.day(p.validTo)}
          </span>
          {editable ? (
            <IconButton
              icon={Trash2}
              label={t('deletePrice')}
              onClick={() => mutate.mutate({ method: 'DELETE', path: `catalog/prices/${p.id}` })}
            />
          ) : null}
        </span>
      ))}
      {editable ? (
        <button
          type="button"
          className="text-accent-ink self-start hover:underline"
          onClick={onAdd}
        >
          {t('addTemporary')}
        </button>
      ) : null}
    </div>
  );
}

/** D33: un temporal reemplaza al habitual en sus fechas; no puede superponerse con otro. */
function TemporaryDialog({
  list,
  product,
  onClose,
}: {
  list: PriceListDto;
  product: PriceListItem['product'];
  onClose: () => void;
}) {
  const t = useTranslations();
  const client = useQueryClient();
  const errors = useFormErrors();
  const [unitPrice, setUnitPrice] = useState('');
  const [validFrom, setValidFrom] = useState(todayIso());
  const [validTo, setValidTo] = useState('');
  const save = useMutation({
    mutationFn: () =>
      api('catalog/prices', {
        method: 'POST',
        body: {
          priceListId: list.id,
          productId: product.id,
          unitPrice: decimal(unitPrice),
          validFrom,
          validTo: validTo || undefined,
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
      title={t('catalog.temporaryTitle', { name: product.name })}
      description={t('catalog.temporaryHint')}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            {t('ui.save')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-3">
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
        <Field label={t('catalog.fields.validTo')} required error={errors.errorOf('validTo')}>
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

function AddProductPrice({ list, items }: { list: PriceListDto; items: PriceListItem[] }) {
  const t = useTranslations('catalog');
  const [q, setQ] = useState('');
  const [productId, setProductId] = useState<string | null>(null);
  const [price, setPrice] = useState('');
  const search = useDebounced(q.trim());
  const products = useProducts(
    { tab: 'items', status: 'active', ...(search ? { q: search } : {}) },
    20,
  );
  const bundles = useProducts(
    { tab: 'bundles', status: 'active', ...(search ? { q: search } : {}) },
    20,
  );
  const mutate = usePriceMutation();
  const taken = new Set(items.map((i) => i.product.id));
  const options = [
    ...(products.data?.pages.flatMap((x) => x.items) ?? []),
    ...(bundles.data?.pages.flatMap((x) => x.items) ?? []),
  ]
    .filter((x) => !taken.has(x.id))
    .map((x) => ({ value: x.id, label: x.name, ...(x.code ? { hint: x.code } : {}) }));
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Field label={t('addProductToList')} className="min-w-60 flex-1">
        <Combobox
          options={options}
          value={productId}
          onChange={setProductId}
          onSearch={setQ}
          loading={products.isFetching}
          {...(productId
            ? { selectedLabel: options.find((o) => o.value === productId)?.label }
            : {})}
        />
      </Field>
      <Field label={t('regularPrice')}>
        <Input
          inputMode="decimal"
          className="w-32"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
        />
      </Field>
      <Button
        icon={Plus}
        disabled={!productId || !decimal(price)}
        loading={mutate.isPending}
        onClick={() =>
          mutate.mutate(
            {
              method: 'POST',
              path: 'catalog/prices',
              body: {
                priceListId: list.id,
                productId,
                unitPrice: decimal(price),
                validFrom: todayIso(),
              },
            },
            {
              onSuccess: () => {
                setProductId(null);
                setPrice('');
              },
            },
          )
        }
      >
        {t('addPrice')}
      </Button>
    </div>
  );
}

/** Carga masiva: precios de una lista base (o de la misma) por un porcentaje. */
function BulkDialog({ list, onClose }: { list: PriceListDto; onClose: () => void }) {
  const t = useTranslations();
  const client = useQueryClient();
  const errors = useFormErrors();
  const lists = usePriceLists().data ?? [];
  const [sourcePriceListId, setSource] = useState(list.id);
  const [percent, setPercent] = useState('');
  const [validFrom, setValidFrom] = useState(todayIso());
  const [temporary, setTemporary] = useState(false);
  const [validTo, setValidTo] = useState('');
  const save = useMutation({
    mutationFn: () =>
      api<{ updated: number; skipped: number }>(`catalog/price-lists/${list.id}/bulk`, {
        method: 'POST',
        body: {
          sourcePriceListId,
          percent: decimal(percent),
          validFrom,
          ...(temporary ? { temporary: { validTo } } : {}),
        },
      }),
    onSuccess: (r) => {
      toast({ title: t('catalog.bulk.done', { updated: r.updated, skipped: r.skipped }) });
      void refreshCatalog(client);
      onClose();
    },
    onError: errors.fromApi,
  });
  const source = lists.find((l) => l.id === sourcePriceListId);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('catalog.bulk.title')}
      description={t('catalog.bulk.hint')}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            {t('catalog.bulk.apply')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('catalog.bulk.source')}>
          <Select value={sourcePriceListId} onChange={(e) => setSource(e.target.value)}>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name} · {l.currency}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label={t('catalog.bulk.percent')}
          hint={t('catalog.bulk.percentHint')}
          error={errors.errorOf('percent')}
        >
          <Input inputMode="decimal" value={percent} onChange={(e) => setPercent(e.target.value)} />
        </Field>
        {source && source.currency !== list.currency ? (
          <div className="sm:col-span-2">
            <Banner tone="info">
              {t('catalog.bulk.converts', { from: source.currency, to: list.currency })}
            </Banner>
          </div>
        ) : null}
        <Field label={t('catalog.fields.validFrom')} error={errors.errorOf('validFrom')}>
          <Input type="date" value={validFrom} onChange={(e) => setValidFrom(e.target.value)} />
        </Field>
        <label className="flex items-center gap-2 self-end text-sm">
          <Checkbox checked={temporary} onCheckedChange={(v) => setTemporary(v === true)} />
          {t('catalog.bulk.temporary')}
        </label>
        {temporary ? (
          <Field label={t('catalog.fields.validTo')} error={errors.errorOf('temporary.validTo')}>
            <Input
              type="date"
              min={validFrom}
              value={validTo}
              onChange={(e) => setValidTo(e.target.value)}
            />
          </Field>
        ) : null}
      </div>
    </Dialog>
  );
}

/** Asignación a clientes y segmentos: una lista por cliente y moneda. */
function AssignDialog({ list, onClose }: { list: PriceListDto; onClose: () => void }) {
  const t = useTranslations();
  const client = useQueryClient();
  const errors = useFormErrors();
  const [parties, setParties] = useState(list.parties);
  const [segmentIds, setSegmentIds] = useState(list.segmentIds);
  const [picking, setPicking] = useState<string | null>(null);
  for (const p of parties) knownNames.set(p.id, p.name);
  const save = useMutation({
    mutationFn: () =>
      api(`catalog/price-lists/${list.id}/assignments`, {
        method: 'PUT',
        body: { partyIds: parties.map((p) => p.id), segmentIds },
      }),
    onSuccess: () => {
      void refreshCatalog(client);
      onClose();
    },
    onError: errors.fromApi,
  });
  const taken = errors.errorOf('partyIds');
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('catalog.assign.title')}
      description={t('catalog.assign.hint', { currency: list.currency })}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            {t('ui.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('catalog.assign.segments')}>
          <ListMultiSelect list="segment" value={segmentIds} onChange={setSegmentIds} />
        </Field>
        <Field label={t('catalog.assign.customers')} error={taken}>
          <CustomerSelect
            value={picking}
            exclude={parties.map((p) => p.id)}
            onChange={(id) => {
              setPicking(null);
              if (id)
                setParties([
                  ...parties,
                  { id, kind: 'company', name: knownNames.get(id) ?? id, restricted: false },
                ]);
            }}
          />
        </Field>
        <MultiSelect
          aria-label={t('catalog.assign.customers')}
          options={parties.map((p) => ({ value: p.id, label: p.name }))}
          value={parties.map((p) => p.id)}
          onChange={(ids) => setParties(parties.filter((p) => ids.includes(p.id)))}
        />
      </div>
    </Dialog>
  );
}
