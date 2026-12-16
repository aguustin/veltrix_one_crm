'use client';

import {
  UpdateCustomerSchema,
  type AddressInput,
  type CompanyStructure,
  type ContactPointInput,
  type CustomerDto,
  type ListKey,
  type UpdateCustomer,
} from '@crm/contracts';
import {
  Badge,
  Button,
  Combobox,
  IconButton,
  InlineActions,
  InlineEdit,
  Input,
  Select,
  Textarea,
} from '@crm/ui';
import { ChevronRight, Plus, X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { useLookups, useUpdateCustomer } from '@/lib/customers';
import { countryName, currencyName } from '@/lib/intl';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import { useLabel } from '@/lib/use-label';
import { ContactLink, CustomerLink, Member, STATUSES, StatusBadge, Tags } from './bits';
import { CustomFieldInput, useCustomFields, useCustomFieldValue } from './custom-fields';
import { CountrySelect, CustomerSelect, ListSelect, TagSelect, useListValues } from './pickers';

type Patch = Omit<UpdateCustomer, 'version'>;
export const STRUCTURES: CompanyStructure[] = ['group', 'company', 'branch', 'business_unit'];
const SOCIAL = ['linkedin', 'x', 'instagram', 'facebook', 'other'] as const;

/** Panel de atributos de una ficha: cada dato se edita en su lugar (docs/ux-ui.md §6.2). */
export function AttributesPanel({ customer }: { customer: CustomerDto }) {
  const t = useTranslations('customers');
  const common = useTranslations('common');
  const format = useFormat();
  const label = useLabel();
  const { data: lookups } = useLookups();
  const customFields = useCustomFields(customer.kind);
  const customValue = useCustomFieldValue();
  const { company, person } = customer;
  const editable = customer.can.edit;

  const text = (
    field: 'name' | 'legalName' | 'taxId' | 'domain' | 'website' | 'jobTitle',
    value: string | null,
    display: ReactNode = value,
  ) => (
    <Attribute
      label={t(`fields.${field}`)}
      customer={customer}
      path={field}
      initial={value ?? ''}
      toPatch={(v) => ({ [field]: v })}
      display={display}
    >
      {(v, set) => <Input autoFocus value={v} onChange={(e) => set(e.target.value)} />}
    </Attribute>
  );
  const longText = (field: 'commercialConditions' | 'preferences') => (
    <Attribute
      stacked
      label={t(`fields.${field}`)}
      customer={customer}
      path={field}
      initial={customer[field] ?? ''}
      toPatch={(v) => ({ [field]: v })}
      display={customer[field]}
    >
      {(v, set) => <Textarea autoFocus rows={4} value={v} onChange={(e) => set(e.target.value)} />}
    </Attribute>
  );
  const listValue = (
    field: 'industryId' | 'segmentId' | 'sizeId' | 'paymentTermsId',
    list: ListKey,
  ) => {
    const found = lookups?.lists[list]?.find((v) => v.id === customer[field]);
    return (
      <Attribute
        label={t(`fields.${field}`)}
        customer={customer}
        path={field}
        initial={customer[field]}
        toPatch={(v) => ({ [field]: v })}
        display={found ? label(found.label) : null}
      >
        {(v, set) => <ListSelect autoFocus list={list} value={v} onChange={set} />}
      </Attribute>
    );
  };

  return (
    <div className="flex flex-col">
      <Section title={t('sections.main')}>
        {company ? (
          <>
            {text('name', customer.name)}
            {text('legalName', company.legalName)}
            {text(
              'taxId',
              company.taxId,
              company.taxId && [company.taxIdType, company.taxId].filter(Boolean).join(' '),
            )}
            {text('domain', company.domain)}
            {text('website', company.website, company.website && <Website url={company.website} />)}
          </>
        ) : null}
        {person ? (
          <>
            <Attribute
              label={t('fields.name')}
              customer={customer}
              path="firstName"
              initial={{ firstName: person.firstName, lastName: person.lastName ?? '' }}
              toPatch={(v) => v}
              display={customer.name}
            >
              {(v, set) => (
                <span className="flex gap-2">
                  <Input
                    autoFocus
                    aria-label={t('fields.firstName')}
                    value={v.firstName}
                    onChange={(e) => set({ ...v, firstName: e.target.value })}
                  />
                  <Input
                    aria-label={t('fields.lastName')}
                    value={v.lastName}
                    onChange={(e) => set({ ...v, lastName: e.target.value })}
                  />
                </span>
              )}
            </Attribute>
            {text('jobTitle', person.jobTitle)}
          </>
        ) : null}
        <ContactPoints customer={customer} />
        <Addresses customer={customer} />
        {listValue('industryId', 'industry')}
        {company ? listValue('sizeId', 'company_size') : null}
        {person ? (
          <Attribute
            label={t('fields.socialProfiles')}
            customer={customer}
            path="socialProfiles"
            initial={person.socialProfiles}
            toPatch={(v) => ({
              socialProfiles: Object.fromEntries(Object.entries(v).filter(([, url]) => url.trim())),
            })}
            display={
              Object.keys(person.socialProfiles).length > 0 ? (
                <span className="flex flex-col">
                  {SOCIAL.filter((s) => person.socialProfiles[s]).map((s) => (
                    <a
                      key={s}
                      href={person.socialProfiles[s]}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-accent-ink hover:underline"
                    >
                      {t(`social.${s}`)}
                    </a>
                  ))}
                </span>
              ) : null
            }
          >
            {(v, set) => (
              <span className="flex flex-col gap-2">
                {SOCIAL.map((s) => (
                  <Input
                    key={s}
                    type="url"
                    aria-label={t(`social.${s}`)}
                    placeholder={t('socialPlaceholder', { network: t(`social.${s}`) })}
                    value={v[s] ?? ''}
                    onChange={(e) => set({ ...v, [s]: e.target.value })}
                  />
                ))}
              </span>
            )}
          </Attribute>
        ) : null}
        <Attribute
          label={t('columns.tags')}
          customer={customer}
          path="tagIds"
          initial={customer.tagIds}
          toPatch={(tagIds) => ({ tagIds })}
          display={customer.tagIds.length > 0 ? <Tags ids={customer.tagIds} /> : null}
        >
          {(v, set) => <TagSelect value={v} onChange={set} />}
        </Attribute>
      </Section>

      <Section title={t('sections.commercial')}>
        <Attribute
          label={t('columns.relationshipStatus')}
          customer={customer}
          path="relationshipStatus"
          initial={customer.relationshipStatus}
          toPatch={(relationshipStatus) => ({ relationshipStatus })}
          display={<StatusBadge status={customer.relationshipStatus} />}
        >
          {(v, set) => (
            <Select autoFocus value={v} onChange={(e) => set(e.target.value as typeof v)}>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`statuses.${s}`)}
                </option>
              ))}
            </Select>
          )}
        </Attribute>
        <Attribute
          label={t('fields.customerSince')}
          customer={customer}
          path="customerSince"
          initial={customer.customerSince ?? ''}
          toPatch={(v) => ({ customerSince: v || null })}
          display={customer.customerSince && format.day(customer.customerSince)}
        >
          {(v, set) => (
            <Input type="date" autoFocus value={v} onChange={(e) => set(e.target.value)} />
          )}
        </Attribute>
        {listValue('segmentId', 'segment')}
        {listValue('paymentTermsId', 'payment_terms')}
        <Attribute
          label={t('fields.preferredCurrency')}
          customer={customer}
          path="preferredCurrency"
          initial={customer.preferredCurrency}
          toPatch={(preferredCurrency) => ({ preferredCurrency })}
          display={
            customer.preferredCurrency && currencyName(customer.preferredCurrency, format.locale)
          }
        >
          {(v, set) => (
            <Combobox
              clearable
              value={v}
              onChange={set}
              options={[...new Set([...(lookups?.currencies ?? []), ...(v ? [v] : [])])].map(
                (code) => ({ value: code, label: currencyName(code, format.locale) }),
              )}
            />
          )}
        </Attribute>
        <Attribute
          label={t('fields.preferredLocale')}
          customer={customer}
          path="preferredLocale"
          initial={customer.preferredLocale ?? ''}
          toPatch={(v) => ({ preferredLocale: (v || null) as Patch['preferredLocale'] })}
          display={customer.preferredLocale && common(`languages.${customer.preferredLocale}`)}
        >
          {(v, set) => (
            <Select autoFocus value={v} onChange={(e) => set(e.target.value)}>
              <option value="">{common('none')}</option>
              <option value="es">{common('languages.es')}</option>
              <option value="en">{common('languages.en')}</option>
            </Select>
          )}
        </Attribute>
        {longText('commercialConditions')}
        {longText('preferences')}
      </Section>

      {customFields.length > 0 ? (
        <Section title={t('sections.custom')}>
          {customFields.map((f) => (
            <Attribute<unknown>
              key={f.id}
              label={label(f.label)}
              customer={customer}
              path={`customFields.${f.key}`}
              initial={customer.customFields[f.key] ?? null}
              toPatch={(v) => ({ customFields: { [f.key]: v } })}
              display={customValue(f, customer.customFields[f.key], customer.refs)}
              stacked={f.fieldType === 'long_text'}
            >
              {(v, set) => <CustomFieldInput autoFocus field={f} value={v} onChange={set} />}
            </Attribute>
          ))}
        </Section>
      ) : null}

      <Section title={t('sections.system')} closed>
        {company ? (
          <Attribute
            label={t('fields.structureType')}
            customer={customer}
            path="structureType"
            initial={company.structureType}
            toPatch={(structureType) => ({ structureType })}
            display={t(`structures.${company.structureType}`)}
          >
            {(v, set) => (
              <Select autoFocus value={v} onChange={(e) => set(e.target.value as CompanyStructure)}>
                {STRUCTURES.map((s) => (
                  <option key={s} value={s}>
                    {t(`structures.${s}`)}
                  </option>
                ))}
              </Select>
            )}
          </Attribute>
        ) : null}
        {company ? (
          <Attribute
            label={t('fields.parentCompanyId')}
            customer={customer}
            path="parentCompanyId"
            initial={company.parent?.id ?? null}
            toPatch={(parentCompanyId) => ({ parentCompanyId })}
            display={company.parent ? <CustomerLink customer={company.parent} /> : null}
          >
            {(v, set) => (
              <CustomerSelect
                kind="company"
                clearable
                exclude={[customer.id]}
                value={v}
                selectedLabel={company.parent?.name}
                onChange={set}
              />
            )}
          </Attribute>
        ) : null}
        <InlineEdit label={t('fields.createdAt')} editable={false} editor={() => null}>
          <Stamp iso={customer.createdAt} member={customer.createdBy} />
        </InlineEdit>
        <InlineEdit label={t('fields.updatedAt')} editable={false} editor={() => null}>
          <Stamp iso={customer.updatedAt} member={customer.updatedBy} />
        </InlineEdit>
      </Section>
      {editable ? null : <p className="text-ink-3 px-1 pt-3 text-xs">{t('readOnly')}</p>}
    </div>
  );
}

