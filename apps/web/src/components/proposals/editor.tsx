'use client';

import type { ProposalDto, Quote, SaveProposal } from '@crm/contracts';
import { proposalTotals } from '@crm/shared/commerce';
import {
  Banner,
  Button,
  buttonClass,
  Combobox,
  Dialog,
  EmptyState,
  Field,
  IconButton,
  Input,
  Select,
  Skeleton,
  Textarea,
  toast,
} from '@crm/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Eye,
  FileText,
  Layers,
  Package,
  Plus,
  Save,
  SquarePen,
  Trash2,
} from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { CustomerSelect } from '@/components/customers/pickers';
import { LoadError } from '@/components/load-error';
import { usePriceLists, useProducts } from '@/lib/catalog';
import { api } from '@/lib/client-api';
import { knownNames } from '@/lib/customers';
import {
  proposalHref,
  refreshProposals,
  useProposal,
  useProposalTemplates,
  useTermsTemplates,
} from '@/lib/proposals';
import { useDebounced } from '@/lib/use-debounced';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import { ProposalStatusBadge, todayIso, VersionStatusBadge } from './bits';
import { DocumentPreview } from './content';

const EDITABLE = ['draft', 'changes_requested', 'approved'];

interface DraftDiscount {
  type: 'percent' | 'amount';
  value: string;
}
interface DraftLine {
  key: string;
  sectionKey: string | null;
  lineType: 'product' | 'bundle' | 'custom';
  productId: string | null;
  name: string;
  description: string;
  quantity: string;
  unitLabel: string;
  unitPrice: string;
  listUnitPrice: string | null;
  discount: DraftDiscount | null;
  discountRuleId: string | null;
  maxWithoutApprovalPct: string | null;
  /** Componentes del paquete, por unidad del paquete (sólo se muestran). */
  components: { name: string; quantity: string }[];
}
interface Draft {
  title: string;
  contactPersonId: string | null;
  priceListId: string | null;
  validUntil: string;
  templateId: string | null;
  locale: 'es' | 'en';
  intro: string;
  terms: string;
  notesToCustomer: string;
  globalDiscount: DraftDiscount | null;
  sections: { key: string; title: string }[];
  lines: DraftLine[];
}

let seq = 0;
const newKey = () => `new-${Date.now().toString(36)}-${(seq++).toString(36)}`;
const decimal = (v: string) => v.trim().replace(',', '.');

function draftOf(p: ProposalDto): Draft {
  const v = p.current;
  const lines = [...v.lines].sort((a, b) => a.sort - b.sort);
  return {
    title: p.title,
    contactPersonId: p.contactPerson?.id ?? null,
    priceListId: v.priceListId,
    validUntil: v.validUntil,
    templateId: v.templateId,
    locale: v.locale === 'en' ? 'en' : 'es',
    intro: v.intro ?? '',
    terms: v.terms ?? '',
    notesToCustomer: v.notesToCustomer ?? '',
    globalDiscount: v.globalDiscount,
    sections: [...v.sections]
      .sort((a, b) => a.sort - b.sort)
      .map((s) => ({ key: s.id, title: s.title })),
    lines: lines
      .filter((l) => l.parentLineId === null && l.lineType !== 'bundle_component')
      .map((l) => ({
        key: l.id,
        sectionKey: l.sectionId,
        lineType: l.lineType as DraftLine['lineType'],
        productId: l.productId,
        name: l.name,
        description: l.description ?? '',
        quantity: l.quantity,
        unitLabel: l.unitLabel ?? '',
        unitPrice: l.unitPrice,
        listUnitPrice: l.listUnitPrice,
        discount: l.discount,
        discountRuleId: l.discountRuleId,
        maxWithoutApprovalPct: l.maxWithoutApprovalPct,
        components: lines
          .filter((c) => c.parentLineId === l.id)
          .map((c) => ({
            name: c.name,
            quantity: String(Number(c.quantity) / (Number(l.quantity) || 1)),
          })),
      })),
  };
}

