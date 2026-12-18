'use client';

import type { ProductDto, ProductKind, ProductRecurrence } from '@crm/contracts';
import {
  Button,
  Combobox,
  Dialog,
  Field,
  IconButton,
  Input,
  RichTextEditor,
  Select,
  toast,
  type RichTextDoc,
} from '@crm/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ListSelect } from '@/components/customers/pickers';
import {
  categoryTree,
  productHref,
  refreshCatalog,
  useCategories,
  useProducts,
} from '@/lib/catalog';
import { api } from '@/lib/client-api';
import { useDebounced } from '@/lib/use-debounced';
import { useFormErrors } from '@/lib/use-form-errors';
import { useLabel } from '@/lib/use-label';

export const RECURRENCES: ProductRecurrence[] = [
  'one_time',
  'monthly',
  'quarterly',
  'semiannual',
  'yearly',
];

export function CategorySelect({
  value,
  onChange,
  emptyLabel,
  'aria-label': ariaLabel,
}: {
  value: string | null;
  onChange: (v: string | null) => void;
  emptyLabel: string;
  'aria-label'?: string;
}) {
  const label = useLabel();
  const tree = categoryTree(useCategories().data ?? []);
  return (
    <Select
      aria-label={ariaLabel}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value || null)}
    >
      <option value="">{emptyLabel}</option>
      {tree.map(({ category, depth }) => (
        <option key={category.id} value={category.id}>
          {'  '.repeat(depth)}
          {depth > 0 ? '└ ' : ''}
          {label(category.name)}
        </option>
      ))}
    </Select>
  );
}

