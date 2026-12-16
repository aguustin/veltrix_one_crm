'use client';

import { MERGE_FIELDS, type CustomerDto, type ListKey } from '@crm/contracts';
import {
  Banner,
  Button,
  buttonClass,
  Card,
  cn,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Field,
  PageHeader,
  Skeleton,
  toast,
} from '@crm/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Merge } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { LoadError } from '@/components/load-error';
import { api } from '@/lib/client-api';
import { refreshCustomers, useCustomer, useLookups } from '@/lib/customers';
import { currencyName } from '@/lib/intl';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';
import { useLabel } from '@/lib/use-label';
import { customerHref, CustomerLink, Member, When } from './bits';
import { useCustomFields, useCustomFieldValue } from './custom-fields';
import { CustomerSelect } from './pickers';

const mergeHref = (a: string, b: string) => `/customers/merge?a=${a}&b=${b}`;

/** Desde una ficha: con qué otro registro se compara. */
export function MergePicker({ customer, onClose }: { customer: CustomerDto; onClose: () => void }) {
  const t = useTranslations();
  const router = useRouter();
  const [other, setOther] = useState<string | null>(null);
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('merge.action')}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!other}
            onClick={() => other && router.push(mergeHref(customer.id, other))}
          >
            {t('merge.compare')}
          </Button>
        </>
      }
    >
      <Field label={t('merge.pickOther', { name: customer.name })} hint={t('merge.pickHint')}>
        <CustomerSelect
          kind={customer.kind}
          exclude={[customer.id]}
          value={other}
          onChange={setOther}
        />
      </Field>
    </Dialog>
  );
}

const LISTS: Record<string, ListKey> = {
  industryId: 'industry',
  segmentId: 'segment',
  sizeId: 'company_size',
  paymentTermsId: 'payment_terms',
};

const raw = (c: CustomerDto, field: string): unknown => {
  if (field.startsWith('cf:')) return c.customFields[field.slice(3)] ?? null;
  if (field === 'name') return c.name;
  if (field === 'parentCompanyId') return c.company?.parent?.id ?? null;
  const sources = [c, c.company, c.person] as (Record<string, unknown> | null)[];
  const source = sources.find((s) => s && field in s);
  return source?.[field] ?? null;
};
const isEmpty = (value: unknown) =>
  value === null ||
  value === '' ||
  (typeof value === 'object' && Object.keys(value as object).length === 0);

/** Comparación lado a lado y fusión (docs/ux-ui.md §7.2). Se puede deshacer por un tiempo (D13). */
export function MergePage() {
  const t = useTranslations();
  const params = useSearchParams();
  const a = params.get('a');
  const b = params.get('b');
  if (!a || !b || a === b)
    return (
      <EmptyState
        icon={Merge}
        title={t('merge.missing')}
        actions={
          <Link href="/customers/duplicates" className={buttonClass()}>
            {t('merge.goToDuplicates')}
          </Link>
        }
      />
    );
  return <Compare key={`${a}-${b}`} ids={[a, b]} />;
}

function Compare({ ids }: { ids: [string, string] }) {
  const t = useTranslations('merge');
  const first = useCustomer(ids[0]);
  const second = useCustomer(ids[1]);
  const failed = [first, second].find((q) => q.error && !q.data);
  if (failed) return <LoadError error={failed.error} retry={failed.refetch} />;
  if (!first.data || !second.data)
    return (
      <div aria-busy className="flex flex-col gap-3">
        <Skeleton className="h-7 w-1/3" />
        <Skeleton className="h-64" />
      </div>
    );
  if (first.data.kind !== second.data.kind)
    return <EmptyState icon={Merge} title={t('differentKind')} />;
  return <MergeForm records={[first.data, second.data]} />;
}