function bodyOf(d: Draft, version: number): SaveProposal {
  const discount = (x: DraftDiscount | null) =>
    x && decimal(x.value) !== '' && Number(decimal(x.value)) !== 0
      ? { type: x.type, value: decimal(x.value) }
      : null;
  return {
    title: d.title.trim(),
    contactPersonId: d.contactPersonId,
    priceListId: d.priceListId,
    validUntil: d.validUntil,
    templateId: d.templateId,
    locale: d.locale,
    intro: d.intro.trim() || null,
    terms: d.terms.trim() || null,
    notesToCustomer: d.notesToCustomer.trim() || null,
    globalDiscount: discount(d.globalDiscount),
    sections: d.sections.map((s) => ({ key: s.key, title: s.title.trim() })),
    lines: d.lines.map((l) => ({
      key: l.key,
      sectionKey: l.sectionKey,
      lineType: l.lineType,
      productId: l.productId,
      name: l.name.trim(),
      description: l.description.trim() || null,
      quantity: decimal(l.quantity),
      unitLabel: l.unitLabel.trim() || null,
      unitPrice: decimal(l.unitPrice) || '0',
      discount: discount(l.discount),
      discountRuleId: l.discountRuleId,
    })),
    version,
  };
}

export function ProposalEditor({ id }: { id: string }) {
  const t = useTranslations('proposals');
  const proposal = useProposal(id);
  if (proposal.error && !proposal.data)
    return <LoadError error={proposal.error} retry={proposal.refetch} />;
  if (!proposal.data)
    return (
      <div aria-busy className="flex flex-col gap-4">
        <Skeleton className="h-7 w-1/3" />
        <Skeleton className="h-96" />
      </div>
    );
  const p = proposal.data;
  if (!p.can.edit || !EDITABLE.includes(p.current.status))
    return (
      <EmptyState
        icon={FileText}
        title={t('notEditable')}
        description={t('notEditableBody')}
        actions={
          <Link href={proposalHref(p.id)} className={buttonClass()}>
            {t('backToProposal')}
          </Link>
        }
      />
    );
  // La clave reinicia el editor cuando cambia la versión guardada (otra pestaña, aprobación).
  return <Editor key={`${p.current.id}:${p.version}`} proposal={p} />;
}