function Stamp({ iso, member }: { iso: string; member: CustomerDto['createdBy'] }) {
  const format = useFormat();
  return (
    <span className="flex flex-col gap-0.5">
      {format.dateTime(iso)}
      {member ? <Member member={member} /> : null}
    </span>
  );
}

function Website({ url }: { url: string | null }) {
  if (!url) return null;
  return (
    <a
      href={/^https?:/i.test(url) ? url : `https://${url}`}
      target="_blank"
      rel="noopener noreferrer"
      className="text-accent-ink break-all hover:underline"
    >
      {url}
    </a>
  );
}

function Section({
  title,
  closed = false,
  children,
}: {
  title: string;
  closed?: boolean;
  children: ReactNode;
}) {
  return (
    <details open={!closed} className="group border-line border-b py-3 last:border-b-0">
      <summary className="flex list-none items-center gap-1 text-sm font-semibold [&::-webkit-details-marker]:hidden">
        <ChevronRight
          size={14}
          strokeWidth={1.5}
          aria-hidden
          className="text-ink-3 transition-transform duration-120 group-open:rotate-90"
        />
        {title}
      </summary>
      <dl className="mt-2 flex flex-col gap-1">{children}</dl>
    </details>
  );
}

/** Un atributo editable: valida con el esquema de la API y guarda sólo ese dato. */
function Attribute<T>({
  label,
  customer,
  path,
  initial,
  toPatch,
  display,
  stacked,
  children,
}: {
  label: string;
  customer: CustomerDto;
  /** Ruta del error que devuelve la API. */
  path: string;
  initial: T;
  toPatch: (value: T) => Patch | Record<string, unknown>;
  display: ReactNode;
  stacked?: boolean;
  children: (value: T, set: (value: T) => void) => ReactNode;
}) {
  return (
    <InlineEdit
      label={label}
      editable={customer.can.edit}
      stacked={stacked}
      editor={(close) => (
        <AttributeEditor
          customer={customer}
          path={path}
          initial={initial}
          toPatch={toPatch}
          onClose={close}
        >
          {children}
        </AttributeEditor>
      )}
    >
      {display}
    </InlineEdit>
  );
}