function MergeForm({ records }: { records: [CustomerDto, CustomerDto] }) {
  const t = useTranslations();
  const router = useRouter();
  const client = useQueryClient();
  const { showError } = useErrors();
  const customFields = useCustomFields(records[0].kind);
  const fields = [
    ...MERGE_FIELDS[records[0].kind],
    ...MERGE_FIELDS.common,
    ...customFields.map((f) => `cf:${f.key}`),
  ];
  const conflicts = fields.filter(
    (f) => JSON.stringify(raw(records[0], f)) !== JSON.stringify(raw(records[1], f)),
  );

  // Por defecto queda el registro más antiguo.
  const [survivor, setSurvivor] = useState<0 | 1>(
    records[0].createdAt <= records[1].createdAt ? 0 : 1,
  );
  const [picks, setPicks] = useState<Record<string, 0 | 1>>({});
  const [confirming, setConfirming] = useState(false);
  const absorbed = survivor === 0 ? 1 : 0;
  const kept = records[survivor];
  const gone = records[absorbed];
  /** Sin elección explícita: el valor del que queda, o el del otro si está vacío. */
  const pick = (field: string): 0 | 1 =>
    picks[field] ?? (isEmpty(raw(kept, field)) ? absorbed : survivor);

  const merge = useMutation({
    mutationFn: () =>
      api<CustomerDto>('customers/merge', {
        method: 'POST',
        body: {
          survivorId: kept.id,
          mergedId: gone.id,
          survivorVersion: kept.version,
          mergedVersion: gone.version,
          takeFromMerged: conflicts.filter((f) => pick(f) === absorbed),
        },
      }),
    onSuccess: (customer) => {
      client.removeQueries({ queryKey: ['customer', gone.id] });
      void refreshCustomers(client, customer.id);
      toast({ title: t('merge.done', { name: customer.name }) });
      router.replace(customerHref(customer.id));
    },
    onError: (error) => {
      showError(error);
      void client.invalidateQueries({ queryKey: ['customer'] });
    },
    onSettled: () => setConfirming(false),
  });

  return (
    <>
      <PageHeader
        title={t('merge.title')}
        description={t('merge.description')}
        actions={
          <Button variant="primary" icon={Merge} onClick={() => setConfirming(true)}>
            {t('merge.submit')}
          </Button>
        }
      />
      <div className="flex flex-col gap-4">
        <fieldset>
          <legend className="mb-2 text-sm font-semibold">{t('merge.survivor')}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {records.map((r, i) => (
              <label
                key={r.id}
                className={cn(
                  'flex cursor-pointer items-start gap-3 rounded-md border p-3 text-sm',
                  survivor === i ? 'border-accent bg-accent-subtle' : 'border-line-strong',
                )}
              >
                <input
                  type="radio"
                  name="survivor"
                  className="accent-accent mt-1"
                  checked={survivor === i}
                  onChange={() => {
                    setSurvivor(i as 0 | 1);
                    setPicks({});
                  }}
                />
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="font-medium">
                    <CustomerLink customer={{ ...r, restricted: false }} icon />
                  </span>
                  <Member member={r.owner} />
                  <span className="text-ink-3 text-xs">
                    {t('merge.created')} <When iso={r.createdAt} />
                  </span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        {conflicts.length === 0 ? (
          <Banner>{t('merge.noConflicts')}</Banner>
        ) : (
          <Card title={t('merge.conflicts')} description={t('merge.conflictsHint')}>
            <div className="flex flex-col gap-3">
              {conflicts.map((field) => (
                <fieldset key={field}>
                  <legend className="text-ink-3 mb-1 text-xs font-medium">
                    <FieldName field={field} kind={kept.kind} />
                  </legend>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {records.map((r, i) => (
                      <label
                        key={r.id}
                        className={cn(
                          'flex cursor-pointer items-start gap-2 rounded-sm border px-2.5 py-1.5 text-sm',
                          pick(field) === i ? 'border-accent bg-accent-subtle' : 'border-line',
                        )}
                      >
                        <input
                          type="radio"
                          name={field}
                          className="accent-accent mt-1"
                          checked={pick(field) === i}
                          onChange={() => setPicks((p) => ({ ...p, [field]: i as 0 | 1 }))}
                        />
                        <span className="min-w-0 break-words whitespace-pre-wrap">
                          <FieldValue customer={r} field={field} />
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              ))}
            </div>
          </Card>
        )}
        <Banner>{t('merge.moves', { name: gone.name })}</Banner>
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('merge.confirmTitle', { merged: gone.name, survivor: kept.name })}
        description={t('merge.confirmBody', { merged: gone.name })}
        confirmLabel={t('merge.submit')}
        loading={merge.isPending}
        onConfirm={() => merge.mutate()}
      />
    </>
  );
}

function FieldName({ field, kind }: { field: string; kind: CustomerDto['kind'] }) {
  const t = useTranslations('customers');
  const label = useLabel();
  const custom = useCustomFields(kind).find((f) => `cf:${f.key}` === field);
  if (custom) return <>{label(custom.label)}</>;
  return <>{t(field === 'relationshipStatus' ? `columns.${field}` : `fields.${field}`)}</>;
}

function FieldValue({ customer, field }: { customer: CustomerDto; field: string }): ReactNode {
  const t = useTranslations();
  const label = useLabel();
  const format = useFormat();
  const { data: lookups } = useLookups();
  const custom = useCustomFields(customer.kind).find((f) => `cf:${f.key}` === field);
  const customValue = useCustomFieldValue();
  const value = raw(customer, field);
  if (isEmpty(value)) return <span className="text-ink-3">{t('ui.empty')}</span>;
  if (custom) return customValue(custom, value, customer.refs);
  const text = String(value);
  if (LISTS[field]) {
    const found = lookups?.lists[LISTS[field]]?.find((v) => v.id === text);
    return found ? label(found.label) : text;
  }
  switch (field) {
    case 'relationshipStatus':
      return t(`customers.statuses.${text}`);
    case 'structureType':
      return t(`customers.structures.${text}`);
    case 'customerSince':
      return format.day(text);
    case 'preferredCurrency':
      return currencyName(text, format.locale);
    case 'preferredLocale':
      return t(`common.languages.${text}`);
    case 'parentCompanyId':
      return customer.company?.parent?.name ?? text;
    case 'socialProfiles':
      return Object.values(value as Record<string, string>).join('\n');
    default:
      return text;
  }
}
