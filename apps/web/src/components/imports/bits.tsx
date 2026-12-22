'use client';

import { cn } from '@crm/ui';
import { useTranslations } from 'next-intl';

const STEPS = ['file', 'mapping', 'review', 'result'] as const;
export type Step = (typeof STEPS)[number];

/** Pasos del asistente; el actual se anuncia con `aria-current`. */
export function Steps({ current }: { current: Step }) {
  const t = useTranslations('exchange.import');
  return <StepList steps={STEPS} current={current} label={(s) => t(`steps.${s}`)} />;
}

/** Lista de pasos de un asistente. */
export function StepList<S extends string>({
  steps,
  current,
  label,
}: {
  steps: readonly S[];
  current: S;
  label: (step: S) => string;
}) {
  const at = steps.indexOf(current);
  return (
    <ol className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
      {steps.map((s, i) => (
        <li
          key={s}
          aria-current={i === at ? 'step' : undefined}
          className={cn('flex items-center gap-2', i === at ? 'font-medium' : 'text-ink-3')}
        >
          <span
            className={cn(
              'flex size-5 items-center justify-center rounded-full text-xs tabular-nums',
              i <= at ? 'bg-accent text-on-accent' : 'bg-muted',
            )}
          >
            {i + 1}
          </span>
          {label(s)}
        </li>
      ))}
    </ol>
  );
}

/** Barra de avance. Sin `value`, indeterminada. */
export function Progress({
  label,
  value,
  detail,
}: {
  label: string;
  value?: number;
  detail?: string;
}) {
  const percent = value === undefined ? undefined : Math.round(value * 100);
  return (
    <div className="flex flex-col gap-2 text-sm" aria-live="polite">
      <p className="font-medium">{label}</p>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="bg-muted h-2 overflow-hidden rounded-full"
      >
        <div
          className={cn(
            'bg-accent h-full rounded-full transition-[width] duration-200',
            percent === undefined && 'w-1/3 motion-safe:animate-pulse',
          )}
          style={percent === undefined ? undefined : { width: `${percent}%` }}
        />
      </div>
      {detail ? <p className="text-ink-3 tabular-nums">{detail}</p> : null}
    </div>
  );
}
