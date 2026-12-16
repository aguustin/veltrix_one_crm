'use client';

import {
  CreateCustomerSchema,
  type CheckDuplicates,
  type CreateCustomer,
  type CustomerDto,
  type DuplicateMatch,
  type PartyKind,
} from '@crm/contracts';
import { Banner, Button, Checkbox, Dialog, Field, Input, Select, toast } from '@crm/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { knownNames, refreshCustomers } from '@/lib/customers';
import { useDebounced } from '@/lib/use-debounced';
import { useFormErrors } from '@/lib/use-form-errors';
import { customerHref, CustomerLink, STATUSES } from './bits';
import { CustomFieldInputs, useCustomFields } from './custom-fields';
import {
  CustomerSelect,
  ListMultiSelect,
  ListSelect,
  MemberSelect,
  TagSelect,
  TeamSelect,
} from './pickers';

const EMPTY = {
  name: '',
  firstName: '',
  lastName: '',
  domain: '',
  taxId: '',
  email: '',
  phone: '',
  jobTitle: '',
  industryId: null as string | null,
  relationshipStatus: '',
  ownerId: null as string | null,
  teamId: null as string | null,
  tagIds: [] as string[],
  companyId: null as string | null,
  roleIds: [] as string[],
  customFields: {} as Record<string, unknown>,
};
type Draft = typeof EMPTY;

/** Sólo lo que se completó: lo vacío no se envía. */
function toBody(kind: PartyKind, d: Draft): unknown {
  const filled = (value: string) => (value.trim() ? value.trim() : undefined);
  const contactPoints = [
    ...(filled(d.email) ? [{ type: 'email', value: d.email.trim(), isPrimary: true }] : []),
    ...(filled(d.phone) ? [{ type: 'phone', value: d.phone.trim(), isPrimary: true }] : []),
  ];
  const common = {
    kind,
    contactPoints,
    tagIds: d.tagIds,
    customFields: d.customFields,
    ...(d.relationshipStatus ? { relationshipStatus: d.relationshipStatus } : {}),
    ...(d.ownerId ? { ownerId: d.ownerId } : {}),
    ...(d.teamId ? { teamId: d.teamId } : {}),
  };
  return kind === 'company'
    ? {
        ...common,
        name: d.name,
        domain: filled(d.domain),
        taxId: filled(d.taxId),
        ...(d.industryId ? { industryId: d.industryId } : {}),
      }
    : {
        ...common,
        firstName: d.firstName,
        lastName: filled(d.lastName),
        jobTitle: filled(d.jobTitle),
        ...(d.companyId
          ? {
              link: { partyId: d.companyId, jobTitle: filled(d.jobTitle), roleIds: d.roleIds },
            }
          : {}),
      };
}

