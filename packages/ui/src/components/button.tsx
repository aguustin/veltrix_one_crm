import { LoaderCircle, type LucideIcon } from 'lucide-react';
import type { ComponentProps } from 'react';
import { cn } from '../cn';
import { Tip } from './tooltip';

export type ButtonVariant = 'primary' | 'secondary' | 'tertiary' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

const VARIANT: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-on-accent hover:bg-accent-hover',
  secondary: 'border border-line-strong bg-surface text-ink hover:bg-muted',
  tertiary: 'text-ink-2 hover:bg-muted hover:text-ink',
  danger: 'bg-danger text-on-danger hover:bg-danger-hover',
};
const SIZE: Record<ButtonSize, string> = {
  sm: 'h-7 px-2 text-sm gap-1.5',
  md: 'h-8 px-3 text-sm gap-1.5',
  lg: 'h-9 px-4 text-base gap-2',
};

/** Clases de botón, para enlaces que se ven como botones. */
export const buttonClass = (variant: ButtonVariant = 'secondary', size: ButtonSize = 'md') =>
  cn(
    'inline-flex shrink-0 items-center justify-center rounded-sm font-medium whitespace-nowrap',
    'transition-colors duration-120 disabled:cursor-not-allowed disabled:opacity-50',
    VARIANT[variant],
    SIZE[size],
  );

export interface ButtonProps extends ComponentProps<'button'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: LucideIcon;
  /** Deshabilita y muestra progreso sin cambiar el ancho. */
  loading?: boolean;
}

export function Button({
  variant,
  size,
  icon: Icon,
  loading = false,
  disabled,
  className,
  children,
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(buttonClass(variant, size), 'relative', className)}
      {...props}
    >
      {loading ? (
        <span className="absolute inset-0 grid place-items-center">
          <LoaderCircle size={16} strokeWidth={1.5} className="animate-spin" aria-hidden />
        </span>
      ) : null}
      <span className={cn('inline-flex items-center gap-[inherit]', loading && 'opacity-0')}>
        {Icon ? <Icon size={16} strokeWidth={1.5} aria-hidden /> : null}
        {children}
      </span>
    </button>
  );
}

export interface IconButtonProps extends Omit<ComponentProps<'button'>, 'children'> {
  icon: LucideIcon;
  /** Nombre accesible; también se muestra como ayuda emergente. */
  label: string;
  variant?: 'tertiary' | 'secondary' | 'primary';
  size?: ButtonSize;
  iconSize?: number;
  tooltip?: boolean;
}

export function IconButton({
  icon: Icon,
  label,
  variant = 'tertiary',
  size = 'md',
  iconSize = 16,
  tooltip = true,
  className,
  type = 'button',
  ...props
}: IconButtonProps) {
  const button = (
    <button
      type={type}
      aria-label={label}
      className={cn(buttonClass(variant, size), 'aspect-square px-0', className)}
      {...props}
    >
      <Icon size={iconSize} strokeWidth={1.5} aria-hidden />
    </button>
  );
  return tooltip ? <Tip label={label}>{button}</Tip> : button;
}
