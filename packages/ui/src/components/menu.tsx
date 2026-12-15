'use client';

import { Check, type LucideIcon } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import type { ReactNode } from 'react';
import { cn } from '../cn';

const itemClass =
  'flex min-h-8 w-full items-center gap-2 rounded-sm px-2 py-1 text-sm outline-none select-none data-[highlighted]:bg-raised-hover data-[disabled]:opacity-50';

/** Menú de acciones. Las peligrosas van al final, separadas. */
export function Menu({
  trigger,
  align = 'end',
  className,
  open,
  onOpenChange,
  children,
}: {
  trigger: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  align?: 'start' | 'center' | 'end';
  className?: string;
  children: ReactNode;
}) {
  return (
    <DropdownMenu.Root open={open} onOpenChange={onOpenChange}>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align={align}
          sideOffset={4}
          collisionPadding={8}
          className={cn(
            'border-line-strong bg-raised shadow-menu animate-pop z-50 min-w-52 rounded-md border p-1',
            className,
          )}
        >
          {children}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function MenuItem({
  icon: Icon,
  shortcut,
  danger,
  disabled,
  onSelect,
  asChild,
  children,
}: {
  icon?: LucideIcon;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  onSelect?: (event: Event) => void;
  /** Para enlaces: el hijo recibe las clases y el rol. */
  asChild?: boolean;
  children: ReactNode;
}) {
  return (
    <DropdownMenu.Item
      asChild={asChild}
      disabled={disabled}
      onSelect={onSelect}
      className={cn(itemClass, danger && 'text-danger')}
    >
      {asChild ? (
        children
      ) : (
        <>
          {Icon ? <Icon size={16} strokeWidth={1.5} aria-hidden /> : null}
          <span className="flex-1">{children}</span>
          {shortcut ? <Kbd>{shortcut}</Kbd> : null}
        </>
      )}
    </DropdownMenu.Item>
  );
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return (
    <DropdownMenu.Label className="text-ink-3 px-2 py-1 text-xs font-medium">
      {children}
    </DropdownMenu.Label>
  );
}

export const MenuSeparator = () => (
  <DropdownMenu.Separator className="bg-line-strong mx-1 my-1 h-px" />
);

export function MenuRadioGroup<T extends string>({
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
    <DropdownMenu.RadioGroup
      aria-label={label}
      value={value}
      onValueChange={(v) => onChange(v as T)}
    >
      <MenuLabel>{label}</MenuLabel>
      {options.map(({ value: v, label: text, icon: Icon }) => (
        <DropdownMenu.RadioItem
          key={v}
          value={v}
          className={itemClass}
          onSelect={(e) => e.preventDefault()}
        >
          {Icon ? <Icon size={16} strokeWidth={1.5} aria-hidden /> : null}
          <span className="flex-1">{text}</span>
          <DropdownMenu.ItemIndicator>
            <Check size={14} aria-hidden />
          </DropdownMenu.ItemIndicator>
        </DropdownMenu.RadioItem>
      ))}
    </DropdownMenu.RadioGroup>
  );
}

export function MenuCheckItem({
  checked,
  onChange,
  disabled,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <DropdownMenu.CheckboxItem
      checked={checked}
      disabled={disabled}
      onCheckedChange={onChange}
      onSelect={(e) => e.preventDefault()}
      className={itemClass}
    >
      <span className="flex-1">{children}</span>
      <DropdownMenu.ItemIndicator>
        <Check size={14} aria-hidden />
      </DropdownMenu.ItemIndicator>
    </DropdownMenu.CheckboxItem>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="border-line-strong text-ink-3 rounded-[4px] border px-1 font-sans text-xs">
      {children}
    </kbd>
  );
}