/** Creación rápida (docs/ux-ui.md §6.3), con aviso de posibles duplicados mientras se escribe. */
export function CreateCustomerDialog({
  kind,
  company,
  onClose,
  onCreated,
}: {
  kind: PartyKind;
  /** Al crear un contacto desde la ficha de una empresa. */
  company?: { id: string; name: string };
  onClose: () => void;
  onCreated?: (customer: CustomerDto) => void;
}) {
  const t = useTranslations();
  const router = useRouter();
  const client = useQueryClient();
  const { me, can } = useSession();
  const form = useRef<HTMLFormElement>(null);
  const blank: Draft = { ...EMPTY, companyId: company?.id ?? null };
  const [draft, setDraft] = useState<Draft>(blank);
  const [more, setMore] = useState(false);
  const [another, setAnother] = useState(false);
  const { errors, errorOf, check, fromApi, clear } = useFormErrors();
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  const allFields = useCustomFields(kind);
  const fields = more ? allFields : allFields.filter((f) => f.showInQuickCreate || f.isRequired);
  const contactIndex = (type: 'email' | 'phone') =>
    type === 'phone' && draft.email.trim() ? 1 : 0;

  const create = useMutation({
    mutationFn: (body: CreateCustomer) => api<CustomerDto>('customers', { method: 'POST', body }),
    onSuccess: (customer) => {
      knownNames.set(customer.id, customer.name);
      void refreshCustomers(client, company?.id);
      toast({
        title: t('customers.created', { name: customer.name }),
        ...(onCreated
          ? {}
          : {
              action: {
                label: t('customers.open'),
                onClick: () => router.push(customerHref(customer.id)),
              },
            }),
      });
      onCreated?.(customer);
      if (!another) {
        onClose();
        return;
      }
      // "Crear otro" conserva lo que suele repetirse.
      setDraft((d) => ({
        ...blank,
        companyId: d.companyId,
        ownerId: d.ownerId,
        teamId: d.teamId,
        tagIds: d.tagIds,
      }));
      clear();
      form.current?.querySelector('input')?.focus();
    },
    onError: fromApi,
  });

  const dirty = JSON.stringify(draft) !== JSON.stringify(blank);
  const company$ = kind === 'company';
  return (
    <Dialog
      open
      size="lg"
      onOpenChange={(open) => !open && onClose()}
      title={t(company$ ? 'customers.newCompany' : 'customers.newPerson')}
      dirty={dirty && !create.isSuccess}
      footer={
        <>
          <label className="mr-auto flex items-center gap-2 text-sm">
            <Checkbox checked={another} onCheckedChange={(v) => setAnother(v === true)} />
            {t('customers.createAnother')}
          </label>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button type="submit" form="create-customer" variant="primary" loading={create.isPending}>
            {t(company$ ? 'customers.createCompany' : 'customers.createPerson')}
          </Button>
        </>
      }
    >
      <form
        id="create-customer"
        ref={form}
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          const body = check(CreateCustomerSchema, toBody(kind, draft));
          if (body) create.mutate(body);
          else
            requestAnimationFrame(() =>
              form.current?.querySelector<HTMLElement>('[aria-invalid=true]')?.focus(),
            );
        }}
      >
        {Object.keys(errors).length > 3 ? (
          <Banner tone="danger">{t('customers.reviewErrors')}</Banner>
        ) : null}
        {company$ ? (
          <>
            <Field label={t('customers.fields.name')} required error={errorOf('name')}>
              <Input
                autoFocus
                maxLength={300}
                value={draft.name}
                onChange={(e) => set({ name: e.target.value })}
              />
            </Field>
            <Field
              label={t('customers.fields.domain')}
              hint={t('customers.domainHint')}
              error={errorOf('domain')}
            >
              <Input
                inputMode="url"
                value={draft.domain}
                onChange={(e) => set({ domain: e.target.value })}
              />
            </Field>
          </>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('customers.fields.firstName')} required error={errorOf('firstName')}>
                <Input
                  autoFocus
                  maxLength={150}
                  value={draft.firstName}
                  onChange={(e) => set({ firstName: e.target.value })}
                />
              </Field>
              <Field label={t('customers.fields.lastName')} error={errorOf('lastName')}>
                <Input
                  maxLength={150}
                  value={draft.lastName}
                  onChange={(e) => set({ lastName: e.target.value })}
                />
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label={t('customers.fields.email')}
                error={errorOf(`contactPoints.${contactIndex('email')}.value`)}
              >
                <Input
                  type="email"
                  value={draft.email}
                  onChange={(e) => set({ email: e.target.value })}
                />
              </Field>
              <Field
                label={t('customers.fields.phone')}
                error={
                  draft.phone.trim()
                    ? errorOf(`contactPoints.${contactIndex('phone')}.value`)
                    : undefined
                }
              >
                <Input
                  type="tel"
                  value={draft.phone}
                  onChange={(e) => set({ phone: e.target.value })}
                />
              </Field>
            </div>
          </>
        )}

        <DuplicateHints kind={kind} draft={draft} />

        {company$ ? (
          <Field label={t('customers.fields.industryId')} error={errorOf('industryId')}>
            <ListSelect
              list="industry"
              value={draft.industryId}
              onChange={(industryId) => set({ industryId })}
            />
          </Field>
        ) : (
          <>
            <Field
              label={t('customers.fields.company')}
              hint={company ? undefined : t('customers.companyHint')}
              error={errorOf('link.partyId')}
            >
              <CustomerSelect
                kind="company"
                clearable
                creatable
                disabled={Boolean(company)}
                value={draft.companyId}
                selectedLabel={company?.name}
                onChange={(companyId) => set({ companyId })}
              />
            </Field>
            {draft.companyId ? null : (
              <CompanySuggestion email={draft.email} onAccept={(companyId) => set({ companyId })} />
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('customers.fields.jobTitle')} error={errorOf('jobTitle')}>
                <Input
                  maxLength={150}
                  value={draft.jobTitle}
                  onChange={(e) => set({ jobTitle: e.target.value })}
                />
              </Field>
              {draft.companyId ? (
                <Field label={t('customers.fields.roles')}>
                  <ListMultiSelect
                    list="contact_role"
                    value={draft.roleIds}
                    onChange={(roleIds) => set({ roleIds })}
                  />
                </Field>
              ) : null}
            </div>
          </>
        )}

        {can('customers.assign') ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('customers.columns.owner')} error={errorOf('ownerId')}>
              <MemberSelect
                value={draft.ownerId ?? me.member.id}
                selectedLabel={draft.ownerId ? undefined : me.member.displayName}
                onChange={(ownerId) => set({ ownerId })}
              />
            </Field>
            <Field label={t('customers.columns.team')} error={errorOf('teamId')}>
              <TeamSelect value={draft.teamId} onChange={(teamId) => set({ teamId })} />
            </Field>
          </div>
        ) : null}
        <Field label={t('customers.columns.tags')}>
          <TagSelect value={draft.tagIds} onChange={(tagIds) => set({ tagIds })} />
        </Field>

        {more ? (
          <>
            <Field label={t('customers.columns.relationshipStatus')}>
              <Select
                value={draft.relationshipStatus || 'contact'}
                onChange={(e) => set({ relationshipStatus: e.target.value })}
              >
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {t(`customers.statuses.${s}`)}
                  </option>
                ))}
              </Select>
            </Field>
            {company$ ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t('customers.fields.taxId')} error={errorOf('taxId')}>
                  <Input value={draft.taxId} onChange={(e) => set({ taxId: e.target.value })} />
                </Field>
                <Field
                  label={t('customers.fields.phone')}
                  error={
                    draft.phone.trim()
                      ? errorOf(`contactPoints.${contactIndex('phone')}.value`)
                      : undefined
                  }
                >
                  <Input
                    type="tel"
                    value={draft.phone}
                    onChange={(e) => set({ phone: e.target.value })}
                  />
                </Field>
              </div>
            ) : null}
          </>
        ) : null}
        <CustomFieldInputs
          fields={fields}
          values={draft.customFields}
          onChange={(customFields) => set({ customFields })}
          errorOf={errorOf}
        />
        {more ? null : (
          <div>
            <Button variant="tertiary" onClick={() => setMore(true)}>
              {t('customers.moreFields')}
            </Button>
          </div>
        )}
      </form>
    </Dialog>
  );
}

