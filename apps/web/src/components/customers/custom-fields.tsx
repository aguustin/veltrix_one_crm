'use client';

import type { CustomFieldDto, CustomerDto, FieldEntity } from '@crm/contracts';
import {
  Button,
  Field,
  InlineEdit,
  Input,
  MultiSelect,
  Select,
  Switch,
  Textarea,
  type ColumnDef,
} from '@crm/ui';
import { useTranslations } from 'next-intl';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useLookups } from '@/lib/customers';
import { useFormat } from '@/lib/use-format';
import { useLabel } from '@/lib/use-label';
import { CustomerLink, Member } from './bits';
import { CustomerSelect, MemberSelect } from './pickers';

type Refs = CustomerDto['refs'];

/** Campos vigentes de una entidad, en el orden definido por la organización. */
export function useCustomFields(entity?: FieldEntity): CustomFieldDto[] {
  const { data } = useLookups();
  return (data?.customFields ?? []).filter((f) => !entity || f.entityType === entity);
}

const NUMERIC: Partial<Record<CustomFieldDto['fieldType'], true>> = {
  number: true,
  currency: true,
  percent: true,
};
const INPUT_TYPE: Partial<Record<CustomFieldDto['fieldType'], string>> = {
  url: 'url',
  email: 'email',
  phone: 'tel',
  date: 'date',
};

/** AAAA-MM-DDTHH:mm en la hora local, como lo pide `datetime-local`. */
export const toLocalInput = (iso: string) => {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

/** Control de un campo personalizado, según su tipo. Los valores siguen el formato de la API. */
export function CustomFieldInput({
  field,
  value,
  onChange,
  autoFocus,
}: {
  field: CustomFieldDto;
  value: unknown;
  onChange: (value: unknown) => void;
  autoFocus?: boolean;
}) {
  const t = useTranslations('common');
  const label = useLabel();
  const text = value === null || value === undefined ? '' : String(value);
  const options = field.options.filter(
    (o) => o.isActive || o.id === value || (Array.isArray(value) && value.includes(o.id)),
  );
  switch (field.fieldType) {
    case 'long_text':
      return (
        <Textarea
          autoFocus={autoFocus}
          value={text}
          onChange={(e) => onChange(e.target.value || null)}
        />
      );
    case 'boolean':
      return <Switch checked={value === true} onCheckedChange={onChange} />;
    case 'select':
      return (
        <Select
          autoFocus={autoFocus}
          value={text}
          onChange={(e) => onChange(e.target.value || null)}
        >
          <option value="">{t('none')}</option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {label(o.label)}
            </option>
          ))}
        </Select>
      );
    case 'multiselect':
      return (
        <MultiSelect
          options={options.map((o) => ({ value: o.id, label: label(o.label) }))}
          value={Array.isArray(value) ? (value as string[]) : []}
          onChange={(v) => onChange(v.length > 0 ? v : null)}
        />
      );
    case 'member':
      return <MemberSelect clearable value={(value as string) ?? null} onChange={onChange} />;
    case 'record_ref':
      return <CustomerSelect clearable value={(value as string) ?? null} onChange={onChange} />;
    case 'datetime':
      return (
        <Input
          type="datetime-local"
          autoFocus={autoFocus}
          value={text ? toLocalInput(text) : ''}
          onChange={(e) => onChange(e.target.value ? new Date(e.target.value).toISOString() : null)}
        />
      );
    default:
      return (
        <Input
          autoFocus={autoFocus}
          type={INPUT_TYPE[field.fieldType] ?? 'text'}
          inputMode={NUMERIC[field.fieldType] ? 'decimal' : undefined}
          value={text}
          onChange={(e) =>
            onChange(
              (NUMERIC[field.fieldType] ? e.target.value.replace(',', '.') : e.target.value) ||
                null,
            )
          }
        />
      );
  }
}

/** Campos de un formulario. Sólo los de creación rápida y los obligatorios, o todos. */
export function CustomFieldInputs({
  fields,
  values,
  onChange,
  errorOf,
}: {
  fields: CustomFieldDto[];
  values: Record<string, unknown>;
  onChange: (values: Record<string, unknown>) => void;
  errorOf: (path: string) => string | undefined;
}) {
  const label = useLabel();
  return fields.map((f) => (
    <Field
      key={f.id}
      label={label(f.label)}
      hint={f.help ? label(f.help) : undefined}
      required={f.isRequired}
      error={errorOf(`customFields.${f.key}`)}
    >
      <CustomFieldInput
        field={f}
        value={f.key in values ? values[f.key] : f.defaultValue}
        onChange={(v) => onChange({ ...values, [f.key]: v })}
      />
    </Field>
  ));
}

