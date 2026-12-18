'use client';

import type { Forecast } from '@crm/contracts';
import { Banner, PageHeader, Segmented, Select, Skeleton } from '@crm/ui';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { LoadError } from '@/components/load-error';
import { api } from '@/lib/client-api';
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
                    {row.cells.map((cell, i) => (
                      <td key={i} className="py-2 pr-3 text-right tabular-nums">
                        {money(cell[metric])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="font-semibold">
                  <th scope="row" className="py-2 pr-3 text-left">
                    {t('total')}
                  </th>
                  {data.totals.map((cell, i) => (
                    <td key={i} className="py-2 pr-3 text-right tabular-nums">
                      {money(cell[metric])}
                    </td>
                  ))}
                </tr>
              </tfoot>
            </table>
          </div>
          {metric === 'commit' || metric === 'pipeline' ? (
            <p className="text-ink-3 text-xs">{t('pastNote')}</p>
          ) : null}
        </>
      )}
    </div>
  );
}
