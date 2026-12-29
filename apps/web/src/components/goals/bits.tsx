'use client';

import type { Goal, GoalStatus } from '@crm/contracts';
import { Badge, cn } from '@crm/ui';
import { useTranslations } from 'next-intl';
import { useMetricFormat } from '@/lib/reports';
import { useFormat } from '@/lib/use-format';

const TONE = { achieved: 'ok', on_track: 'accent', at_risk: 'warn' } as const;

export function GoalStatusBadge({ goal }: { goal: Pick<Goal, 'status' | 'upcoming'> }) {
  const t = useTranslations('goals');
  if (goal.upcoming) return <Badge>{t('status.upcoming')}</Badge>;
  if (!goal.status) return <Badge>{t('status.unknown')}</Badge>;
  return <Badge tone={TONE[goal.status as GoalStatus]}>{t(`status.${goal.status}`)}</Badge>;
}

/** Avance contra la meta, con la marca de lo esperado a la fecha (docs/ux-ui.md §7.10). */
export function ProgressBar({ goal }: { goal: Goal }) {
  const t = useTranslations('goals');
  const target = goal.targetBase ?? 0;
  const pct = (v: number | null) =>
    target > 0 && v !== null ? Math.max(0, Math.min(100, (v / target) * 100)) : 0;
  const actual = pct(goal.actual);
  const expected = pct(goal.expected);
  return (
    <div
      role="img"
      aria-label={t('progressLabel', {
        progress: Math.round((goal.progress ?? 0) * 100),
        expected: Math.round(expected),
      })}
      className="bg-muted relative h-2 w-full min-w-24 overflow-hidden rounded-full"
    >
      <div
        className={cn(
          'absolute inset-y-0 left-0 rounded-full',
          goal.status === 'achieved'
            ? 'bg-ok'
            : goal.status === 'at_risk'
              ? 'bg-warn'
              : 'bg-accent',
        )}
        style={{ width: `${actual}%` }}
      />
      {!goal.upcoming ? (
        <div className="bg-ink absolute inset-y-0 w-0.5" style={{ left: `${expected}%` }} />
      ) : null}
    </div>
  );
}

/** Valor del objetivo en su unidad: importes en la moneda base. */
export function useGoalValue(baseCurrency: string | null) {
  const metric = useMetricFormat(baseCurrency);
  return (goal: Pick<Goal, 'unit'>, value: number | null) =>
    metric(goal.unit === 'amount' ? 'amount' : 'count', value);
}

export function usePeriodLabel() {
  const t = useTranslations('goals');
  const format = useFormat();
  return (goal: Pick<Goal, 'periodType' | 'periodStart' | 'periodEnd'>) =>
    goal.periodType === 'month'
      ? format.monthYear(goal.periodStart)
      : t('periodRange', { from: format.date(goal.periodStart), to: format.date(goal.periodEnd) });
}