const checkDuplicates = (body: CheckDuplicates) =>
  api<{ items: DuplicateMatch[] }>('customers/duplicates/check', { method: 'POST', body }).then(
    (d) => d.items,
  );

function DuplicateHints({ kind, draft }: { kind: PartyKind; draft: Draft }) {
  const t = useTranslations('customers');
  const name = kind === 'company' ? draft.name : [draft.firstName, draft.lastName].join(' ').trim();
  const body: CheckDuplicates = useDebounced(
    {
      kind,
      ...(name.trim().length > 2 ? { name: name.trim() } : {}),
      ...(/.+@.+\..+/.test(draft.email) ? { email: draft.email.trim() } : {}),
      ...(draft.phone.trim().length > 5 ? { phone: draft.phone.trim() } : {}),
      ...(draft.domain.includes('.') ? { domain: draft.domain.trim() } : {}),
      ...(draft.taxId.trim() ? { taxId: draft.taxId.trim() } : {}),
    },
    500,
    JSON.stringify,
  );
  const { data: matches = [] } = useQuery({
    queryKey: ['customers', 'duplicate-check', body],
    enabled: Object.keys(body).length > 1,
    queryFn: () => checkDuplicates(body),
    placeholderData: (previous) => previous,
  });
  if (matches.length === 0 || Object.keys(body).length === 1) return null;
  return (
    <Banner tone="warn">
      <p className="font-medium">{t('maybeExists')}</p>
      <ul className="mt-1 flex flex-col gap-1">
        {matches.slice(0, 4).map((m) => (
          <li key={m.customer.id} className="flex flex-wrap items-center gap-x-2">
            <CustomerLink customer={m.customer} icon />
            <span className="text-ink-2 text-xs">
              {[
                m.reasons.map((r) => t(`duplicateReasons.${r}`)).join(', '),
                t('ownedBy', { name: m.ownerName }),
              ].join(' · ')}
            </span>
          </li>
        ))}
      </ul>
    </Banner>
  );
}

/** Con un correo del dominio de una empresa ya cargada, propone vincularla (F02). */
function CompanySuggestion({
  email,
  onAccept,
}: {
  email: string;
  onAccept: (companyId: string) => void;
}) {
  const t = useTranslations('customers');
  const domain = useDebounced(/@([^@\s]+\.[^@\s]+)$/.exec(email.trim())?.[1] ?? '', 500);
  const { data: matches = [] } = useQuery({
    queryKey: ['customers', 'company-by-domain', domain],
    enabled: domain !== '',
    queryFn: () => checkDuplicates({ kind: 'company', domain }),
  });
  const match = domain
    ? matches.find((m) => !m.customer.restricted && m.reasons.includes('domain'))
    : undefined;
  if (!match) return null;
  return (
    <Banner
      action={
        <Button
          size="sm"
          onClick={() => {
            knownNames.set(match.customer.id, match.customer.name);
            onAccept(match.customer.id);
          }}
        >
          {t('linkCompany')}
        </Button>
      }
    >
      {t('suggestCompany', { name: match.customer.name })}
    </Banner>
  );
}