function AttributeEditor<T>({
  customer,
  path,
  initial,
  toPatch,
  onClose,
  children,
}: {
  customer: CustomerDto;
  path: string;
  initial: T;
  toPatch: (value: T) => Patch | Record<string, unknown>;
  onClose: () => void;
  children: (value: T, set: (value: T) => void) => ReactNode;
}) {
  const [value, setValue] = useState(initial);
  const update = useUpdateCustomer({ silent: true });
  const { errors, errorOf, check, fromApi } = useFormErrors();
  const save = () => {
    const body = check(UpdateCustomerSchema, { ...toPatch(value), version: customer.version });
    if (body) update.mutate({ id: customer.id, ...body }, { onSuccess: onClose, onError: fromApi });
  };
  const found = Object.keys(errors).find((p) => p === path || p.startsWith(`${path}.`));
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      {children(value, setValue)}
      {found ? (
        <p role="alert" className="text-danger mt-1 text-xs">
          {errorOf(found)}
        </p>
      ) : null}
      <InlineActions loading={update.isPending} onSave={save} onCancel={onClose} />
      {/* Permite guardar con Enter. */}
      <button type="submit" hidden />
    </form>
  );
}

// ── Contactos y direcciones ────────────────────────────────────
const CONTACT_TYPES = ['email', 'phone', 'mobile', 'whatsapp', 'other'] as const;
const CONTACT_LABELS = ['work', 'personal', 'other'] as const;
type ContactDraft = ContactPointInput & { key: string };
let nextKey = 0;
const newKey = () => `new-${nextKey++}`;

