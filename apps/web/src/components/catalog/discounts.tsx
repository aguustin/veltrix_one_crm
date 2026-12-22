'use client';

import type { DiscountRuleDto, DiscountScope, ProductRow } from '@crm/contracts';
import {
  Badge,
  Button,
  Checkbox,
  Combobox,
  Dialog,
  EmptyState,
  Field,
  IconButton,
  Input,
  Select,
  Skeleton,
  Switch,
} from '@crm/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { BadgePercent, Pencil, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { CustomerSelect, ListSelect } from '@/components/customers/pickers';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { refreshCatalog, useDiscountRules, usePriceLists, useProducts } from '@/lib/catalog';
import { api } from '@/lib/client-api';
import { knownNames } from '@/lib/customers';
import { useDebounced } from '@/lib/use-debounced';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import { CategorySelect } from './product-dialog';

const SCOPES: DiscountScope[] = ['all', 'product', 'category', 'price_list', 'segment', 'party'];

/**
 * Reglas de descuento sugerido. Se aplica la de mayor prioridad; las acumulables se suman a las
 * siguientes acumulables. "Máximo sin aprobación" alimenta las reglas de aprobación.
 */
export function DiscountRules() {
  const t = useTranslations('catalog');
  const format = useFormat();
  const client = useQueryClient();
  const { showError } = useErrors();
  const { can } = useSession();
  const rules = useDiscountRules();
  const [editing, setEditing] = useState<DiscountRuleDto | 'new' | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => api(`catalog/discount-rules/${id}`, { method: 'DELETE' }),
    onSettled: () => refreshCatalog(client),
    onError: showError,
  });
  if (rules.error && !rules.data) return <LoadError error={rules.error} retry={rules.refetch} />;
  if (!rules.data) return <Skeleton className="h-32" />;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-ink-2 max-w-180 text-sm">{t('discounts.hint')}</p>
      {can('catalog.create') ? (
        <div>
          <Button icon={Plus} onClick={() => setEditing('new')}>
            {t('discounts.new')}
          </Button>
        </div>
      ) : null}
      {rules.data.length === 0 ? (
        <EmptyState icon={BadgePercent} title={t('empty.discounts')} />
      ) : (
        <ul className="divide-line flex flex-col divide-y">
          {[...rules.data]
            .sort((a, b) => b.priority - a.priority)
            .map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{r.name}</span>
                    {r.isActive ? null : <Badge>{t('inactive')}</Badge>}
                    {r.isStackable ? <Badge tone="accent">{t('discounts.stackable')}</Badge> : null}
                  </span>
                  <span className="text-ink-2 text-sm">
                    {t(`discounts.scopes.${r.scopeType}`)}
                    {r.scopeLabel ? `: ${r.scopeLabel}` : ''} ·{' '}
                    {r.discountType === 'percent'
                      ? format.percent(Number(r.value))
                      : format.number(Number(r.value))}
                    {r.maxWithoutApprovalPct
                      ? ` · ${t('discounts.maxShort', { max: format.percent(Number(r.maxWithoutApprovalPct)) })}`
                      : ''}
                    {' · '}
                    {t('discounts.priorityShort', { priority: r.priority })}
                    {r.validFrom || r.validTo
                      ? ` · ${r.validFrom ? format.day(r.validFrom) : '…'} – ${r.validTo ? format.day(r.validTo) : '…'}`
                      : ''}
                  </span>
                </span>
                {can('catalog.edit') ? (
                  <span className="flex gap-1">
                    <IconButton
                      icon={Pencil}
                      label={t('discounts.edit')}
                      onClick={() => setEditing(r)}
                    />
                    {can('catalog.delete') ? (
                      <IconButton
                        icon={Trash2}
                        label={t('discounts.delete')}
                        onClick={() => remove.mutate(r.id)}
                      />
                    ) : null}
                  </span>
                ) : null}
              </li>
            ))}
        </ul>
      )}
      {editing ? (
        <RuleDialog
          rule={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}

/** Producto o paquete del catálogo, con búsqueda. */
export function ProductPicker({
  value,
  onChange,
  onPick,
}: {
  value: string | null;
  onChange: (v: string | null) => void;
  onPick?: (product: ProductRow) => void;
}) {
  const [q, setQ] = useState('');
  const search = useDebounced(q.trim());
  const items = useProducts({ tab: 'items', status: 'all', ...(search ? { q: search } : {}) }, 20);
  const bundles = useProducts(
    { tab: 'bundles', status: 'all', ...(search ? { q: search } : {}) },
    20,
  );
  const rows = [
    ...(items.data?.pages.flatMap((x) => x.items) ?? []),
    ...(bundles.data?.pages.flatMap((x) => x.items) ?? []),
  ];
  const options = rows.map((x) => ({
    value: x.id,
    label: x.name,
    ...(x.code ? { hint: x.code } : {}),
  }));
  return (
    <Combobox
      options={options}
      value={value}
      onChange={(id) => {
        onChange(id);
        const row = rows.find((x) => x.id === id);
        if (row) {
          knownNames.set(row.id, row.name);
          onPick?.(row);
        }
      }}
      onSearch={setQ}
      loading={items.isFetching}
      {...(value
        ? { selectedLabel: knownNames.get(value) ?? options.find((o) => o.value === value)?.label }
        : {})}
    />
  );
}

function RuleDialog({ rule, onClose }: { rule?: DiscountRuleDto; onClose: () => void }) {
  const t = useTranslations();
  const client = useQueryClient();
  const errors = useFormErrors();
  const lists = usePriceLists().data ?? [];
  const [name, setName] = useState(rule?.name ?? '');
  const [scopeType, setScopeType] = useState<DiscountScope>(rule?.scopeType ?? 'all');
  const [scopeId, setScopeId] = useState<string | null>(rule?.scopeId ?? null);
  const [discountType, setDiscountType] = useState(rule?.discountType ?? 'percent');
  const [value, setValue] = useState(rule ? Number(rule.value).toString() : '');
  const [max, setMax] = useState(
    rule?.maxWithoutApprovalPct ? Number(rule.maxWithoutApprovalPct).toString() : '',
  );
  const [validFrom, setValidFrom] = useState(rule?.validFrom ?? '');
  const [validTo, setValidTo] = useState(rule?.validTo ?? '');
  const [priority, setPriority] = useState(String(rule?.priority ?? 0));
  const [isStackable, setStackable] = useState(rule?.isStackable ?? false);
  const [isActive, setActive] = useState(rule?.isActive ?? true);
  if (rule?.scopeId && rule.scopeLabel) knownNames.set(rule.scopeId, rule.scopeLabel);
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: name.trim(),
        scopeType,
        scopeId: scopeType === 'all' ? null : scopeId,
        discountType,
        value: value.trim().replace(',', '.'),
        maxWithoutApprovalPct: max.trim() ? max.trim().replace(',', '.') : null,
        validFrom: validFrom || null,
        validTo: validTo || null,
        priority: Number(priority) || 0,
        isStackable,
        isActive,
      };
      return rule
        ? api(`catalog/discount-rules/${rule.id}`, {
            method: 'PATCH',
            body: { ...body, version: rule.version },
          })
        : api('catalog/discount-rules', { method: 'POST', body });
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
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title={rule ? t('catalog.discounts.edit') : t('catalog.discounts.new')}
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
        <Field
          label={t('catalog.fields.name')}
          required
          error={errors.errorOf('name')}
          className="sm:col-span-2"
        >
          <Input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('catalog.discounts.scope')}>
          <Select
            value={scopeType}
            onChange={(e) => {
              setScopeType(e.target.value as DiscountScope);
              setScopeId(null);
            }}
          >
            {SCOPES.map((s) => (
              <option key={s} value={s}>
                {t(`catalog.discounts.scopes.${s}`)}
              </option>
            ))}
          </Select>
        </Field>
        {scopeType !== 'all' ? (
          <Field
            label={t(`catalog.discounts.scopes.${scopeType}`)}
            required
            error={errors.errorOf('scopeId')}
          >
            {scopeType === 'product' ? (
              <ProductPicker value={scopeId} onChange={setScopeId} />
            ) : scopeType === 'category' ? (
              <CategorySelect value={scopeId} onChange={setScopeId} emptyLabel={t('common.none')} />
            ) : scopeType === 'price_list' ? (
              <Select value={scopeId ?? ''} onChange={(e) => setScopeId(e.target.value || null)}>
                <option value="">{t('common.none')}</option>
                {lists.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} · {l.currency}
                  </option>
                ))}
              </Select>
            ) : scopeType === 'segment' ? (
              <ListSelect list="segment" value={scopeId} onChange={setScopeId} />
            ) : (
              <CustomerSelect value={scopeId} onChange={setScopeId} />
            )}
          </Field>
        ) : (
          <span />
        )}
        <Field label={t('catalog.discounts.value')} required error={errors.errorOf('value')}>
          <span className="flex gap-1">
            <Input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
            <Select
              aria-label={t('proposals.editor.discountType')}
              className="w-28 shrink-0"
              value={discountType}
              onChange={(e) => setDiscountType(e.target.value === 'amount' ? 'amount' : 'percent')}
            >
              <option value="percent">%</option>
              <option value="amount">{t('catalog.discounts.amount')}</option>
            </Select>
          </span>
        </Field>
        <Field
          label={t('catalog.discounts.max')}
          hint={t('catalog.discounts.maxHint')}
          error={errors.errorOf('maxWithoutApprovalPct')}
        >
          <Input inputMode="decimal" value={max} onChange={(e) => setMax(e.target.value)} />
        </Field>
        <Field label={t('catalog.fields.validFrom')} error={errors.errorOf('validFrom')}>
          <Input type="date" value={validFrom} onChange={(e) => setValidFrom(e.target.value)} />
        </Field>
        <Field label={t('catalog.fields.validTo')} error={errors.errorOf('validTo')}>
          <Input type="date" value={validTo} onChange={(e) => setValidTo(e.target.value)} />
        </Field>
        <Field
          label={t('catalog.discounts.priority')}
          hint={t('catalog.discounts.priorityHint')}
          error={errors.errorOf('priority')}
        >
          <Input
            type="number"
            min={-1000}
            max={1000}
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
          />
        </Field>
        <div className="flex flex-col justify-end gap-2">
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={isStackable} onCheckedChange={(v) => setStackable(v === true)} />
            {t('catalog.discounts.stackable')}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={isActive} onCheckedChange={setActive} />
            {t('catalog.active')}
          </label>
        </div>
      </div>
    </Dialog>
  );
}
