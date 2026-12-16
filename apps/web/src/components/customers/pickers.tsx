'use client';

import type {
  CreateCustomer,
  CustomerDto,
  ListKey,
  ListValueDto,
  MemberRef,
  PartyKind,
  TagDto,
} from '@crm/contracts';
import { Avatar, Combobox, MultiSelect, Select, CategoryDot, toast } from '@crm/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import {
  knownNames,
  refreshCustomers,
  useCustomerSearch,
  useDirectory,
  useLookups,
} from '@/lib/customers';
import { countryOptions } from '@/lib/intl';
import { useDebounced } from '@/lib/use-debounced';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';
import { useLabel } from '@/lib/use-label';
import { KindIcon } from './bits';

interface PickerProps {
  value: string | null;
  onChange: (value: string | null) => void;
  clearable?: boolean;
  placeholder?: string;
  disabled?: boolean;
  'aria-label'?: string;
}

/** Usuario del CRM, con búsqueda en el servidor. Sólo muestra nombre y foto. */
export function MemberSelect({
  selectedLabel,
  onPick,
  ...props
}: PickerProps & { selectedLabel?: string; onPick?: (member: MemberRef) => void }) {
  const [query, setQuery] = useState('');
  const members = useDirectory(useDebounced(query.trim()));
  return (
    <Combobox
      {...props}
      options={(members.data ?? []).map((m) => ({
        value: m.id,
        label: m.name,
        icon: <Avatar name={m.name} src={m.avatarUrl} size={20} />,
      }))}
      selectedLabel={selectedLabel ?? knownNames.get(props.value ?? '')}
      onSearch={setQuery}
      loading={members.isPending}
      onChange={(id) => {
        props.onChange(id);
        const member = members.data?.find((m) => m.id === id);
        if (member) onPick?.(member);
      }}
    />
  );
}

/** Empresa o persona existente. Con `creatable` se puede crear sólo con el nombre. */
export function CustomerSelect({
  kind,
  exclude = [],
  creatable = false,
  selectedLabel,
  ...props
}: PickerProps & {
  kind?: PartyKind;
  exclude?: string[];
  creatable?: boolean;
  selectedLabel?: string;
}) {
  const t = useTranslations('customers');
  const client = useQueryClient();
  const { can } = useSession();
  const { showError } = useErrors();
  const [query, setQuery] = useState('');
  const debounced = useDebounced(query.trim());
  const results = useCustomerSearch(debounced, kind);
  const create = useMutation({
    mutationFn: (name: string) => {
      const [firstName = name, ...rest] = name.split(/\s+/);
      const body: CreateCustomer =
        kind === 'person'
          ? { kind, firstName, lastName: rest.join(' ') || null }
          : { kind: 'company', name };
      return api<CustomerDto>('customers', { method: 'POST', body });
    },
    onSuccess: (customer) => {
      knownNames.set(customer.id, customer.name);
      void refreshCustomers(client, customer.id);
      toast({ title: t('created', { name: customer.name }) });
      props.onChange(customer.id);
    },
    onError: showError,
  });
  const allowCreate = creatable && kind && can('customers.create');
  return (
    <Combobox
      {...props}
      placeholder={props.placeholder ?? t('searchPlaceholder')}
      disabled={props.disabled || create.isPending}
      options={(results.data ?? [])
        .filter((r) => !exclude.includes(r.id))
        .map((r) => ({
          value: r.id,
          label: r.title,
          ...(r.subtitle ? { hint: r.subtitle } : {}),
          icon: <KindIcon kind={r.kind} />,
        }))}
      selectedLabel={selectedLabel ?? knownNames.get(props.value ?? '')}
      onSearch={setQuery}
      loading={results.isFetching}
      {...(allowCreate
        ? {
            onCreate: (name: string) => create.mutate(name),
            createLabel: (name: string) =>
              t(kind === 'person' ? 'createPersonNamed' : 'createCompanyNamed', { name }),
          }
        : {})}
    />
  );
}

/** Valores de una lista configurable. Los desactivados sólo se muestran si ya estaban elegidos. */
export function useListValues(list: ListKey): ListValueDto[] {
  const { data } = useLookups();
  return data?.lists[list] ?? [];
}

export function ListSelect({
  list,
  value,
  onChange,
  ...props
}: PickerProps & { list: ListKey; autoFocus?: boolean }) {
  const t = useTranslations('common');
  const label = useLabel();
  const values = useListValues(list).filter((v) => v.isActive || v.id === value);
  return (
    <Select {...props} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">{t('none')}</option>
      {values.map((v) => (
        <option key={v.id} value={v.id}>
          {label(v.label)}
        </option>
      ))}
    </Select>
  );
}

/** Varios valores de una lista, por ejemplo los roles de un contacto. */
export function ListMultiSelect({
  list,
  value,
  onChange,
  placeholder,
}: {
  list: ListKey;
  value: string[];
  onChange: (value: string[]) => void;
  placeholder?: string;
}) {
  const label = useLabel();
  const values = useListValues(list).filter((v) => v.isActive || value.includes(v.id));
  return (
    <MultiSelect
      options={values.map((v) => ({ value: v.id, label: label(v.label) }))}
      value={value}
      onChange={onChange}
      placeholder={placeholder}
    />
  );
}

export function TeamSelect({ value, onChange, ...props }: PickerProps) {
  const t = useTranslations('common');
  const { data } = useLookups();
  return (
    <Select {...props} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">{t('none')}</option>
      {(data?.teams ?? [])
        .filter((x) => x.isActive || x.id === value)
        .map((x) => (
          <option key={x.id} value={x.id}>
            {x.name}
          </option>
        ))}
    </Select>
  );
}

export const tagOptions = (tags: TagDto[] = []) =>
  tags.map((x) => ({ value: x.id, label: x.name, icon: <CategoryDot color={x.color} /> }));

export function TagSelect({
  value,
  onChange,
}: {
  value: string[];
  onChange: (value: string[]) => void;
}) {
  const { data } = useLookups();
  return <MultiSelect options={tagOptions(data?.tags)} value={value} onChange={onChange} />;
}

export function CountrySelect(props: PickerProps) {
  const { locale } = useFormat();
  const options = useMemo(() => countryOptions(locale), [locale]);
  return <Combobox {...props} clearable options={options} />;
}
