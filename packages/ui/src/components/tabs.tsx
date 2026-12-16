'use client';

import type { LucideIcon } from 'lucide-react';
import { Tabs as RTabs, ToggleGroup } from 'radix-ui';
import type { ReactNode } from 'react';
import { cn } from '../cn';

export interface TabItem {
  value: string;
  label: ReactNode;
  content: ReactNode;
  /** Sólo por debajo de 1024 px. */
  compactOnly?: boolean;
}

/** Pestañas de página o de ficha. Para cambiar de ruta se usan enlaces con `navTabClass`. */
export function Tabs({
  label,
  items,
  value,
  onChange,
}: {
  label: string;
  items: TabItem[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <RTabs.Root value={value} onValueChange={onChange}>
      <RTabs.List
        aria-label={label}
        className="border-line flex gap-4 overflow-x-auto overflow-y-hidden border-b"
      >
        {items.map((t) => (
          <RTabs.Trigger
            key={t.value}
            value={t.value}
            className={cn(
              'text-ink-2 hover:text-ink data-[state=active]:border-accent data-[state=active]:text-ink h-9 border-b-2 border-transparent text-sm font-medium whitespace-nowrap focus-visible:-outline-offset-2',
              t.compactOnly && 'lg:hidden',
            )}
          >
            {t.label}
          </RTabs.Trigger>
        ))}
      </RTabs.List>
      {items.map((t) => (
        <RTabs.Content key={t.value} value={t.value} className="pt-4">
          {t.content}
        </RTabs.Content>
      ))}
    </RTabs.Root>
  );
}

/** Selector de vista (tabla / Kanban) o de filtro rápido: una opción siempre activa. */
export function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string; icon?: LucideIcon }[];
}) {
  return (
    <ToggleGroup.Root
      type="single"
      aria-label={label}
      value={value}
      onValueChange={(v) => v && onChange(v as T)}
      className="bg-muted inline-flex max-w-full overflow-x-auto rounded-sm p-0.5"
    >
      {options.map(({ value: v, label: text, icon: Icon }) => (
        <ToggleGroup.Item
          key={v}
          value={v}
          className="text-ink-2 data-[state=on]:bg-selected data-[state=on]:text-ink data-[state=on]:shadow-xs inline-flex h-7 items-center gap-1.5 rounded-[4px] px-2.5 text-sm font-medium whitespace-nowrap focus-visible:-outline-offset-2"
        >
          {Icon ? <Icon size={16} strokeWidth={1.5} aria-hidden /> : null}
          {text}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}