/** Texto o enlace de un valor. null si está vacío. */
export function useCustomFieldValue() {
  const t = useTranslations('common');
  const label = useLabel();
  const format = useFormat();
  return (field: CustomFieldDto, value: unknown, refs: Refs): ReactNode => {
    if (value === null || value === undefined || value === '') return null;
    const option = (id: unknown) => {
      const found = field.options.find((o) => o.id === id);
      return found ? label(found.label) : String(id);
    };
    switch (field.fieldType) {
      case 'boolean':
        return t(value === true ? 'yes' : 'no');
      case 'number':
      case 'currency':
        return format.number(Number(value));
      case 'percent':
        return `${format.number(Number(value))} %`;
      case 'date':
        return format.day(String(value));
      case 'datetime':
        return format.dateTime(String(value));
      case 'select':
        return option(value);
      case 'multiselect':
        return Array.isArray(value) ? value.map(option).join(', ') : null;
      case 'member': {
        const member = refs.members[String(value)];
        return member ? <Member member={member} /> : null;
      }
      case 'record_ref': {
        const customer = refs.customers[String(value)];
        return customer ? <CustomerLink customer={customer} icon /> : null;
      }
      case 'url':
        return (
          <a
            href={/^https?:/i.test(String(value)) ? String(value) : undefined}
            target="_blank"
            rel="noopener noreferrer"
            className="text-accent-ink break-all hover:underline"
          >
            {String(value)}
          </a>
        );
      default:
        return String(value);
    }
  };
}

/** Columnas de los campos personalizados de leads u oportunidades. */
export function useCustomColumns<
  R extends { customFields: Record<string, unknown>; customRefs: Refs },
>(entity: 'lead' | 'opportunity'): ColumnDef<R>[] {
  const { data } = useLookups();
  const label = useLabel();
  const value = useCustomFieldValue();
  const valueRef = useRef(value);
  valueRef.current = value;
  return useMemo(
    () =>
      (data?.customFields ?? [])
        .filter((f) => f.entityType === entity)
        .map((f) => {
          const name = label(f.label);
          return {
            id: `cf:${f.key}`,
            header: name,
            enableSorting: false,
            size: 160,
            cell: ({ row }) =>
              valueRef.current(f, row.original.customFields[f.key], row.original.customRefs),
            meta: { label: name },
          } as ColumnDef<R>;
        }),
    [data, entity, label],
  );
}

/** Campo personalizado editable en línea, para las fichas de leads y oportunidades. */
export function CustomInlineField({
  field,
  value,
  refs,
  editable,
  onSave,
}: {
  field: CustomFieldDto;
  value: unknown;
  refs: Refs;
  editable: boolean;
  onSave: (value: unknown) => Promise<unknown>;
}) {
  const label = useLabel();
  const display = useCustomFieldValue();
  return (
    <InlineEdit
      label={label(field.label)}
      help={field.help ? label(field.help) : undefined}
      editable={editable}
      stacked={field.fieldType === 'long_text'}
      editor={(close) => (
        <CustomFieldEditor
          field={field}
          initial={value ?? null}
          onCancel={close}
          onSave={(v) => onSave(v).then(close)}
        />
      )}
    >
      {display(field, value, refs)}
    </InlineEdit>
  );
}

function CustomFieldEditor({
  field,
  initial,
  onSave,
  onCancel,
}: {
  field: CustomFieldDto;
  initial: unknown;
  onSave: (value: unknown) => Promise<unknown>;
  onCancel: () => void;
}) {
  const t = useTranslations('ui');
  const [value, setValue] = useState(initial);
  const [saving, setSaving] = useState(false);
  return (
    <form
      className="flex flex-col gap-2 py-1"
      onSubmit={(e) => {
        e.preventDefault();
        setSaving(true);
        onSave(value).catch(() => setSaving(false));
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onCancel();
      }}
    >
      <CustomFieldInput autoFocus field={field} value={value} onChange={setValue} />
      <div className="flex justify-end gap-2">
        <Button size="sm" onClick={onCancel}>
          {t('cancel')}
        </Button>
        <Button size="sm" type="submit" variant="primary" loading={saving}>
          {t('save')}
        </Button>
      </div>
    </form>
  );
}
