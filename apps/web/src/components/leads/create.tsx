'use client';

import {
  CreateLeadSchema,
  type CheckLeadDuplicates,
  type CreateLead,
  type LeadDto,
  type LeadDuplicate,
} from '@crm/contracts';
import { Button, Checkbox, Dialog, Field, Input, Textarea, toast } from '@crm/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Target } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { CustomerLink } from '@/components/customers/bits';
import { CustomFieldInputs, useCustomFields } from '@/components/customers/custom-fields';
import { CountrySelect, ListSelect } from '@/components/customers/pickers';
import { api } from '@/lib/client-api';
import { leadHref, refreshLeads, useLeadStatuses } from '@/lib/leads';
import { customRef, requiredRefs, useRequirements } from '@/lib/requirements';
import { useDebounced } from '@/lib/use-debounced';
import { useFormErrors } from '@/lib/use-form-errors';
import { track } from '@/lib/usage';

const EMPTY = {
  name: '',
  companyName: '',
  email: '',
  phone: '',
  sourceId: null as string | null,
  note: '',
  jobTitle: '',
  website: '',
  city: '',
  countryCode: null as string | null,
  customFields: {} as Record<string, unknown>,
};

/** Campos nativos que la captura rápida muestra sólo si el estado inicial los exige. */
const EXTRA = ['jobTitle', 'website', 'city', 'countryCode'] as const;

/** Captura rápida (docs/ux-ui.md §7.3): nombre, empresa, correo, teléfono, fuente y nota. */
export function QuickCaptureDialog({
  onClose,
  initial: preset,
  onCreated,
}: {
  onClose: () => void;
  /** Datos ya conocidos (p. ej. desde una conversación de WhatsApp sin vincular). */
  initial?: { name?: string; phone?: string; type?: 'phone' | 'whatsapp' };
  onCreated?: (lead: LeadDto) => void;
}) {
  const t = useTranslations();
  const router = useRouter();
  const client = useQueryClient();
  const errors = useFormErrors();
  const [form, setForm] = useState({
    ...EMPTY,
    name: preset?.name ?? '',
    phone: preset?.phone ?? '',
  });
  const [another, setAnother] = useState(false);
  const [round, setRound] = useState(0);
  const set = (patch: Partial<typeof EMPTY>) => setForm((f) => ({ ...f, ...patch }));
  const statuses = useLeadStatuses();
  const initial = statuses.find((s) => s.isDefault && !s.isArchived);
  const required = requiredRefs(useRequirements().data, 'lead', [
    { condition: 'lead_status', value: initial?.id },
  ]);
  const customFields = useCustomFields('lead').filter(
    (f) => f.showInQuickCreate || f.isRequired || required.has(customRef(f.key)),
  );
  const extra = EXTRA.filter((f) => required.has(f));

  const body = (): CreateLead => {
    const [firstName = '', ...rest] = form.name.trim().split(/\s+/);
    const contactPoints = [
      ...(form.email.trim()
        ? [
            {
              type: 'email' as const,
              label: 'work' as const,
              value: form.email.trim(),
              isPrimary: true,
            },
          ]
        : []),
      ...(form.phone.trim()
        ? [
            {
              type: preset?.type ?? ('phone' as const),
              label: 'work' as const,
              value: form.phone.trim(),
              isPrimary: true,
            },
          ]
        : []),
    ];
    return {
      firstName: firstName || null,
      lastName: rest.join(' ') || null,
      companyName: form.companyName.trim() || null,
      sourceId: form.sourceId,
      ...(form.jobTitle.trim() ? { jobTitle: form.jobTitle.trim() } : {}),
      ...(form.website.trim() ? { website: form.website.trim() } : {}),
      ...(form.city.trim() ? { city: form.city.trim() } : {}),
      ...(form.countryCode ? { countryCode: form.countryCode } : {}),
      ...(Object.keys(form.customFields).length > 0 ? { customFields: form.customFields } : {}),
      ...(contactPoints.length > 0 ? { contactPoints } : {}),
      ...(form.note.trim() ? { note: form.note.trim() } : {}),
    };
  };

  const check: CheckLeadDuplicates = useDebounced(
    {
      ...(form.name.trim().length >= 3 ? { name: form.name.trim() } : {}),
      ...(form.companyName.trim().length >= 3 ? { companyName: form.companyName.trim() } : {}),
      ...(form.email.includes('@') ? { email: form.email.trim() } : {}),
      ...(form.phone.replace(/\D/g, '').length >= 6 ? { phone: form.phone.trim() } : {}),
    },
    400,
    JSON.stringify,
  );
  const duplicates = useQuery({
    queryKey: ['lead-duplicates', check],
    enabled: Object.keys(check).length > 0,
    queryFn: () =>
      api<{ items: LeadDuplicate[] }>('leads/duplicates/check', { method: 'POST', body: check }),
    select: (d) => d.items,
    placeholderData: (previous) => previous,
  });

  const create = useMutation({
    mutationFn: (input: CreateLead) => api<LeadDto>('leads', { method: 'POST', body: input }),
    onSuccess: (lead) => {
      track('lead_created');
      void refreshLeads(client);
      onCreated?.(lead);
      toast({
        title: t('leads.created', { name: lead.name }),
        action: { label: t('leads.open'), onClick: () => router.push(leadHref(lead.id)) },
      });
      if (another) {
        setForm(EMPTY);
        setRound((n) => n + 1);
        errors.clear();
      } else onClose();
    },
    onError: errors.fromApi,
  });
  const submit = () => {
    const input = errors.check(CreateLeadSchema, body());
    if (input) create.mutate(input);
  };
  const found = Object.keys(check).length > 0 ? (duplicates.data ?? []) : [];

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('leads.quickCapture')}
      dirty={Object.entries(form).some(([k, v]) =>
        k === 'customFields' ? Object.keys(v as object).length > 0 : Boolean(v),
      )}
      footer={
        <>
          <label className="mr-auto flex items-center gap-2 text-sm">
            <Checkbox checked={another} onCheckedChange={(v) => setAnother(v === true)} />
            {t('leads.createAnother')}
          </label>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button variant="primary" loading={create.isPending} onClick={submit}>
            {t('leads.create')}
          </Button>
        </>
      }
    >
      <form
        key={round}
        noValidate
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Field label={t('leads.fields.name')} error={errors.errorOf('firstName')}>
          <Input
            autoFocus
            maxLength={300}
            value={form.name}
            onChange={(e) => set({ name: e.target.value })}
          />
        </Field>
        <Field
          label={t('leads.fields.companyName')}
          required={required.has('companyName')}
          error={errors.errorOf('companyName')}
        >
          <Input
            maxLength={300}
            value={form.companyName}
            onChange={(e) => set({ companyName: e.target.value })}
          />
        </Field>
        <Field
          label={t('customers.fields.email')}
          required={required.has('email')}
          error={errors.errorOf('contactPoints.0.value') ?? errors.errorOf('email')}
        >
          <Input
            type="email"
            maxLength={320}
            value={form.email}
            onChange={(e) => set({ email: e.target.value })}
          />
        </Field>
        <Field
          label={t('customers.fields.phone')}
          required={required.has('phone')}
          error={errors.errorOf('phone')}
        >
          <Input
            type="tel"
            maxLength={60}
            value={form.phone}
            onChange={(e) => set({ phone: e.target.value })}
          />
        </Field>
        <Field
          label={t('leads.fields.sourceId')}
          className="sm:col-span-2"
          required={required.has('sourceId')}
          error={errors.errorOf('sourceId')}
        >
          <ListSelect
            list="lead_source"
            value={form.sourceId}
            onChange={(sourceId) => set({ sourceId })}
          />
        </Field>
        {extra.map((f) => (
          <Field key={f} label={t(`leads.fields.${f}`)} required error={errors.errorOf(f)}>
            {f === 'countryCode' ? (
              <CountrySelect
                value={form.countryCode}
                onChange={(countryCode) => set({ countryCode })}
              />
            ) : (
              <Input
                type={f === 'website' ? 'url' : 'text'}
                maxLength={f === 'website' ? 500 : 200}
                value={form[f]}
                onChange={(e) => set({ [f]: e.target.value })}
              />
            )}
          </Field>
        ))}
        <CustomFieldInputs
          fields={customFields.map((f) =>
            required.has(customRef(f.key)) ? { ...f, isRequired: true } : f,
          )}
          values={form.customFields}
          onChange={(values) => set({ customFields: values })}
          errorOf={errors.errorOf}
        />
        <Field label={t('leads.fields.note')} className="sm:col-span-2">
          <Textarea
            maxLength={5000}
            value={form.note}
            onChange={(e) => set({ note: e.target.value })}
          />
        </Field>
        <button type="submit" hidden />
      </form>
      {found.length > 0 ? <Duplicates items={found} /> : null}
    </Dialog>
  );
}

