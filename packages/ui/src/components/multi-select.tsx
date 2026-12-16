'use client';

import { Command } from 'cmdk';
import { Check, ChevronDown } from 'lucide-react';
import { Popover } from 'radix-ui';
import { useState, type ReactNode } from 'react';
import { cn } from '../cn';
import { matchText } from '../match';
import { useUiLabels } from '../provider';
import { buttonClass } from './button';
import type { ComboboxOption } from './combobox';
import { controlClass, useFieldControl } from './field';

/**
 * Selección múltiple con búsqueda. Como control de formulario muestra lo elegido; con `facet`
 * es un filtro rápido: "Estado · 2".
 */
export function MultiSelect({
  options,
  value,
  onChange,
  placeholder,
  facet,
  onSearch,
  loading,
  footer,
  disabled,
  className,
  'aria-label': ariaLabel,
}: {
  options: ComboboxOption[];
  value: string[];
  onChange: (value: string[]) => void;
  placeholder?: string;
  /** Nombre del filtro rápido. */
  facet?: string;
  /** Búsqueda en el servidor: `options` ya viene filtrado. */
  onSearch?: (query: string) => void;
  loading?: boolean;
  footer?: ReactNode;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
}) {
  const labels = useUiLabels();
  const field = useFieldControl();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const chosen = options.filter((o) => value.includes(o.value));
  const toggle = (id: string) =>
    onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setQuery('');
          onSearch?.('');
        }
      }}
      modal
    >
      <Popover.Trigger
        {...(facet ? {} : field)}
        aria-label={ariaLabel}
        aria-expanded={open}
        disabled={disabled}
        className={cn(
          facet
            ? cn(
                buttonClass('secondary'),
                'font-normal',
                value.length > 0 && 'border-accent bg-accent-subtle text-accent-ink font-medium',
              )
            : cn(
                controlClass,
                'flex min-h-8 items-center justify-between gap-2 px-2.5 py-1 text-left',
              ),
          className,
        )}
      >
        {facet ? (
          <span className="truncate">
            {value.length > 0 ? `${facet} · ${value.length}` : facet}
          </span>
        ) : (
          <span className={cn('min-w-0 flex-1', chosen.length === 0 && 'text-ink-3')}>
            {chosen.map((o) => o.label).join(', ') || (placeholder ?? labels.select)}
          </span>
        )}
        <ChevronDown size={14} strokeWidth={1.5} aria-hidden className="text-ink-3 shrink-0" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={4}
          collisionPadding={8}
          className="border-line-strong bg-raised shadow-menu animate-pop z-50 w-72 overflow-hidden rounded-md border"
        >
          <Command
            filter={matchText}
            shouldFilter={!onSearch}
            label={facet ?? ariaLabel ?? labels.search}
          >
            <Command.Input
              value={query}
              onValueChange={(q) => {
                setQuery(q);
                onSearch?.(q);
              }}
              placeholder={labels.search}
              className="border-line-strong w-full border-b bg-transparent px-3 py-2 text-sm outline-none"
            />
            <Command.List aria-multiselectable className="max-h-64 overflow-auto p-1">
              <Command.Empty className="text-ink-3 px-2 py-1.5 text-sm">
                {loading ? labels.loading : labels.noResults}
              </Command.Empty>
              {options.map((o) => {
                const checked = value.includes(o.value);
                return (
                  <Command.Item
                    key={o.value}
                    value={`${o.label} ${o.hint ?? ''} ${o.value}`}
                    onSelect={() => toggle(o.value)}
                    aria-checked={checked}
                    className="data-[selected=true]:bg-raised-hover flex items-center gap-2 rounded-sm px-2 py-1.5 text-sm"
                  >
                    <span
                      aria-hidden
                      className={cn(
                        'grid size-4 shrink-0 place-items-center rounded-[4px] border',
                        checked
                          ? 'border-accent bg-accent text-on-accent'
                          : 'border-line-control bg-surface',
                      )}
                    >
                      {checked ? <Check size={12} strokeWidth={3} /> : null}
                    </span>
                    {o.icon}
                    <span className="min-w-0 flex-1 truncate">{o.label}</span>
                    {o.hint ? <span className="text-ink-3 text-xs">{o.hint}</span> : null}
                  </Command.Item>
                );
              })}
            </Command.List>
            {footer || value.length > 0 ? (
              <div className="border-line flex items-center justify-between gap-2 border-t p-1.5">
                {footer ?? <span />}
                {value.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => onChange([])}
                    className={buttonClass('tertiary', 'sm')}
                  >
                    {labels.clear}
                  </button>
                ) : null}
              </div>
            ) : null}
          </Command>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
