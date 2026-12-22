'use client';

import { Check, ChevronDown, Minus } from 'lucide-react';
import { Checkbox as RCheckbox, Switch as RSwitch } from 'radix-ui';
import { createContext, useContext, useId, type ComponentProps, type ReactNode } from 'react';
import { cn } from '../cn';
import { useUiLabels } from '../provider';

interface FieldContextValue {
  id: string;
  describedBy?: string;
  invalid: boolean;
  required: boolean;
}
const FieldContext = createContext<FieldContextValue | null>(null);

/** Conecta un control con la etiqueta, la ayuda y el error del `Field` que lo contiene. */
export function useFieldControl(id?: string) {
  const field = useContext(FieldContext);
  if (!field) return { id };
  return {
    id: id ?? field.id,
    'aria-describedby': field.describedBy,
    'aria-invalid': field.invalid || undefined,
    'aria-required': field.required || undefined,
  };
}

export function Field({
  label,
  hint,
  error,
  required = false,
  className,
  children,
  help,
}: {
  label: ReactNode;
  /** Ayuda contextual (?) junto a la etiqueta, fuera de ella. */
  help?: ReactNode;
  hint?: ReactNode;
  /** Reemplaza a la ayuda. */
  error?: ReactNode;
  required?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  const labels = useUiLabels();
  const message = error || hint;
  const messageId = `${id}-message`;
  return (
    <FieldContext.Provider
      value={{
        id,
        describedBy: message ? messageId : undefined,
        invalid: Boolean(error),
        required,
      }}
    >
      <div className={cn('flex min-w-0 flex-col gap-1', className)}>
        <div className="flex items-center gap-1">
          <label htmlFor={id} className="text-ink text-sm font-medium">
            {label}
            {required ? (
              <span className="text-danger" title={labels.required} aria-hidden>
                {' *'}
              </span>
            ) : null}
          </label>
          {help}
        </div>
        {children}
        {message ? (
          <p
            id={messageId}
            role={error ? 'alert' : undefined}
            className={cn('text-xs', error ? 'text-danger' : 'text-ink-3')}
          >
            {message}
          </p>
        ) : null}
      </div>
    </FieldContext.Provider>
  );
}

export const controlClass = cn(
  'border-line-control bg-surface text-ink w-full rounded-sm border text-sm',
  'transition-colors duration-120 disabled:cursor-not-allowed disabled:opacity-60',
  'aria-invalid:border-danger focus-visible:outline-offset-0',
);

export function Input({ className, id, ...props }: ComponentProps<'input'>) {
  return (
    <input
      {...useFieldControl(id)}
      className={cn(controlClass, 'h-8 px-2.5', className)}
      {...props}
    />
  );
}

export function Textarea({ className, id, rows = 3, ...props }: ComponentProps<'textarea'>) {
  return (
    <textarea
      rows={rows}
      {...useFieldControl(id)}
      className={cn(controlClass, 'px-2.5 py-1.5', className)}
      {...props}
    />
  );
}

/** Lista corta de opciones. Es un `select` nativo: teclado, lectores y móvil sin trabajo extra. */
export function Select({ className, id, children, ...props }: ComponentProps<'select'>) {
  return (
    <span className={cn('relative block min-w-0', className)}>
      <select
        {...useFieldControl(id)}
        className={cn(controlClass, 'h-8 appearance-none truncate pr-8 pl-2.5')}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        size={16}
        strokeWidth={1.5}
        aria-hidden
        className="text-ink-3 pointer-events-none absolute top-2 right-2"
      />
    </span>
  );
}

export function Checkbox({ className, id, ...props }: ComponentProps<typeof RCheckbox.Root>) {
  return (
    <RCheckbox.Root
      {...useFieldControl(id)}
      className={cn(
        'border-line-control bg-surface text-on-accent grid size-4 shrink-0 place-items-center rounded-[4px] border',
        'data-[state=checked]:border-accent data-[state=checked]:bg-accent',
        'data-[state=indeterminate]:border-accent data-[state=indeterminate]:bg-accent disabled:opacity-50',
        className,
      )}
      {...props}
    >
      <RCheckbox.Indicator>
        {props.checked === 'indeterminate' ? (
          <Minus size={12} strokeWidth={3} aria-hidden />
        ) : (
          <Check size={12} strokeWidth={3} aria-hidden />
        )}
      </RCheckbox.Indicator>
    </RCheckbox.Root>
  );
}

export function Switch({ className, id, ...props }: ComponentProps<typeof RSwitch.Root>) {
  return (
    <RSwitch.Root
      {...useFieldControl(id)}
      className={cn(
        'bg-line-control data-[state=checked]:bg-accent h-5 w-9 shrink-0 rounded-full p-0.5 transition-colors duration-120 disabled:opacity-50',
        className,
      )}
      {...props}
    >
      <RSwitch.Thumb className="bg-surface block size-4 rounded-full transition-transform duration-120 data-[state=checked]:translate-x-4" />
    </RSwitch.Root>
  );
}
