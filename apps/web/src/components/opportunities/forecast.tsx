'use client';

import type { Forecast, ReportSeries } from '@crm/contracts';
import {
  Banner,
  Button,
  Card,
  Dialog,
  Field,
  Input,
  PageHeader,
  Segmented,
  Select,
  Skeleton,
  Textarea,
  toast,
} from '@crm/ui';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { LoadError } from '@/components/load-error';
import { BarChart } from '@/components/reports/bits';
import { api } from '@/lib/client-api';
import {
  useAdjustForecast,
  useForecastAdjustments,
  useForecastHistory,
  type ForecastCellRef,
} from '@/lib/goals';
import { useErrors } from '@/lib/use-errors';
import { usePipelines } from '@/lib/opportunities';
import { useFormat } from '@/lib/use-format';
import { useLabel } from '@/lib/use-label';
import { DEAL_TYPES } from './bits';

const METRICS = ['won', 'commit', 'weighted', 'pipeline'] as const;
type Metric = (typeof METRICS)[number];

/**
 * Pronóstico (D10): ganado (K04), comprometido (K16), ponderado (K17) y pipeline, por mes o
 * trimestre y por responsable o equipo. Cada métrica dice qué suma: no se mezclan definiciones.
 */
export function ForecastPage() {
  const t = useTranslations('opportunities.forecast');
  const tt = useTranslations('opportunities');
  const label = useLabel();
  const format = useFormat();
  const pipelines = usePipelines().filter((p) => !p.isArchived);
  const [periodType, setPeriodType] = useState<'month' | 'quarter'>('month');
  const [groupBy, setGroupBy] = useState<'owner' | 'team'>('owner');
  const [pipelineId, setPipelineId] = useState('');
  const [dealType, setDealType] = useState('');
  const [metric, setMetric] = useState<Metric>('weighted');
  const params = new URLSearchParams({
    periodType,
    groupBy,
    periods: periodType === 'month' ? '3' : '2',
    ...(pipelineId ? { pipelineId } : {}),
    ...(dealType ? { dealType } : {}),
  });
  const forecast = useQuery({
    queryKey: ['opportunities', 'forecast', params.toString()],
    queryFn: () => api<Forecast>(`opportunities/forecast?${params.toString()}`),
    placeholderData: (previous) => previous,
  });
  const data = forecast.data;
  const money = (value: string | null) =>
    value === null ? '—' : format.money(value, data?.baseCurrency ?? null);
  const [adjusting, setAdjusting] = useState<
    (ForecastCellRef & { name: string; weighted: string; adjusted: string | null }) | null
  >(null);
  /** Brecha contra la meta: lo ajustado si hay ajuste, si no el ponderado (K17). */
  const gap = (cell: Forecast['totals'][number]) =>
    cell.target === null
      ? null
      : (Number(cell.target) - Number(cell.adjusted?.amount ?? cell.weighted)).toFixed(2);

  return (
    <div className="flex flex-col gap-4">
      <Link
        href="/opportunities"
        className="text-ink-2 hover:text-ink inline-flex items-center gap-1 text-sm"
      >
        <ArrowLeft size={14} aria-hidden />
        {tt('backToList')}
      </Link>
      <PageHeader title={t('title')} description={t('description')} />
      <div className="flex flex-wrap items-center gap-3">
        <Segmented
          label={t('periodType')}
          value={periodType}
          onChange={setPeriodType}
          options={[
            { value: 'month', label: t('month') },
            { value: 'quarter', label: t('quarter') },
          ]}
        />
        <Segmented
          label={t('groupBy')}
          value={groupBy}
          onChange={setGroupBy}
          options={[
            { value: 'owner', label: t('byOwner') },
            { value: 'team', label: t('byTeam') },
          ]}
        />
        <Select
          aria-label={tt('fields.pipeline')}
          className="w-auto"
          value={pipelineId}
          onChange={(e) => setPipelineId(e.target.value)}
        >
          <option value="">{tt('allPipelines')}</option>
          {pipelines.map((p) => (
            <option key={p.id} value={p.id}>
              {label(p.name)}
            </option>
          ))}
        </Select>
        <Select
          aria-label={tt('fields.dealType')}
          className="w-auto"
          value={dealType}
          onChange={(e) => setDealType(e.target.value)}
        >
          <option value="">{t('allDealTypes')}</option>
          {DEAL_TYPES.map((d) => (
            <option key={d} value={d}>
              {tt(`dealTypes.${d}`)}
            </option>
          ))}
        </Select>
      </div>
      <div className="flex flex-col gap-1">
        <Segmented
          label={t('metric')}
          value={metric}
          onChange={setMetric}
          options={METRICS.map((m) => ({ value: m, label: t(`metrics.${m}`) }))}
        />
        <p className="text-ink-2 text-sm">{t(`definitions.${metric}`)}</p>
      </div>

      {forecast.error && !data ? (
        <LoadError error={forecast.error} retry={forecast.refetch} />
      ) : !data ? (
        <Skeleton className="h-48" />
      ) : (
        <>
          {data.staleRate ? <Banner tone="warn">{tt('staleRate')}</Banner> : null}
          {data.excluded.withoutDate +
            data.excluded.withoutAmount +
            data.excluded.withoutRate +
            data.excluded.overdue >
          0 ? (
            <Banner tone="info">
              {t('excluded', {
                withoutDate: data.excluded.withoutDate,
                withoutAmount: data.excluded.withoutAmount,
                withoutRate: data.excluded.withoutRate,
                overdue: data.excluded.overdue,
              })}
            </Banner>
          ) : null}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <caption className="sr-only">
                {t('caption', { metric: t(`metrics.${metric}`) })}
              </caption>
              <thead>
                <tr className="text-ink-2 border-line border-b text-left">
                  <th scope="col" className="py-2 pr-3 font-medium">
                    {groupBy === 'owner' ? t('byOwner') : t('byTeam')}
                  </th>
                  {data.periods.map((p) => (
                    <th key={p.start} scope="col" className="py-2 pr-3 text-right font-medium">
                      {periodType === 'month'
                        ? format.monthYear(p.start)
                        : t('quarterLabel', {
                            year: p.label.slice(0, 4),
                            quarter: p.label.slice(-1),
                          })}
                      {p.isPast ? (
                        <span className="text-ink-3 block text-xs font-normal">{t('past')}</span>
                      ) : null}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.rows.length === 0 ? (
                  <tr>
                    <td colSpan={data.periods.length + 1} className="text-ink-2 py-6 text-center">
                      {t('empty')}
                    </td>
                  </tr>
                ) : null}
                {data.rows.map((row) => (
                  <tr key={row.group?.id ?? 'none'} className="border-line border-b">
                    <th scope="row" className="py-2 pr-3 text-left font-medium">
                      {row.group ? row.group.name : t('noTeam')}
                      {row.group && !row.group.active ? (
                        <span className="text-ink-3 ml-1 text-xs font-normal">{t('inactive')}</span>
                      ) : null}
                    </th>
                    {row.cells.map((cell, i) => {
                      const period = data.periods[i]!;
                      const editable = row.canAdjust && !period.isPast && !pipelineId && !dealType;
                      return (
                        <td key={i} className="py-2 pr-3 text-right align-top tabular-nums">
                          {editable ? (
                            <button
                              type="button"
                              className="hover:underline"
                              aria-label={t('adjustCell', { name: row.group?.name ?? '' })}
                              onClick={() =>
                                setAdjusting({
                                  periodType,
                                  periodStart: period.start,
                                  groupBy,
                                  groupId: row.group!.id,
                                  name: row.group!.name,
                                  weighted: cell.weighted,
                                  adjusted: cell.adjusted?.amount ?? null,
                                })
                              }
                            >
                              {money(cell[metric])}
                            </button>
                          ) : (
                            money(cell[metric])
                          )}
                          <CellNotes cell={cell} money={money} gap={gap(cell)} />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="font-semibold">
                  <th scope="row" className="py-2 pr-3 text-left">
                    {t('total')}
                  </th>
                  {data.totals.map((cell, i) => (
                    <td key={i} className="py-2 pr-3 text-right align-top tabular-nums">
                      {money(cell[metric])}
                      <CellNotes cell={cell} money={money} gap={gap(cell)} />
                    </td>
                  ))}
                </tr>
              </tfoot>
            </table>
          </div>
          {metric === 'commit' || metric === 'pipeline' ? (
            <p className="text-ink-3 text-xs">{t('pastNote')}</p>
          ) : null}
          <p className="text-ink-3 text-xs">{t('adjustNote')}</p>
          {data.periods[0] && !data.periods[0].isPast ? (
            <History
              periodType={periodType}
              periodStart={data.periods[0].start}
              pipelineId={pipelineId}
              dealType={dealType}
              money={money}
              currency={data.baseCurrency}
            />
          ) : null}
        </>
      )}
      {adjusting ? (
        <AdjustDialog cell={adjusting} money={money} onClose={() => setAdjusting(null)} />
      ) : null}
    </div>
  );
}

function CellNotes({
  cell,
  money,
  gap,
}: {
  cell: Forecast['totals'][number];
  money: (v: string | null) => string;
  gap: string | null;
}) {
  const t = useTranslations('opportunities.forecast');
  return (
    <>
      {cell.adjusted ? (
        <span className="text-accent-ink block text-xs" title={cell.adjusted.comment}>
          {t('adjusted', { amount: money(cell.adjusted.amount) })}
        </span>
      ) : null}
      {cell.target !== null ? (
        <span className="text-ink-3 block text-xs">
          {t('targetGap', { target: money(cell.target), gap: money(gap) })}
        </span>
      ) : null}
    </>
  );
}

/** D10: el ajuste no pisa lo calculado; queda con su comentario en el historial. */
function AdjustDialog({
  cell,
  money,
  onClose,
}: {
  cell: ForecastCellRef & { name: string; weighted: string; adjusted: string | null };
  money: (v: string | null) => string;
  onClose: () => void;
}) {
  const t = useTranslations('opportunities.forecast');
  const common = useTranslations('common');
  const format = useFormat();
  const adjust = useAdjustForecast();
  const history = useForecastAdjustments(cell);
  const { showError } = useErrors();
  const [amount, setAmount] = useState(cell.adjusted ?? '');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async (value: string | null) => {
    setBusy(true);
    try {
      const { name: _n, weighted: _w, adjusted: _a, ...ref } = cell;
      await adjust({ ...ref, amount: value, comment });
      toast({ title: t('adjustSaved') });
      onClose();
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('adjustTitle', { name: cell.name })}
      description={t('adjustHint', { weighted: money(cell.weighted) })}
      footer={
        <>
          {cell.adjusted ? (
            <Button
              variant="tertiary"
              disabled={!comment.trim()}
              loading={busy}
              onClick={() => void send(null)}
            >
              {t('removeAdjust')}
            </Button>
          ) : null}
          <Button onClick={onClose}>{common('cancel')}</Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!amount.trim() || !comment.trim()}
            onClick={() => void send(amount.trim())}
          >
            {common('save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={t('adjustAmount')} required>
          <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label={t('adjustComment')} required>
          <Textarea value={comment} maxLength={500} onChange={(e) => setComment(e.target.value)} />
        </Field>
        {(history.data ?? []).length > 0 ? (
          <div>
            <p className="text-sm font-medium">{t('adjustHistory')}</p>
            <ul className="divide-line divide-y text-xs">
              {(history.data ?? []).map((h) => (
                <li key={h.id} className="py-1.5">
                  <span className="font-medium">
                    {h.amount === null ? t('removed') : money(h.amount)}
                  </span>
                  {' · '}
                  {h.by.name} · {format.date(h.at)}
                  <p className="text-ink-2">{h.comment}</p>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}

/** Evolución diaria del pronóstico del período en curso (snapshots) contra la meta. */
function History({
  periodType,
  periodStart,
  pipelineId,
  dealType,
  money,
  currency,
}: {
  periodType: 'month' | 'quarter';
  periodStart: string;
  pipelineId: string;
  dealType: string;
  money: (v: string | null) => string;
  currency: string | null;
}) {
  const t = useTranslations('opportunities.forecast');
  const history = useForecastHistory({
    periodType,
    periodStart,
    ...(pipelineId ? { pipelineId } : {}),
    ...(dealType ? { dealType } : {}),
  });
  const data = history.data;
  if (!data || data.days.length === 0) return null;
  const chart: ReportSeries = {
    id: 'forecastHistory',
    unit: 'amount',
    buckets: data.days.map((d) => ({ from: d.day, to: d.day })),
    series: (['won', 'commit', 'weighted'] as const).map((k) => ({
      id: k,
      label: t(`metrics.${k}`),
      values: data.days.map((d) => Number(d[k])),
    })),
  };
  return (
    <Card title={t('historyTitle')}>
      {data.target ? (
        <p className="text-ink-2 mb-2 text-sm">
          {t('historyTarget', { target: money(data.target) })}
        </p>
      ) : null}
      <BarChart chart={chart} currency={currency} title={t('historyTitle')} />
    </Card>
  );
}