/** Alta o edición de un producto, servicio o paquete. */
export function ProductDialog({
  product,
  kind: initialKind = 'product',
  onClose,
}: {
  product?: ProductDto;
  kind?: ProductKind;
  onClose: () => void;
}) {
  const t = useTranslations();
  const router = useRouter();
  const client = useQueryClient();
  const errors = useFormErrors();
  const [kind, setKind] = useState<ProductKind>(product?.kind ?? initialKind);
  const [code, setCode] = useState(product?.code ?? '');
  const [name, setName] = useState(product?.name ?? '');
  const [nameEn, setNameEn] = useState(product?.nameI18n?.en ?? '');
  const [categoryId, setCategoryId] = useState<string | null>(product?.category?.id ?? null);
  const [unitId, setUnitId] = useState<string | null>(product?.unitId ?? null);
  const [recurrence, setRecurrence] = useState<ProductRecurrence>(
    product?.recurrence ?? 'one_time',
  );
  const [term, setTerm] = useState(product?.defaultTermMonths?.toString() ?? '');
  const [description, setDescription] = useState<RichTextDoc | null>(
    (product?.description as RichTextDoc | null) ?? null,
  );
  const [bundlePricing, setBundlePricing] = useState(product?.bundlePricing ?? 'sum_of_items');
  const [items, setItems] = useState(
    product?.items.map((i) => ({
      productId: i.product.id,
      name: i.product.name,
      quantity: i.quantity,
    })) ?? [],
  );
  const [q, setQ] = useState('');
  const search = useDebounced(q.trim());
  const candidates = useProducts(
    { tab: 'items', status: 'active', ...(search ? { q: search } : {}) },
    20,
    kind === 'bundle',
  );
  const save = useMutation({
    mutationFn: () => {
      const body = {
        code: code.trim() || null,
        name: name.trim(),
        nameI18n: nameEn.trim() ? { en: nameEn.trim() } : null,
        categoryId,
        unitId,
        recurrence,
        defaultTermMonths: term ? Number(term) : null,
        description,
        ...(kind === 'bundle'
          ? {
              bundlePricing,
              items: items.map((i) => ({
                productId: i.productId,
                quantity: i.quantity.trim().replace(',', '.'),
              })),
            }
          : {}),
      };
      return product
        ? api<ProductDto>(`catalog/products/${product.id}`, {
            method: 'PATCH',
            body: { ...body, version: product.version },
          })
        : api<ProductDto>('catalog/products', { method: 'POST', body: { ...body, kind } });
    },
    onSuccess: (saved) => {
      toast({
        title: t(product ? 'catalog.productSaved' : 'catalog.productCreated', { name: saved.name }),
      });
      void refreshCatalog(client);
      if (!product) router.push(productHref(saved.id));
      onClose();
    },
    onError: errors.fromApi,
  });
  return (
    <Dialog
      open
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title={product ? t('catalog.editProduct', { name: product.name }) : t('catalog.newProduct')}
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
        {product ? null : (
          <Field label={t('catalog.fields.kind')}>
            <Select value={kind} onChange={(e) => setKind(e.target.value as ProductKind)}>
              {(['product', 'service', 'bundle'] as const).map((k) => (
                <option key={k} value={k}>
                  {t(`catalog.kinds.${k}`)}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label={t('catalog.fields.code')} error={errors.errorOf('code')}>
          <Input value={code} maxLength={60} onChange={(e) => setCode(e.target.value)} />
        </Field>
        <Field label={t('catalog.fields.name')} required error={errors.errorOf('name')}>
          <Input value={name} maxLength={300} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('catalog.fields.nameEn')} error={errors.errorOf('nameI18n.en')}>
          <Input value={nameEn} maxLength={300} onChange={(e) => setNameEn(e.target.value)} />
        </Field>
        <Field label={t('catalog.fields.category')} error={errors.errorOf('categoryId')}>
          <CategorySelect
            value={categoryId}
            onChange={setCategoryId}
            emptyLabel={t('catalog.noCategory')}
          />
        </Field>
        <Field label={t('catalog.fields.unit')} error={errors.errorOf('unitId')}>
          <ListSelect list="unit" value={unitId} onChange={setUnitId} />
        </Field>
        <Field label={t('catalog.fields.recurrence')}>
          <Select
            value={recurrence}
            onChange={(e) => setRecurrence(e.target.value as ProductRecurrence)}
          >
            {RECURRENCES.map((r) => (
              <option key={r} value={r}>
                {t(`proposals.recurrence.${r}`)}
              </option>
            ))}
          </Select>
        </Field>
        {recurrence !== 'one_time' ? (
          <Field
            label={t('catalog.fields.defaultTermMonths')}
            error={errors.errorOf('defaultTermMonths')}
          >
            <Input
              type="number"
              min={1}
              max={600}
              value={term}
              onChange={(e) => setTerm(e.target.value)}
            />
          </Field>
        ) : null}
        <div className="sm:col-span-2">
          <RichTextEditor
            label={t('catalog.fields.description')}
            {...(description ? { initial: description } : {})}
            onChange={(doc, empty) => setDescription(empty ? null : doc)}
          />
        </div>
        {kind === 'bundle' ? (
          <div className="flex flex-col gap-3 sm:col-span-2">
            <Field
              label={t('catalog.fields.bundlePricing')}
              hint={t(`catalog.bundlePricingHint.${bundlePricing}`)}
            >
              <Select
                value={bundlePricing}
                onChange={(e) =>
                  setBundlePricing(e.target.value === 'fixed' ? 'fixed' : 'sum_of_items')
                }
              >
                <option value="sum_of_items">{t('catalog.bundlePricing.sum_of_items')}</option>
                <option value="fixed">{t('catalog.bundlePricing.fixed')}</option>
              </Select>
            </Field>
            <span className="text-sm font-medium">{t('catalog.components')}</span>
            {errors.errorOf('items') ? (
              <span className="text-danger text-sm">{errors.errorOf('items')}</span>
            ) : null}
            <ul className="flex flex-col gap-2">
              {items.map((item, i) => (
                <li key={item.productId} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate">{item.name}</span>
                  <Input
                    aria-label={t('proposals.line.quantity')}
                    inputMode="decimal"
                    className="w-24"
                    value={item.quantity}
                    onChange={(e) =>
                      setItems(
                        items.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)),
                      )
                    }
                  />
                  <IconButton
                    icon={Trash2}
                    label={t('catalog.removeComponent')}
                    onClick={() => setItems(items.filter((_, j) => j !== i))}
                  />
                </li>
              ))}
            </ul>
            <Combobox
              aria-label={t('catalog.addComponent')}
              placeholder={t('catalog.addComponent')}
              options={(candidates.data?.pages.flatMap((x) => x.items) ?? [])
                .filter((x) => x.id !== product?.id && !items.some((i) => i.productId === x.id))
                .map((x) => ({ value: x.id, label: x.name, ...(x.code ? { hint: x.code } : {}) }))}
              value={null}
              onSearch={setQ}
              loading={candidates.isFetching}
              onChange={(id) => {
                const found = candidates.data?.pages
                  .flatMap((x) => x.items)
                  .find((x) => x.id === id);
                if (found)
                  setItems([...items, { productId: found.id, name: found.name, quantity: '1' }]);
              }}
            />
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