function ContactPoints({ customer }: { customer: CustomerDto }) {
  const t = useTranslations('customers');
  const points = customer.contactPoints;
  return (
    <Attribute<ContactDraft[]>
      stacked
      label={t('fields.contactPoints')}
      customer={customer}
      path="contactPoints"
      initial={points.map((c) => ({ ...c, key: c.id }))}
      toPatch={(v) => ({
        contactPoints: v.filter((c) => c.value.trim()).map(({ key: _key, ...c }) => c),
      })}
      display={
        points.length > 0 ? (
          <span className="flex flex-col gap-1">
            {points.map((c) => (
              <span key={c.id} className="flex flex-wrap items-center gap-x-2">
                <ContactLink type={c.type} value={c.value} record={customer} />
                <span className="text-ink-3 text-xs">
                  {`${t(`contactTypes.${c.type}`)} · ${t(`contactLabels.${c.label}`)}`}
                </span>
                {c.isPrimary ? <Badge>{t('primary')}</Badge> : null}
              </span>
            ))}
          </span>
        ) : null
      }
    >
      {(v, set) => {
        const change = (key: string, patch: Partial<ContactPointInput>) =>
          set(v.map((c) => (c.key === key ? { ...c, ...patch } : c)));
        return (
          <span className="flex flex-col gap-2">
            {v.map((c, i) => (
              <span key={c.key} className="border-line flex flex-col gap-1.5 rounded-sm border p-2">
                <span className="flex gap-1.5">
                  <Select
                    aria-label={t('contactType')}
                    className="flex-1"
                    value={c.type}
                    onChange={(e) =>
                      change(c.key, { type: e.target.value as ContactPointInput['type'] })
                    }
                  >
                    {CONTACT_TYPES.map((x) => (
                      <option key={x} value={x}>
                        {t(`contactTypes.${x}`)}
                      </option>
                    ))}
                  </Select>
                  <Select
                    aria-label={t('contactLabel')}
                    className="flex-1"
                    value={c.label}
                    onChange={(e) =>
                      change(c.key, { label: e.target.value as ContactPointInput['label'] })
                    }
                  >
                    {CONTACT_LABELS.map((x) => (
                      <option key={x} value={x}>
                        {t(`contactLabels.${x}`)}
                      </option>
                    ))}
                  </Select>
                  <IconButton
                    icon={X}
                    label={t('removeContact', { value: c.value || String(i + 1) })}
                    onClick={() => set(v.filter((x) => x.key !== c.key))}
                  />
                </span>
                <Input
                  autoFocus={i === v.length - 1}
                  aria-label={t('contactValue')}
                  type={c.type === 'email' ? 'email' : 'text'}
                  value={c.value}
                  onChange={(e) => change(c.key, { value: e.target.value })}
                />
                <PrimaryRadio
                  name={`primary-${c.type}`}
                  label={t('primaryOfType')}
                  checked={c.isPrimary}
                  onChange={() =>
                    set(
                      v.map((x) => (x.type === c.type ? { ...x, isPrimary: x.key === c.key } : x)),
                    )
                  }
                />
              </span>
            ))}
            <span>
              <Button
                size="sm"
                icon={Plus}
                onClick={() =>
                  set([
                    ...v,
                    {
                      key: newKey(),
                      type: v.some((c) => c.type === 'email') ? 'phone' : 'email',
                      label: 'work',
                      value: '',
                      isPrimary: false,
                    },
                  ])
                }
              >
                {t('addContactPoint')}
              </Button>
            </span>
          </span>
        );
      }}
    </Attribute>
  );
}

