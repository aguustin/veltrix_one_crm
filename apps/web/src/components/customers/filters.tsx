'use client';

import {
  CUSTOMER_FILTERS,
  FILTER_ME,
  FILTER_OPS,
  isFilterGroup,
  opNeedsValue,
  type CustomFieldDto,
  type FieldEntity,
  type FilterCondition,
  type FilterItem,
  type FilterOp,
  type FilterType,
  type ListKey,
} from '@crm/contracts';
import {
  Avatar,
  Button,
  FilterBar,
  MultiSelect,
  type FilterConditionValue,
  type FilterFieldDef,
} from '@crm/ui';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { useSession } from '@/components/session';
import { knownNames, useDirectory, useLookups } from '@/lib/customers';
import { countryOptions } from '@/lib/intl';
import { useDebounced } from '@/lib/use-debounced';
import { useFormat } from '@/lib/use-format';
import { useLabel } from '@/lib/use-label';
import { STATUSES } from './bits';
import { useCustomFields } from './custom-fields';
import { CustomerSelect, MemberSelect, tagOptions } from './pickers';

const filterType = (field: CustomFieldDto): FilterType => {
  switch (field.fieldType) {
    case 'number':
    case 'currency':
    case 'percent':
      return 'number';
    case 'date':
    case 'datetime':
      return 'date';
    case 'boolean':
      return 'boolean';
    case 'select':
    case 'multiselect':
    case 'member':
    case 'record_ref':
      return 'select';
    default:
      return 'text';
  }
};

/** Con filtro rápido propio: no se repiten como chip cuando el operador es "es". */
const FACETS = ['relationshipStatus', 'ownerId', 'tagId', 'industryId'];
const isFacet = (c: FilterItem): c is FilterCondition =>
  !isFilterGroup(c) && c.op === 'eq' && FACETS.includes(c.field);

/** Filtros del listado: los rápidos, a la vista; el resto, en "Filtro". */
export function CustomerFilters({
  q,
  onSearch,
  filters,
  onChange,
}: {
  q: string;
  onSearch: (q: string) => void;
  filters: FilterItem[];
  onChange: (filters: FilterItem[]) => void;
}) {
  const t = useTranslations();
  const fields = useCustomerFilterFields();
  const facets = filters.filter(isFacet);
  const rest = filters.filter((c) => !isFacet(c));
  const facet = (field: string) =>
    [facets.find((c) => c.field === field)?.value ?? []].flat() as string[];
  const setFacet = (field: string) => (value: string[]) =>
    onChange([
      ...filters.filter((c) => !(isFacet(c) && c.field === field)),
      ...(value.length > 0 ? [{ field, op: 'eq' as const, value }] : []),
    ]);
  const { data: lookups } = useLookups();
  const label = useLabel();
  return (
    <FilterBar
      search={q}
      onSearch={onSearch}
      searchLabel={t('customers.search')}
      fields={fields}
      conditions={rest}
      onChange={(next) => onChange([...facets, ...(next as FilterItem[])])}
      labels={{
        field: t('filters.field'),
        operator: t('filters.operator'),
        value: t('filters.value'),
      }}
    >
      <MultiSelect
        facet={t('customers.columns.relationshipStatus')}
        options={STATUSES.map((s) => ({ value: s, label: t(`customers.statuses.${s}`) }))}
        value={facet('relationshipStatus')}
        onChange={setFacet('relationshipStatus')}
      />
      <OwnerFacet value={facet('ownerId')} onChange={setFacet('ownerId')} />
      <MultiSelect
        facet={t('customers.columns.tags')}
        options={tagOptions(lookups?.tags)}
        value={facet('tagId')}
        onChange={setFacet('tagId')}
      />
      <MultiSelect
        facet={t('customers.columns.industryId')}
        options={(lookups?.lists.industry ?? []).map((v) => ({
          value: v.id,
          label: label(v.label),
        }))}
        value={facet('industryId')}
        onChange={setFacet('industryId')}
      />
      {filters.length > 0 ? (
        <Button variant="tertiary" onClick={() => onChange([])}>
          {t('filters.clear')}
        </Button>
      ) : null}
    </FilterBar>
  );
}

export function OwnerFacet({
  value,
  onChange,
}: {
  value: string[];
  onChange: (value: string[]) => void;
}) {
  const t = useTranslations();
  const { me } = useSession();
  const [query, setQuery] = useState('');
  const search = useDebounced(query.trim());
  const members = useDirectory(search);
  const found = (members.data ?? [])
    .filter((m) => m.id !== me.member.id)
    .map((m) => ({
      value: m.id,
      label: m.name,
      icon: <Avatar name={m.name} src={m.avatarUrl} size={20} />,
    }));
  const chosen = value
    .filter((id) => id !== FILTER_ME && !found.some((o) => o.value === id))
    .map((id) => ({ value: id, label: knownNames.get(id) ?? '…' }));
  return (
    <MultiSelect
      facet={t('customers.columns.owner')}
      options={[
        ...(search ? [] : [{ value: FILTER_ME, label: t('filters.me') }, ...chosen]),
        ...found,
      ]}
      value={value}
      onChange={onChange}
      onSearch={setQuery}
      loading={members.isPending}
    />
  );
}

