import { CircleAlert, CircleCheck, Info, TriangleAlert, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../cn';

// ── Insignias ──────────────────────────────────────────────────
export type Tone = 'neutral' | 'accent' | 'ok' | 'warn' | 'danger';
const TONE: Record<Tone, string> = {
  neutral: 'bg-muted text-ink-2',
  accent: 'bg-accent-subtle text-accent-ink',
  ok: 'bg-ok-subtle text-ok',
  warn: 'bg-warn-subtle text-warn',
  danger: 'bg-danger-subtle text-danger',
};

export const CATEGORY_COLORS = [
  'blue',
  'violet',
  'cyan',
  'teal',
  'olive',
  'orange',
  'pink',
  'gray',
] as const;
export type Category = (typeof CATEGORY_COLORS)[number];

const badgeClass =
  'inline-flex h-5 max-w-full items-center gap-1 rounded-sm px-1.5 text-xs font-medium whitespace-nowrap';

/** Estado con significado. Siempre lleva texto: el color solo no comunica. */
export function Badge({
  tone = 'neutral',
  icon: Icon,
  children,
}: {
  tone?: Tone;
  icon?: LucideIcon;
  children: ReactNode;
}) {
  return (
    <span className={cn(badgeClass, TONE[tone])}>
      {Icon ? <Icon size={12} aria-hidden /> : null}
      <span className="truncate">{children}</span>
    </span>
  );
}

export function CategoryDot({ color }: { color: Category }) {
  return (
    <span
      aria-hidden
      className="size-2 shrink-0 rounded-full"
      style={{ background: `var(--cat-${color})` }}
    />
  );
}

/** Etapas, etiquetas y valores de listas, con la paleta categórica. */
export function CategoryBadge({ color, children }: { color: Category; children: ReactNode }) {
  return (
    <span
      className={cn(badgeClass, 'text-ink')}
      style={{ background: `color-mix(in srgb, var(--cat-${color}) 18%, transparent)` }}
    >
      <CategoryDot color={color} />
      <span className="truncate">{children}</span>
    </span>
  );
}

// ── Avatares y chips ───────────────────────────────────────────
const hash = (text: string) => [...text].reduce((acc, c) => (acc * 31 + c.charCodeAt(0)) >>> 0, 7);

/** Iniciales con color derivado del nombre, o la foto de la plataforma. Decorativo. */
export function Avatar({
  name,
  src,
  size = 24,
}: {
  name: string;
  src?: string | null;
  size?: number;
}) {
  const color = CATEGORY_COLORS[hash(name) % CATEGORY_COLORS.length];
  const initials = name
    .trim()
    .split(/\s+/)
    .map((w) => w[0] ?? '')
    .filter((_, i, all) => i === 0 || i === all.length - 1)
    .join('')
    .toUpperCase();
  return (
    <span
      aria-hidden
      className="text-ink inline-grid shrink-0 place-items-center overflow-hidden rounded-full font-semibold"
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.4),
        background: `color-mix(in srgb, var(--cat-${color}) 28%, var(--surface))`,
      }}
    >
      {src ? (
        <img src={src} alt="" className="size-full object-cover" referrerPolicy="no-referrer" />
      ) : (
        initials
      )}
    </span>
  );
}

export function UserChip({
  name,
  src,
  detail,
}: {
  name: string;
  src?: string | null;
  detail?: ReactNode;
}) {
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-2">
      <Avatar name={name} src={src} size={detail ? 28 : 20} />
      <span className="min-w-0">
        <span className="block truncate">{name}</span>
        {detail ? <span className="text-ink-3 block truncate text-xs">{detail}</span> : null}
      </span>
    </span>
  );
}

// ── Avisos de página ───────────────────────────────────────────
const BANNER = {
  info: { icon: Info, className: 'bg-accent-subtle text-accent-ink' },
  ok: { icon: CircleCheck, className: 'bg-ok-subtle text-ok' },
  warn: { icon: TriangleAlert, className: 'bg-warn-subtle text-warn' },
  danger: { icon: CircleAlert, className: 'bg-danger-subtle text-danger' },
} as const;

export function Banner({
  tone = 'info',
  action,
  children,
}: {
  tone?: keyof typeof BANNER;
  action?: ReactNode;
  children: ReactNode;
}) {
  const { icon: Icon, className } = BANNER[tone];
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md px-3 py-2', className)}
    >
      <Icon size={16} strokeWidth={1.5} aria-hidden className="shrink-0" />
      <div className="text-ink min-w-0 flex-1 text-sm">{children}</div>
      {action}
    </div>
  );
}

// ── Estados vacíos, esqueletos y tarjetas ──────────────────────
export function EmptyState({
  icon: Icon,
  title,
  description,
  actions,
}: {
  icon: LucideIcon;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-4 py-12 text-center">
      <Icon size={32} strokeWidth={1.25} aria-hidden className="text-ink-3" />
      <h2 className="text-md mt-3 font-semibold">{title}</h2>
      {description ? <p className="text-ink-2 mt-1 max-w-110 text-sm">{description}</p> : null}
      {actions ? <div className="mt-4 flex flex-wrap justify-center gap-2">{actions}</div> : null}
    </div>
  );
}

/** Aparece recién a los 300 ms para evitar parpadeos. Decorativo: el contenedor anuncia la carga. */
export function Skeleton({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'bg-muted block h-4 animate-[fade_200ms_300ms_backwards] rounded-sm',
        className,
      )}
    />
  );
}

export function Card({
  title,
  description,
  action,
  footer,
  className,
  children,
}: {
  title?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  footer?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <section className={cn('border-line-strong bg-surface rounded-md border', className)}>
      {title ? (
        <header className="flex items-start gap-3 px-4 pt-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-md font-semibold">{title}</h2>
            {description ? <p className="text-ink-2 text-sm">{description}</p> : null}
          </div>
          {action}
        </header>
      ) : null}
      {children ? <div className="p-4">{children}</div> : null}
      {footer ? (
        <footer className="border-line flex flex-wrap justify-end gap-2 border-t px-4 py-3">
          {footer}
        </footer>
      ) : null}
    </section>
  );
}

/** Encabezado de página: título, contexto y una sola acción primaria, a la derecha. */
export function PageHeader({
  title,
  description,
  breadcrumbs,
  actions,
  help,
}: {
  title: ReactNode;
  description?: ReactNode;
  breadcrumbs?: ReactNode;
  actions?: ReactNode;
  /** Botón de ayuda contextual (?) junto al título. */
  help?: ReactNode;
}) {
  return (
    <header className="mb-4 flex flex-wrap items-start gap-x-4 gap-y-2">
      <div className="min-w-0 flex-1 basis-64">
        {breadcrumbs}
        <div className="flex items-center gap-1">
          <h1 className="text-lg font-semibold">{title}</h1>
          {help}
        </div>
        {description ? <p className="text-ink-2 text-sm">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </header>
  );
}

export function Breadcrumbs({ label, items }: { label: string; items: ReactNode[] }) {
  return (
    <nav aria-label={label} className="text-ink-3 text-xs">
      <ol className="flex flex-wrap items-center gap-1">
        {items.map((item, i) => (
          <li key={i} className="[a]:hover:text-ink flex items-center gap-1">
            {i > 0 ? <span aria-hidden>{'›'}</span> : null}
            {item}
          </li>
        ))}
      </ol>
    </nav>
  );
}
