'use client';

import type { FilterCondition, PipelineDto, PipelineSummary } from '@crm/contracts';
import { Field, Input, Skeleton } from '@crm/ui';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { LoadError } from '@/components/load-error';
import { api } from '@/lib/client-api';
import { openStages } from '@/lib/opportunities';
import { useFormat } from '@/lib/use-format';
import { useLabel } from '@/lib/use-label';
import { todayIso, TotalsLine } from './bits';

const DAY_SECONDS = 24 * 60 * 60;

const daysAgo = (days: number) => {
  const d = new Date(`${todayIso()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
};

/**
 * Vista Pipeline: lo abierto hoy en cada etapa (K01–K03) y, para el período elegido, cuántas
 * entraron y avanzaron (K15) y cuánto tiempo estuvieron (K14).
 */
export function PipelineView({
  pipeline,
  q,
  filters,
}: {
  pipeline: PipelineDto;
  q: string;
  filters: FilterCondition[];
}) {
  const t = useTranslations('opportunities.summary');
  const label = useLabel();
  const format = useFormat();
  const [from, setFrom] = useState(daysAgo(90));
  const [to, setTo] = useState(todayIso());
  const body = { pipelineId: pipeline.id, from, to, filters, ...(q ? { q } : {}) };
  const summary = useQuery({
    queryKey: ['opportunities', 'summary', body],
    queryFn: () => api<PipelineSummary>('opportunities/pipeline-summary', { method: 'POST', body }),
    enabled: from <= to,
    placeholderData: (previous) => previous,
  });
  const days = (seconds: number | null) =>
    seconds === null
      ? '—'
      : t('days', { value: format.number(Math.round((seconds / DAY_SECONDS) * 10) / 10) });
  const stages = openStages(pipeline);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t('from')}>
          <Input type="date" max={to} value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label={t('to')}>
          <Input type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <p className="text-ink-2 max-w-prose pb-1 text-sm">{t('periodHint')}</p>
      </div>
      {summary.error && !summary.data ? (
        <LoadError error={summary.error} retry={summary.refetch} />
      ) : !summary.data ? (
        <Skeleton className="h-48" />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <caption className="sr-only">{t('caption')}</caption>
            <thead>
              <tr className="text-ink-2 border-line border-b text-left">
                <th scope="col" className="py-2 pr-3 font-medium">
                  {t('stage')}
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  {t('openToday')}
                </th>
                <th scope="col" className="py-2 pr-3 text-right font-medium">
                  {t('entered')}
                </th>
                <th scope="col" className="py-2 pr-3 text-right font-medium">
                  {t('advanced')}
                </th>
                <th scope="col" className="py-2 pr-3 text-right font-medium">
                  {t('median')}
                </th>
                <th scope="col" className="py-2 pr-3 text-right font-medium">
                  {t('average')}
                </th>
              </tr>
            </thead>
            <tbody>
              {stages.map((stage) => {
                const row = summary.data.stages.find((s) => s.stageId === stage.id);
                if (!row) return null;
                return (
                  <tr key={stage.id} className="border-line border-b">
                    <th scope="row" className="py-2 pr-3 text-left font-medium">
                      {label(stage.name)}
                    </th>
                    <td className="py-2 pr-3">
                      <span className="flex flex-col">
                        <span>{t('count', { count: row.totals.count })}</span>
                        <TotalsLine totals={row.totals} />
                      </span>
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {format.number(row.entered)}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {format.number(row.advanced)}
                      {row.entered > 0 ? (
                        <span className="text-ink-2 ml-1 text-xs">
                          ({format.percent(Math.round((row.advanced / row.entered) * 100))})
                        </span>
                      ) : null}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">{days(row.medianSeconds)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {days(row.averageSeconds)}
                      <span className="text-ink-3 ml-1 text-xs">
                        {t('stays', { count: row.stays })}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