/** Operadores y textos de los valores de un filtro, comunes a todos los listados. */
export function useFilterTools() {
  const t = useTranslations();
  const format = useFormat();
  return useMemo(
    () => ({
      operators: (type: FilterType) =>
        (FILTER_OPS[type] as readonly FilterOp[]).map((op) => ({
          value: op,
          label: t(`filters.ops.${op}`),
          ...(opNeedsValue(op) ? {} : { noValue: true }),
          ...(op.endsWith('within_days') ? { input: 'number' as const } : {}),
        })),
      formatValue: (type: FilterType) => (value: string, op: string) => {
        if (op.endsWith('within_days')) return t('filters.days', { count: Number(value) });
        if (type === 'date') return format.day(value);
        if (value === FILTER_ME) return t('filters.me');
        return knownNames.get(value) ?? value;
      },
      /** Persona del CRM, con búsqueda. */
      member: {
        render: (value: string, onChange: (v: string) => void) => (
          <MemberSelect value={value || null} onChange={(v) => onChange(v ?? '')} />
        ),
      },
      customer: {
        render: (value: string, onChange: (v: string) => void) => (
          <CustomerSelect value={value || null} onChange={(v) => onChange(v ?? '')} />
        ),
      },
    }),
    [t, format],
  );
}

export function useCustomerFilterFields(): FilterFieldDef[] {
  const t = useTranslations();
  const { operators, formatValue, member } = useFilterTools();
  const label = useLabel();
  const { locale } = useFormat();
  const { data: lookups } = useLookups();
  const custom = useCustomFilterFields(['company', 'person']);

  return useMemo(() => {
    const list = (key: ListKey) =>
      (lookups?.lists[key] ?? []).map((v) => ({ value: v.id, label: label(v.label) }));
    const options: Partial<Record<keyof typeof CUSTOMER_FILTERS, FilterFieldDef['options']>> = {
      relationshipStatus: STATUSES.map((s) => ({
        value: s,
        label: t(`customers.statuses.${s}`),
      })),
      teamId: lookups?.teams.map((x) => ({ value: x.id, label: x.name })),
      tagId: lookups?.tags.map((x) => ({ value: x.id, label: x.name })),
      industryId: list('industry'),
      segmentId: list('segment'),
      sizeId: list('company_size'),
      countryCode: countryOptions(locale),
    };
    const columnOf: Record<string, string> = { ownerId: 'owner', teamId: 'team', tagId: 'tags' };

    const native = Object.entries(CUSTOMER_FILTERS).map(([field, type]): FilterFieldDef => ({
      field,
      label: t(`customers.columns.${columnOf[field] ?? field}`),
      operators: operators(type),
      input: type,
      options: options[field as keyof typeof CUSTOMER_FILTERS],
      format: formatValue(type),
      ...(field === 'ownerId' ? member : {}),
    }));
    return [...native, ...custom];
  }, [t, label, locale, lookups, custom, operators, formatValue, member]);
}

/** Campos personalizados filtrables de las entidades dadas; una clave compartida va una vez. */
export function useCustomFilterFields(entities: readonly FieldEntity[]): FilterFieldDef[] {
  const t = useTranslations();
  const label = useLabel();
  const { operators, formatValue, member, customer } = useFilterTools();
  const customFields = useCustomFields();
  const key = entities.join(',');
  return useMemo(() => {
    const seen = new Set<string>();
    return customFields
      .filter(
        (f) =>
          key.split(',').includes(f.entityType) &&
          f.isFilterable &&
          !seen.has(f.key) &&
          seen.add(f.key),
      )
      .map((f): FilterFieldDef => {
        const type = filterType(f);
        return {
          field: `cf:${f.key}`,
          label: label(f.label),
          operators: operators(type),
          input: type === 'boolean' ? 'select' : type,
          format: formatValue(type),
          options:
            type === 'boolean'
              ? [
                  { value: 'true', label: t('common.yes') },
                  { value: 'false', label: t('common.no') },
                ]
              : f.options.map((o) => ({ value: o.id, label: label(o.label) })),
          ...(f.fieldType === 'member' ? member : {}),
          ...(f.fieldType === 'record_ref' ? customer : {}),
        };
      });
  }, [t, label, key, customFields, operators, formatValue, member, customer]);
}

export type { FilterConditionValue };