function PrimaryRadio({
  name,
  label,
  checked,
  onChange,
}: {
  name: string;
  label: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <label className="text-ink-2 flex items-center gap-1.5 text-xs">
      <input
        type="radio"
        name={name}
        checked={checked}
        onChange={onChange}
        className="accent-accent"
      />
      {label}
    </label>
  );
}

const ADDRESS_TYPES = ['office', 'billing', 'shipping', 'other'] as const;
const ADDRESS_FIELDS = ['line1', 'line2', 'city', 'region', 'postalCode'] as const;
type AddressDraft = AddressInput & { key: string };

function Addresses({ customer }: { customer: CustomerDto }) {
  const t = useTranslations('customers');
  const locale = useLocale();
  return (
    <Attribute<AddressDraft[]>
      stacked
      label={t('fields.addresses')}
      customer={customer}
      path="addresses"
      initial={customer.addresses.map((a) => ({ ...a, key: a.id }))}
      toPatch={(v) => ({
        addresses: v
          .filter((a) => a.countryCode || ADDRESS_FIELDS.some((f) => a[f]?.trim()))
          .map(({ key: _key, ...a }) => a),
      })}
      display={
        customer.addresses.length > 0 ? (
          <span className="flex flex-col gap-2">
            {customer.addresses.map((a) => (
              <span key={a.id}>
                {[
                  ...ADDRESS_FIELDS.map((f) => a[f]),
                  a.countryCode && countryName(a.countryCode, locale),
                ]
                  .filter(Boolean)
                  .join(', ')}
                <span className="text-ink-3 ml-2 text-xs">{t(`addressTypes.${a.type}`)}</span>
              </span>
            ))}
          </span>
        ) : null
      }
    >
      {(v, set) => {
        const change = (key: string, patch: Partial<AddressInput>) =>
          set(v.map((a) => (a.key === key ? { ...a, ...patch } : a)));
        return (
          <span className="flex flex-col gap-2">
            {v.map((a, i) => (
              <span key={a.key} className="border-line flex flex-col gap-1.5 rounded-sm border p-2">
                <span className="flex gap-1.5">
                  <Select
                    aria-label={t('addressType')}
                    className="flex-1"
                    value={a.type}
                    onChange={(e) =>
                      change(a.key, { type: e.target.value as AddressInput['type'] })
                    }
                  >
                    {ADDRESS_TYPES.map((x) => (
                      <option key={x} value={x}>
                        {t(`addressTypes.${x}`)}
                      </option>
                    ))}
                  </Select>
                  <IconButton
                    icon={X}
                    label={t('removeAddress', { number: i + 1 })}
                    onClick={() => set(v.filter((x) => x.key !== a.key))}
                  />
                </span>
                {ADDRESS_FIELDS.map((f) => (
                  <Input
                    key={f}
                    aria-label={t(`addressFields.${f}`)}
                    placeholder={t(`addressFields.${f}`)}
                    value={a[f] ?? ''}
                    onChange={(e) => change(a.key, { [f]: e.target.value })}
                  />
                ))}
                <CountrySelect
                  aria-label={t('columns.countryCode')}
                  placeholder={t('columns.countryCode')}
                  value={a.countryCode ?? null}
                  onChange={(countryCode) => change(a.key, { countryCode })}
                />
                <PrimaryRadio
                  name="primary-address"
                  label={t('primaryAddress')}
                  checked={a.isPrimary}
                  onChange={() => set(v.map((x) => ({ ...x, isPrimary: x.key === a.key })))}
                />
              </span>
            ))}
            <span>
              <Button
                size="sm"
                icon={Plus}
                onClick={() =>
                  set([
                    ...v,
                    { key: newKey(), type: 'office', isPrimary: v.length === 0 } as AddressDraft,
                  ])
                }
              >
                {t('addAddress')}
              </Button>
            </span>
          </span>
        );
      }}
    </Attribute>
  );
}

/** Nombre de un valor de lista, para encabezados y resúmenes. */
export function ListValueName({ list, id }: { list: ListKey; id: string | null }) {
  const label = useLabel();
  const found = useListValues(list).find((v) => v.id === id);
  return found ? <>{label(found.label)}</> : null;
}