/** Posibles duplicados entre leads, personas y empresas. Sólo avisa: no impide crear. */
export function Duplicates({ items }: { items: LeadDuplicate[] }) {
  const t = useTranslations('leads');
  return (
    <section
      aria-live="polite"
      className="border-line bg-warn-subtle mt-4 flex flex-col gap-2 rounded-md border p-3"
    >
      <h3 className="text-sm font-semibold">{t('possibleDuplicates')}</h3>
      <ul className="flex flex-col gap-1 text-sm">
        {items.map((d) => (
          <li key={d.lead?.id ?? d.customer?.id} className="flex min-w-0 items-center gap-2">
            {d.customer ? (
              <CustomerLink customer={d.customer} icon />
            ) : d.lead ? (
              d.lead.restricted ? (
                <span className="flex items-center gap-1.5">
                  <Target size={16} strokeWidth={1.5} aria-hidden className="text-ink-3" />
                  {d.lead.name}
                </span>
              ) : (
                <Link
                  href={leadHref(d.lead.id)}
                  className="hover:text-accent-ink flex items-center gap-1.5 hover:underline"
                >
                  <Target size={16} strokeWidth={1.5} aria-hidden className="text-ink-3" />
                  {d.lead.name}
                </Link>
              )
            ) : null}
            <span className="text-ink-3 truncate text-xs">
              {[d.ownerName, d.reasons.map((r) => t(`reasons.${r}`)).join(', ')]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
