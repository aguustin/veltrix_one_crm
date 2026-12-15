'use client';

import { Command } from 'cmdk';
import { Check, ChevronsUpDown, Plus } from 'lucide-react';
import { Popover } from 'radix-ui';
import { useState, type ReactNode } from 'react';
import { cn } from '../cn';
import { matchText } from '../match';
import { useUiLabels } from '../provider';
import { controlClass, useFieldControl } from './field';

export interface ComboboxOption {
  value: string;
  label: string;
  /** Dato secundario (correo, empresa, código). */
  hint?: string;
  icon?: ReactNode;
}

export interface ComboboxProps {
  options: ComboboxOption[];
  value: string | null;
  onChange: (value: string | null) => void;
  placeholder?: string;
  /** Permite quitar la selección. */
  clearable?: boolean;
  /** Búsqueda en el servidor: `options` ya viene filtrado. */
  onSearch?: (query: string) => void;
  loading?: boolean;
  /** Creación en línea: "+ Crear «Acme»". */
  onCreate?: (query: string) => void;
  createLabel?: (query: string) => string;
  /** Texto del valor elegido cuando no está entre las opciones cargadas. */
  selectedLabel?: string;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
}

/** Selección con búsqueda, para listas largas. */
export function Combobox({
  options,
  value,
  onChange,
  placeholder,
  clearable,
  onSearch,
  loading,
  onCreate,
  createLabel,
  selectedLabel,
  disabled,
  className,
  'aria-label': ariaLabel,
}: ComboboxProps) {
  const labels = useUiLabels();
  const field = useFieldControl();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const current = options.find((o) => o.value === value)?.label ?? (value ? selectedLabel : null);

  const changeQuery = (q: string) => {
    setQuery(q);
    onSearch?.(q);
  };
  const pick = (next: string | null) => {
    onChange(next);
    setOpen(false);
    changeQuery('');
  };

  return (
    <Popover.Root open={open} onOpenChange={setOpen} modal>
      <Popover.Trigger
        {...field}
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        disabled={disabled}
        className={cn(
          controlClass,
          'flex h-8 items-center justify-between gap-2 px-2.5 text-left',
          className,
        )}
      >
        <span className={cn('truncate', !current && 'text-ink-3')}>
          {current ?? placeholder ?? labels.select}
        </span>
        <ChevronsUpDown size={14} strokeWidth={1.5} aria-hidden className="text-ink-3 shrink-0" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={4}
          className="border-line-strong bg-raised shadow-menu animate-pop z-50 w-(--radix-popover-trigger-width) min-w-64 overflow-hidden rounded-md border"
        >
          <Command filter={matchText} shouldFilter={!onSearch} label={ariaLabel ?? labels.search}>
            <Command.Input
              value={query}
              onValueChange={changeQuery}
              placeholder={labels.search}
              className="border-line-strong w-full border-b bg-transparent px-3 py-2 text-sm outline-none"
            />
            <Command.List className="max-h-64 overflow-auto p-1">
              {loading ? (
                <Command.Loading>
                  <p className="text-ink-3 px-2 py-1.5 text-sm">{labels.loading}</p>
                </Command.Loading>
              ) : (
                <Command.Empty className="text-ink-3 px-2 py-1.5 text-sm">
                  {labels.noResults}
                </Command.Empty>
              )}
              {clearable && value && !query ? (
                <Item onSelect={() => pick(null)} value="__clear">
                  <span className="text-ink-2">{labels.clear}</span>
                </Item>
              ) : null}
              {options.map((o) => (
                <Item
                  key={o.value}
                  value={`${o.label} ${o.hint ?? ''} ${o.value}`}
                  onSelect={() => pick(o.value)}
                >
                  {o.icon}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{o.label}</span>
                    {o.hint ? (
                      <span className="text-ink-3 block truncate text-xs">{o.hint}</span>
                    ) : null}
                  </span>
                  {o.value === value ? <Check size={14} aria-hidden className="shrink-0" /> : null}
                </Item>
              ))}
              {onCreate && createLabel && query.trim() ? (
                <Item
                  forceMount
                  value={`__create ${query}`}
                  onSelect={() => {
                    onCreate(query.trim());
                    setOpen(false);
                  }}
                >
                  <Plus size={14} aria-hidden />
                  <span>{createLabel(query.trim())}</span>
                </Item>
              ) : null}
            </Command.List>
          </Command>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Item({
  value,
  onSelect,
  forceMount,
  children,
}: {
  value: string;
  onSelect: () => void;
  forceMount?: boolean;
  children: ReactNode;
}) {
  return (
    <Command.Item
      value={value}
      onSelect={onSelect}
      forceMount={forceMount}
      className="data-[selected=true]:bg-raised-hover flex items-center gap-2 rounded-sm px-2 py-1.5 text-sm"
    >
      {children}
    </Command.Item>
  );
}
