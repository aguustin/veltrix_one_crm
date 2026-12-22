'use client';

import { Plus, Search, X } from 'lucide-react';
import { Popover } from 'radix-ui';
import { useState, type ReactNode } from 'react';
import { useUiLabels } from '../provider';
import { Button } from './button';
import { Field, Input, Select } from './field';

export interface FilterOperatorDef {
  value: string;
  label: string;
  /** "está vacío" y similares no llevan valor. */
  noValue?: boolean;
  /** Cuando el valor no es del tipo del campo. */
  input?: 'text' | 'number' | 'date';
}

export interface FilterFieldDef {
  field: string;
  label: string;
  operators: FilterOperatorDef[];
  input: 'text' | 'number' | 'date' | 'select';
  options?: { value: string; label: string }[];
  /** Control propio, por ejemplo una búsqueda en el servidor. */
  render?: (value: string, onChange: (value: string) => void) => ReactNode;
  /** Texto de un valor que no está entre las opciones. */
  format?: (value: string, op: string) => string;
}

/** Condición del DSL de filtros (docs/arquitectura.md §10). Se combinan con Y. */
export interface FilterConditionValue {
  field: string;
  op: string;
  /** Varios valores equivalen a "alguno de". */
  value?: string | string[];
}

/** Una condición o un grupo O (`any`): se cumple si se cumple alguna de sus condiciones. */
export type FilterItemValue = FilterConditionValue | { any: FilterConditionValue[] };

const MAX_ALTERNATIVES = 10;
const partsOf = (item: FilterItemValue): FilterConditionValue[] =>
  'any' in item ? item.any : [item];

/**
 * Búsqueda local y chips "campo · operador · valor". Cada chip admite alternativas ("o"): forman un
 * grupo O. El estado lo guarda quien la usa (la URL).
 */
export function FilterBar({
  search,
  onSearch,
  searchLabel,
  fields = [],
  conditions = [],
  onChange,
  labels: text,
  children,
}: {
  search?: string;
  onSearch?: (query: string) => void;
  searchLabel?: string;
  fields?: FilterFieldDef[];
  conditions?: FilterItemValue[];
  onChange?: (conditions: FilterItemValue[]) => void;
  labels?: { field: string; operator: string; value: string };
  /** Filtros rápidos del módulo. */
  children?: ReactNode;
}) {
  const labels = useUiLabels();
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      {onSearch ? (
        <div className="relative w-64 max-w-full">
          <Search
            size={16}
            strokeWidth={1.5}
            aria-hidden
            className="text-ink-3 pointer-events-none absolute top-2 left-2"
          />
          <Input
            type="search"
            data-local-search
            aria-label={searchLabel ?? labels.search}
            placeholder={searchLabel ?? labels.search}
            value={search ?? ''}
            onChange={(e) => onSearch(e.target.value)}
            className="pl-8"
          />
        </div>
      ) : null}
      {children}
      {conditions.map((item, i) => {
        const parts = partsOf(item);
        const summaries = parts.map((c) => {
          const def = fields.find((f) => f.field === c.field);
          if (!def) return null;
          const op = def.operators.find((o) => o.value === c.op)?.label ?? c.op;
          const value = [c.value ?? []]
            .flat()
            .map(
              (v) => def.options?.find((o) => o.value === v)?.label ?? def.format?.(v, c.op) ?? v,
            )
            .join(', ');
          return [def.label, op, value].filter(Boolean).join(' · ');
        });
        if (summaries.some((x) => x === null)) return null;
        const summary = summaries.join(` ${labels.or} `);
        return (
          <span
            key={`${parts.map((c) => c.field).join('|')}-${i}`}
            className="bg-accent-subtle text-accent-ink inline-flex h-7 max-w-full items-center gap-1 rounded-sm pl-2 text-sm"
          >
            <span className="truncate">{summary}</span>
            {text && parts.length < MAX_ALTERNATIVES ? (
              <AddFilter
                fields={fields}
                text={text}
                alternative={summary}
                onAdd={(c) =>
                  onChange?.(conditions.map((x, j) => (j === i ? { any: [...partsOf(x), c] } : x)))
                }
              />
            ) : null}
            <button
              type="button"
              aria-label={`${labels.remove}: ${summary}`}
              onClick={() => onChange?.(conditions.filter((_, j) => j !== i))}
              className="grid size-7 place-items-center rounded-sm"
            >
              <X size={14} aria-hidden />
            </button>
          </span>
        );
      })}
      {fields.length > 0 && text ? (
        <AddFilter fields={fields} text={text} onAdd={(c) => onChange?.([...conditions, c])} />
      ) : null}
    </div>
  );
}

function AddFilter({
  fields,
  text,
  alternative,
  onAdd,
}: {
  fields: FilterFieldDef[];
  text: { field: string; operator: string; value: string };
  /** Resumen del filtro al que se agrega una alternativa (grupo O). */
  alternative?: string;
  onAdd: (condition: FilterConditionValue) => void;
}) {
  const labels = useUiLabels();
  const [open, setOpen] = useState(false);
  const [field, setField] = useState(fields[0]?.field ?? '');
  const def = fields.find((f) => f.field === field) ?? fields[0];
  const [op, setOp] = useState('');
  const [value, setValue] = useState('');
  const operator = def?.operators.find((o) => o.value === op) ?? def?.operators[0];
  if (!def || !operator) return null;

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        {alternative ? (
          <button
            type="button"
            aria-label={labels.addAlternative(alternative)}
            title={labels.addAlternative(alternative)}
            className="grid h-7 place-items-center rounded-sm px-1 text-xs font-medium"
          >
            {`+ ${labels.or}`}
          </button>
        ) : (
          <Button variant="tertiary" icon={Plus}>
            {labels.addFilter}
          </Button>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={4}
          className="border-line-strong bg-raised shadow-menu animate-pop z-50 w-72 rounded-md border p-3"
        >
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!operator.noValue && !value) return;
              onAdd({
                field: def.field,
                op: operator.value,
                ...(operator.noValue ? {} : { value }),
              });
              setValue('');
              setOpen(false);
            }}
          >
            <Field label={text.field}>
              <Select
                value={def.field}
                onChange={(e) => {
                  setField(e.target.value);
                  setOp('');
                  setValue('');
                }}
              >
                {fields.map((f) => (
                  <option key={f.field} value={f.field}>
                    {f.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={text.operator}>
              <Select
                value={operator.value}
                onChange={(e) => {
                  setOp(e.target.value);
                  setValue('');
                }}
              >
                {def.operators.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </Field>
            {operator.noValue ? null : (
              <Field label={text.value}>
                {def.render ? (
                  def.render(value, setValue)
                ) : def.input === 'select' ? (
                  <Select value={value} onChange={(e) => setValue(e.target.value)}>
                    <option value="">{labels.select}</option>
                    {def.options?.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <Input
                    // "En los últimos N días" lleva una cantidad, no una fecha.
                    type={operator.input ?? def.input}
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                  />
                )}
              </Field>
            )}
            <Button type="submit" variant="primary">
              {labels.apply}
            </Button>
          </form>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
