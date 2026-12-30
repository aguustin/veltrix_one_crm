'use client';

import type { OpportunityRow, OpportunityTotals } from '@crm/contracts';
import { Badge, CategoryBadge, Tip, type Category } from '@crm/ui';
import { CalendarX2, Hourglass, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useSession } from '@/components/session';
import { useStageOf } from '@/lib/opportunities';
import { useFormat } from '@/lib/use-format';
import { useLabel } from '@/lib/use-label';
import { RiskBadge } from '@/components/intelligence/bits';

const DAY_MS = 24 * 60 * 60 * 1000;

export const DEAL_TYPES = ['new_business', 'renewal', 'upsell', 'cross_sell'] as const;

/** Fecha de hoy (AAAA-MM-DD) en la zona de quien usa el CRM. */
export const todayIso = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};

export const daysInStage = (o: Pick<OpportunityRow, 'stageEnteredAt'>, now = Date.now()) =>
  Math.max(0, Math.floor((now - new Date(o.stageEnteredAt).getTime()) / DAY_MS));

export function StageBadge({ stageId }: { stageId: string }) {
  const label = useLabel();
  const stage = useStageOf()(stageId);
  if (!stage) return null;
  if (stage.category !== 'open')
    return <Badge tone={stage.category === 'won' ? 'ok' : 'danger'}>{label(stage.name)}</Badge>;
  return (
    <CategoryBadge color={(stage.color ?? 'gray') as Category}>{label(stage.name)}</CategoryBadge>
  );
}

/** Ganada / Perdida / Abierta. */
export function StatusBadge({ status }: { status: OpportunityRow['status'] }) {
  const t = useTranslations('opportunities.statuses');
  return (
    <Badge tone={status === 'won' ? 'ok' : status === 'lost' ? 'danger' : 'neutral'}>
      {t(status)}
    </Badge>
  );
}

/** Importe en su moneda; avisa si no se puede pasar a la moneda base o la tasa es vieja. */
export function Amount({
  row,
}: {
  row: Pick<OpportunityRow, 'amount' | 'currency' | 'amountBase'>;
}) {
  const t = useTranslations('opportunities');
  const format = useFormat();
  if (row.amount === null) return <span className="text-ink-3">{t('noAmount')}</span>;
  const warning = row.amountBase.missingRate
    ? t('missingRate', { currency: row.currency ?? '' })
    : row.amountBase.staleRate
      ? t('staleRate')
      : null;
  return (
    <span className="inline-flex items-center gap-1 tabular-nums">
      {format.money(row.amount, row.currency)}
      {warning ? (
        <Tip label={warning}>
          <span className="text-warn inline-flex" tabIndex={0} aria-label={warning}>
            <TriangleAlert size={14} aria-hidden />
          </span>
        </Tip>
      ) : null}
    </span>
  );
}

/** Sumas de una columna o etapa, en moneda base. */
export function TotalsLine({ totals }: { totals: OpportunityTotals }) {
  const t = useTranslations('opportunities');
  const format = useFormat();
  const { me } = useSession();
  const base = me.organization.baseCurrency;
  const pending = totals.withoutAmount + totals.withoutRate;
  return (
    <span className="text-ink-2 flex flex-wrap gap-x-2 text-xs tabular-nums">
      <span>{format.money(totals.amountBase, base, true)}</span>
      <span>{t('weightedShort', { value: format.money(totals.weightedBase, base, true) })}</span>
      {pending > 0 ? (
        <Tip
          label={t('notSummed', {
            withoutAmount: totals.withoutAmount,
            withoutRate: totals.withoutRate,
          })}
        >
          <span className="text-warn" tabIndex={0}>
            {t('notSummedShort', { count: pending })}
          </span>
        </Tip>
      ) : null}
    </span>
  );
}

/** Estancada (V01) y sin próxima actividad (V02). */
export function Signals({
  row,
}: {
  row: Pick<OpportunityRow, 'status' | 'isStalled' | 'stageEnteredAt' | 'nextActivityAt' | 'risk'>;
}) {
  const t = useTranslations('opportunities');
  if (row.status !== 'open') return null;
  return (
    <>
      <RiskBadge risk={row.risk} />
      {row.isStalled ? (
        <Badge tone="warn" icon={Hourglass}>
          {t('stalled', { days: daysInStage(row) })}
        </Badge>
      ) : null}
      {row.nextActivityAt ? null : (
        <Badge tone="neutral" icon={CalendarX2}>
          {t('noNextActivity')}
        </Badge>
      )}
    </>
  );
}