function Editor({ proposal: p }: { proposal: ProposalDto }) {
  const t = useTranslations();
  const vt = useTranslations('proposals');
  const client = useQueryClient();
  const format = useFormat();
  const errors = useFormErrors();
  const [initial] = useState(() => draftOf(p));
  const [draft, setDraft] = useState<Draft>(initial);
  const [preview, setPreview] = useState(false);
  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(initial), [draft, initial]);
  const currency = p.currency;
  const canEditPrices = p.can.editPrices;
  const priceLists = (usePriceLists().data ?? []).filter(
    (l) => l.currency === currency && (l.isActive || l.id === draft.priceListId),
  );
  const templates = (useProposalTemplates().data ?? []).filter(
    (x) => !x.archived || x.id === draft.templateId,
  );
  const termsTemplates = (useTermsTemplates().data ?? []).filter((x) => !x.archived);
  if (p.contactPerson) knownNames.set(p.contactPerson.id, p.contactPerson.name);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const totals = useMemo(() => {
    try {
      return proposalTotals(
        draft.lines.map((l) => ({
          lineType: l.lineType,
          quantity: decimal(l.quantity) || '0',
          unitPrice: decimal(l.unitPrice) || '0',
          discount:
            l.discount && decimal(l.discount.value)
              ? { type: l.discount.type, value: decimal(l.discount.value) }
              : null,
        })),
        draft.globalDiscount && decimal(draft.globalDiscount.value)
          ? { type: draft.globalDiscount.type, value: decimal(draft.globalDiscount.value) }
          : null,
        currency,
      );
    } catch {
      return null;
    }
  }, [draft.lines, draft.globalDiscount, currency]);

  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const setLine = (key: string, patch: Partial<DraftLine>) =>
    setDraft((d) => ({
      ...d,
      lines: d.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)),
    }));
  const move = <T,>(items: T[], index: number, delta: number): T[] => {
    const next = [...items];
    const target = index + delta;
    if (target < 0 || target >= next.length) return items;
    [next[index], next[target]] = [next[target] as T, next[index] as T];
    return next;
  };

  const quote = async (productId: string, priceListId: string | null, quantity = '1') =>
    api<Quote>(`proposals/${p.id}/quote`, {
      method: 'POST',
      body: { productId, quantity, priceListId },
    });
  const addProduct = useMutation({
    mutationFn: async ({
      productId,
      sectionKey,
    }: {
      productId: string;
      sectionKey: string | null;
    }) => ({ q: await quote(productId, draft.priceListId), sectionKey }),
    onSuccess: ({ q, sectionKey }) => {
      if (q.listUnitPrice === null)
        toast({ title: t('proposals.editor.noListPrice', { name: q.name }), tone: 'error' });
      setDraft((d) => ({
        ...d,
        lines: [
          ...d.lines,
          {
            key: newKey(),
            sectionKey,
            lineType: q.kind === 'bundle' ? 'bundle' : 'product',
            productId: q.productId,
            name: q.name,
            description: q.description ?? '',
            quantity: '1',
            unitLabel: q.unitLabel ?? '',
            unitPrice: q.listUnitPrice ?? '0',
            listUnitPrice: q.listUnitPrice,
            discount: q.discount,
            discountRuleId: q.discountRuleId,
            maxWithoutApprovalPct: q.maxWithoutApprovalPct,
            components: q.components.map((c) => ({ name: c.name, quantity: c.quantity })),
          },
        ],
      }));
    },
    onError: errors.fromApi,
  });

  /** Otra lista de precios: los precios de catálogo se vuelven a pedir. */
  const changePriceList = useMutation({
    mutationFn: async (priceListId: string | null) => {
      const quotes = await Promise.all(
        draft.lines.map((l) => (l.productId ? quote(l.productId, priceListId) : null)),
      );
      return { priceListId, quotes };
    },
    onSuccess: ({ priceListId, quotes }) =>
      setDraft((d) => ({
        ...d,
        priceListId,
        lines: d.lines.map((l, i) => {
          const q = quotes[i];
          if (!q) return l;
          const followsList = l.listUnitPrice === null || l.unitPrice === l.listUnitPrice;
          return {
            ...l,
            listUnitPrice: q.listUnitPrice,
            unitPrice: followsList || !canEditPrices ? (q.listUnitPrice ?? '0') : l.unitPrice,
            maxWithoutApprovalPct: q.maxWithoutApprovalPct,
          };
        }),
      })),
    onError: errors.fromApi,
  });

  const save = useMutation({
    mutationFn: () =>
      api<ProposalDto>(`proposals/${p.id}`, { method: 'PUT', body: bodyOf(draft, p.version) }),
    onSuccess: (saved) => {
      toast({ title: t('proposals.editor.saved') });
      client.setQueryData(['proposal', saved.id], saved);
      void refreshProposals(client, saved.id);
    },
    onError: errors.fromApi,
  });

  const groups = [
    { key: null as string | null, title: null as string | null },
    ...draft.sections.map((s) => ({ key: s.key as string | null, title: s.title })),
  ];
  const lineError = (index: number, field: string) => errors.errorOf(`lines.${index}.${field}`);

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link
            href={proposalHref(p.id)}
            className="text-ink-2 hover:text-ink mb-2 inline-flex items-center gap-1 text-sm"
          >
            <ArrowLeft size={14} aria-hidden />
            {t('proposals.backToProposal')}
          </Link>
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold">
            <span className="tabular-nums">{p.number}</span>
            <span className="text-ink-2 text-sm font-normal">
              {vt('versionShort', { version: p.versionNumber })}
            </span>
            <ProposalStatusBadge status={p.status} />
            {dirty ? (
              <span className="text-warn text-sm font-normal">{t('proposals.editor.unsaved')}</span>
            ) : null}
          </h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button icon={Eye} onClick={() => setPreview(true)}>
            {t('proposals.previewView')}
          </Button>
          <Button
            variant="primary"
            icon={Save}
            loading={save.isPending}
            disabled={!dirty}
            onClick={() => save.mutate()}
          >
            {t('ui.save')}
          </Button>
        </div>
      </header>

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex min-w-0 flex-col gap-6">
          <section className="grid gap-4 sm:grid-cols-2" aria-label={t('proposals.editor.header')}>
            <Field label={t('proposals.fields.title')} required error={errors.errorOf('title')}>
              <Input
                value={draft.title}
                maxLength={300}
                onChange={(e) => set({ title: e.target.value })}
              />
            </Field>
            <Field label={t('proposals.fields.customer')}>
              <Input value={p.party.name} disabled />
            </Field>
            <Field label={t('proposals.fields.contact')} error={errors.errorOf('contactPersonId')}>
              <CustomerSelect
                kind="person"
                value={draft.contactPersonId}
                onChange={(v) => set({ contactPersonId: v })}
                clearable
              />
            </Field>
            <Field label={t('proposals.fields.currency')}>
              <Input value={currency} disabled />
            </Field>
            <Field label={t('proposals.fields.priceList')} error={errors.errorOf('priceListId')}>
              <Select
                value={draft.priceListId ?? ''}
                disabled={changePriceList.isPending}
                onChange={(e) => changePriceList.mutate(e.target.value || null)}
              >
                <option value="">{t('proposals.editor.automaticList')}</option>
                {priceLists.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('proposals.fields.validUntil')} error={errors.errorOf('validUntil')}>
              <Input
                type="date"
                min={todayIso()}
                value={draft.validUntil}
                onChange={(e) => set({ validUntil: e.target.value })}
              />
            </Field>
            <Field label={t('proposals.fields.template')} error={errors.errorOf('templateId')}>
              <Select
                value={draft.templateId ?? ''}
                onChange={(e) => set({ templateId: e.target.value || null })}
              >
                <option value="">{t('proposals.defaultTemplate')}</option>
                {templates.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('proposals.fields.locale')}>
              <Select
                value={draft.locale}
                onChange={(e) => set({ locale: e.target.value === 'en' ? 'en' : 'es' })}
              >
                <option value="es">{t('proposals.locales.es')}</option>
                <option value="en">{t('proposals.locales.en')}</option>
              </Select>
            </Field>
            <Field label={t('proposals.fields.intro')} className="sm:col-span-2">
              <Textarea
                rows={3}
                value={draft.intro}
                maxLength={10000}
                onChange={(e) => set({ intro: e.target.value })}
              />
            </Field>
          </section>

          <section className="flex flex-col gap-3" aria-label={t('proposals.lines')}>
            <h2 className="font-semibold">{t('proposals.lines')}</h2>
            {errors.errorOf('lines') ? (
              <Banner tone="danger">{errors.errorOf('lines')}</Banner>
            ) : null}
            {groups.map((g, gi) => {
              const lines = draft.lines
                .map((l, index) => ({ l, index }))
                .filter(({ l }) => l.sectionKey === g.key);
              if (g.key === null && lines.length === 0 && draft.sections.length > 0) return null;
              const sectionIndex = gi - 1;
              return (
                <div key={g.key ?? 'none'} className="flex flex-col gap-2">
                  {g.key !== null ? (
                    <div className="flex items-center gap-2">
                      <Input
                        aria-label={t('proposals.editor.sectionTitle')}
                        className="font-semibold"
                        value={g.title ?? ''}
                        maxLength={300}
                        onChange={(e) =>
                          set({
                            sections: draft.sections.map((s) =>
                              s.key === g.key ? { ...s, title: e.target.value } : s,
                            ),
                          })
                        }
                      />
                      <IconButton
                        icon={ArrowUp}
                        label={t('proposals.editor.moveUp')}
                        disabled={sectionIndex === 0}
                        onClick={() => set({ sections: move(draft.sections, sectionIndex, -1) })}
                      />
                      <IconButton
                        icon={ArrowDown}
                        label={t('proposals.editor.moveDown')}
                        disabled={sectionIndex === draft.sections.length - 1}
                        onClick={() => set({ sections: move(draft.sections, sectionIndex, 1) })}
                      />
                      <IconButton
                        icon={Trash2}
                        label={t('proposals.editor.removeSection')}
                        onClick={() =>
                          set({
                            sections: draft.sections.filter((s) => s.key !== g.key),
                            lines: draft.lines.map((l) =>
                              l.sectionKey === g.key ? { ...l, sectionKey: null } : l,
                            ),
                          })
                        }
                      />
                    </div>
                  ) : null}
                  {lines.length === 0 ? (
                    <p className="text-ink-2 text-sm">{t('proposals.editor.noLines')}</p>
                  ) : null}
                  {lines.map(({ l, index }) => (
                    <LineEditor
                      key={l.key}
                      line={l}
                      currency={currency}
                      total={totals?.lines[index]?.total ?? null}
                      discountPct={totals?.lines[index]?.discountPct ?? null}
                      canEditPrice={canEditPrices || l.lineType === 'custom'}
                      sections={draft.sections}
                      error={(field) => lineError(index, field)}
                      onChange={(patch) => setLine(l.key, patch)}
                      onRemove={() => set({ lines: draft.lines.filter((x) => x.key !== l.key) })}
                      onMove={(delta) => {
                        const same = draft.lines
                          .map((x, i) => ({ x, i }))
                          .filter(({ x }) => x.sectionKey === l.sectionKey);
                        const pos = same.findIndex(({ x }) => x.key === l.key);
                        const other = same[pos + delta];
                        if (!other) return;
                        const next = [...draft.lines];
                        next[index] = other.x;
                        next[other.i] = l;
                        set({ lines: next });
                      }}
                    />
                  ))}
                  <AddButtons
                    busy={addProduct.isPending}
                    onProduct={(productId) => addProduct.mutate({ productId, sectionKey: g.key })}
                    onCustom={() =>
                      set({
                        lines: [
                          ...draft.lines,
                          {
                            key: newKey(),
                            sectionKey: g.key,
                            lineType: 'custom',
                            productId: null,
                            name: '',
                            description: '',
                            quantity: '1',
                            unitLabel: '',
                            unitPrice: '',
                            listUnitPrice: null,
                            discount: null,
                            discountRuleId: null,
                            maxWithoutApprovalPct: null,
                            components: [],
                          },
                        ],
                      })
                    }
                  />
                </div>
              );
            })}
            <div>
              <Button
                icon={Layers}
                onClick={() =>
                  set({
                    sections: [
                      ...draft.sections,
                      { key: newKey(), title: t('proposals.editor.newSection') },
                    ],
                  })
                }
              >
                {t('proposals.editor.addSection')}
              </Button>
            </div>
          </section>

          <section className="grid gap-4" aria-label={t('proposals.fields.terms')}>
            <Field
              label={t('proposals.fields.globalDiscount')}
              error={errors.errorOf('globalDiscount.value')}
            >
              <DiscountInput
                value={draft.globalDiscount}
                currency={currency}
                onChange={(v) => set({ globalDiscount: v })}
              />
            </Field>
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <span className="text-sm font-medium">{t('proposals.fields.terms')}</span>
                {termsTemplates.length > 0 ? (
                  <Select
                    aria-label={t('proposals.editor.insertTerms')}
                    className="w-auto"
                    value=""
                    onChange={(e) => {
                      const found = termsTemplates.find((x) => x.id === e.target.value);
                      if (found)
                        set({
                          terms:
                            (draft.locale === 'en' ? found.body.en : undefined) ?? found.body.es,
                        });
                    }}
                  >
                    <option value="">{t('proposals.editor.insertTerms')}</option>
                    {termsTemplates.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                  </Select>
                ) : null}
              </div>
              <Textarea
                aria-label={t('proposals.fields.terms')}
                rows={6}
                value={draft.terms}
                maxLength={20000}
                onChange={(e) => set({ terms: e.target.value })}
              />
            </div>
            <Field label={t('proposals.fields.notesToCustomer')}>
              <Textarea
                rows={3}
                value={draft.notesToCustomer}
                maxLength={10000}
                onChange={(e) => set({ notesToCustomer: e.target.value })}
              />
            </Field>
          </section>
        </div>

        <aside
          aria-label={t('proposals.editor.summary')}
          className="border-line-strong flex flex-col gap-4 rounded-md border p-4 lg:sticky lg:top-4"
        >
          <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-sm">
            <dt className="text-ink-2">{t('proposals.totals.subtotal')}</dt>
            <dd className="text-right tabular-nums">
              {totals ? format.money(totals.subtotal, currency) : '—'}
            </dd>
            <dt className="text-ink-2">{t('proposals.totals.lineDiscounts')}</dt>
            <dd className="text-right tabular-nums">
              {totals ? `−${format.money(totals.lineDiscounts, currency)}` : '—'}
            </dd>
            <dt className="text-ink-2">{t('proposals.totals.globalDiscount')}</dt>
            <dd className="text-right tabular-nums">
              {totals ? `−${format.money(totals.globalDiscount, currency)}` : '—'}
            </dd>
            <dt className="border-line border-t pt-1 font-semibold">
              {t('proposals.totals.total', { currency })}
            </dt>
            <dd className="border-line border-t pt-1 text-right font-semibold tabular-nums">
              {totals ? format.money(totals.total, currency) : '—'}
            </dd>
            <dd className="text-ink-2 col-span-2 text-right text-xs">
              {t('proposals.totals.noTaxes')}
            </dd>
          </dl>
          <div className="flex flex-col gap-2 text-sm">
            <h2 className="font-semibold">{t('proposals.editor.approval')}</h2>
            <VersionStatusBadge status={p.current.status} />
            {p.current.approvalRequired.length > 0 ? (
              <Banner tone="warn">
                {t('proposals.approvalRequired', {
                  rules: p.current.approvalRequired.map((r) => r.name).join(', '),
                })}
              </Banner>
            ) : (
              <p className="text-ink-2">{t('proposals.editor.noApprovalNeeded')}</p>
            )}
            {dirty ? (
              <p className="text-ink-2 text-xs">{t('proposals.editor.approvalAfterSave')}</p>
            ) : null}
          </div>
          <div className="flex flex-col gap-1 text-sm">
            <h2 className="font-semibold">{t('proposals.tabs.versions')}</h2>
            <ul className="flex flex-col gap-1">
              {p.versions.map((v) => (
                <li key={v.id} className="flex items-center justify-between gap-2">
                  <span>{vt('versionShort', { version: v.versionNumber })}</span>
                  <VersionStatusBadge status={v.status} />
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </div>

      {preview ? (
        <Dialog
          open
          size="wizard"
          onOpenChange={(o) => !o && setPreview(false)}
          title={t('proposals.previewView')}
          description={dirty ? t('proposals.editor.previewSaved') : undefined}
        >
          <DocumentPreview
            path={`proposals/${p.id}/versions/${p.current.id}/preview`}
            queryKey={[p.id, p.current.id, p.current.updatedAt]}
            title={t('proposals.previewView')}
          />
        </Dialog>
      ) : null}
    </div>
  );
}

function DiscountInput({
  value,
  currency,
  onChange,
}: {
  value: DraftDiscount | null;
  currency: string;
  onChange: (v: DraftDiscount | null) => void;
}) {
  const t = useTranslations('proposals.editor');
  return (
    <span className="flex gap-1">
      <Input
        inputMode="decimal"
        aria-label={t('discountValue')}
        className="min-w-0"
        value={value?.value ?? ''}
        onChange={(e) =>
          onChange(
            e.target.value ? { type: value?.type ?? 'percent', value: e.target.value } : null,
          )
        }
      />
      <Select
        aria-label={t('discountType')}
        className="w-20 shrink-0"
        value={value?.type ?? 'percent'}
        onChange={(e) =>
          onChange({
            type: e.target.value === 'amount' ? 'amount' : 'percent',
            value: value?.value ?? '',
          })
        }
      >
        <option value="percent">%</option>
        <option value="amount">{currency}</option>
      </Select>
    </span>
  );
}

function LineEditor({
  line: l,
  currency,
  total,
  discountPct,
  canEditPrice,
  sections,
  error,
  onChange,
  onRemove,
  onMove,
}: {
  line: DraftLine;
  currency: string;
  total: string | null;
  discountPct: string | null;
  canEditPrice: boolean;
  sections: { key: string; title: string }[];
  error: (field: string) => string | undefined;
  onChange: (patch: Partial<DraftLine>) => void;
  onRemove: () => void;
  onMove: (delta: number) => void;
}) {
  const t = useTranslations('proposals');
  const format = useFormat();
  const [details, setDetails] = useState(l.description !== '');
  const overRule =
    l.maxWithoutApprovalPct !== null &&
    discountPct !== null &&
    Number(discountPct) > Number(l.maxWithoutApprovalPct);
  const Icon = l.lineType === 'bundle' ? Package : l.lineType === 'custom' ? SquarePen : FileText;
  return (
    <div className="border-line flex flex-col gap-2 rounded-md border p-3">
      <div className="grid grid-cols-1 items-start gap-2 md:grid-cols-[minmax(0,1fr)_90px_130px_150px_120px_auto]">
        <Field
          label={
            <span className="inline-flex items-center gap-1">
              <Icon size={14} aria-hidden />
              {t(`lineTypes.${l.lineType}`)}
            </span>
          }
          error={error('name')}
        >
          <Input
            value={l.name}
            maxLength={300}
            onChange={(e) => onChange({ name: e.target.value })}
          />
        </Field>
        <Field label={t('line.quantity')} error={error('quantity')}>
          <Input
            inputMode="decimal"
            value={l.quantity}
            onChange={(e) => onChange({ quantity: e.target.value })}
          />
        </Field>
        <Field
          label={t('line.unitPrice')}
          hint={
            l.listUnitPrice !== null && l.unitPrice !== l.listUnitPrice
              ? t('editor.listPrice', { price: format.money(l.listUnitPrice, currency) })
              : undefined
          }
          error={error('unitPrice')}
        >
          <Input
            inputMode="decimal"
            value={l.unitPrice}
            disabled={!canEditPrice}
            onChange={(e) => onChange({ unitPrice: e.target.value })}
          />
        </Field>
        <Field
          label={t('line.discount')}
          hint={overRule ? t('editor.overRule', { max: l.maxWithoutApprovalPct ?? '' }) : undefined}
          error={error('discount.value')}
        >
          <DiscountInput
            value={l.discount}
            currency={currency}
            onChange={(v) => onChange({ discount: v, discountRuleId: null })}
          />
        </Field>
        <div className="flex flex-col gap-1">
          <span className="text-sm font-medium">{t('line.total')}</span>
          <span className="py-2 text-right font-medium tabular-nums">
            {total ? format.money(total, currency) : '—'}
          </span>
        </div>
        <div className="flex items-center gap-1 md:pt-6">
          <IconButton icon={ArrowUp} label={t('editor.moveUp')} onClick={() => onMove(-1)} />
          <IconButton icon={ArrowDown} label={t('editor.moveDown')} onClick={() => onMove(1)} />
          <IconButton icon={Trash2} label={t('editor.removeLine')} onClick={onRemove} />
        </div>
      </div>
      {l.components.length > 0 ? (
        <ul className="text-ink-2 pl-4 text-sm">
          {l.components.map((c, i) => (
            <li key={i}>
              {t('editor.componentLine', {
                name: c.name,
                quantity: format.number(Number(c.quantity) * (Number(decimal(l.quantity)) || 0)),
              })}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <button
          type="button"
          className="text-accent-ink hover:underline"
          onClick={() => setDetails((v) => !v)}
        >
          {details ? t('editor.hideDetails') : t('editor.showDetails')}
        </button>
        {sections.length > 0 ? (
          <Select
            aria-label={t('editor.section')}
            className="w-auto"
            value={l.sectionKey ?? ''}
            onChange={(e) => onChange({ sectionKey: e.target.value || null })}
          >
            <option value="">{t('editor.noSection')}</option>
            {sections.map((s) => (
              <option key={s.key} value={s.key}>
                {s.title}
              </option>
            ))}
          </Select>
        ) : null}
      </div>
      {details ? (
        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_160px]">
          <Field label={t('line.description')}>
            <Textarea
              rows={2}
              value={l.description}
              maxLength={10000}
              onChange={(e) => onChange({ description: e.target.value })}
            />
          </Field>
          <Field label={t('line.unit')}>
            <Input
              value={l.unitLabel}
              maxLength={60}
              onChange={(e) => onChange({ unitLabel: e.target.value })}
            />
          </Field>
        </div>
      ) : null}
    </div>
  );
}

/** +Producto, +Paquete y +Concepto libre, al final de cada sección. */
function AddButtons({
  busy,
  onProduct,
  onCustom,
}: {
  busy: boolean;
  onProduct: (productId: string) => void;
  onCustom: () => void;
}) {
  const t = useTranslations('proposals.editor');
  const [picking, setPicking] = useState<'items' | 'bundles' | null>(null);
  const [q, setQ] = useState('');
  const search = useDebounced(q.trim());
  const products = useProducts(
    { tab: picking ?? 'items', status: 'active', ...(search ? { q: search } : {}) },
    20,
    picking !== null,
  );
  const options = (products.data?.pages.flatMap((x) => x.items) ?? []).map((x) => ({
    value: x.id,
    label: x.name,
    ...(x.code ? { hint: x.code } : {}),
  }));
  return (
    <div className="flex flex-wrap items-center gap-2">
      {picking ? (
        <span className="w-full max-w-100">
          <Combobox
            aria-label={t(picking === 'bundles' ? 'pickBundle' : 'pickProduct')}
            placeholder={t(picking === 'bundles' ? 'pickBundle' : 'pickProduct')}
            options={options}
            value={null}
            onSearch={setQ}
            loading={products.isFetching}
            disabled={busy}
            onChange={(id) => {
              if (id) onProduct(id);
              setPicking(null);
              setQ('');
            }}
          />
        </span>
      ) : null}
      <Button size="sm" variant="tertiary" icon={Plus} onClick={() => setPicking('items')}>
        {t('addProduct')}
      </Button>
      <Button size="sm" variant="tertiary" icon={Package} onClick={() => setPicking('bundles')}>
        {t('addBundle')}
      </Button>
      <Button size="sm" variant="tertiary" icon={SquarePen} onClick={onCustom}>
        {t('addCustom')}
      </Button>
    </div>
  );
}
