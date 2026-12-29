'use client';

import type { Metric, Report, ReportRow, ReportSeries, ReportTable } from '@crm/contracts';
import { Button, cn, Menu, MenuItem, Segmented, Tip } from '@crm/ui';
import {
  ArrowDownRight,
  ArrowUpRight,
  ChartColumn,
  CircleHelp,
  Download,
  Table2,
} from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { drillHref, exportReport, useMetricFormat } from '@/lib/reports';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';
import { FieldHelp } from '@/components/help/help';

/** Nombre traducido de una columna: indicador (`K04`), auxiliar o variante. */
export function useColumnLabel() {
  const t = useTranslations('reports');
  return (key: string) => {
    if (t.has(`metrics.${key}.name`)) return t(`metrics.${key}.name`);
    if (t.has(`columns.${key}`)) return t(`columns.${key}`);
    return key;
  };
}

// ── Indicador ──────────────────────────────────────────────────
const DETAIL_UNIT: Record<string, 'amount' | 'rate' | 'count' | 'days' | 'hours'> = {
  amount: 'amount',
  won: 'amount',
  weighted: 'amount',
  openShare: 'rate',
  contactedShare: 'rate',
  rescheduledShare: 'rate',
  overdue: 'count',
  total: 'count',
  expiring: 'count',
  oldestDays: 'count',
};

/** Tarjeta de una cifra: valor, variación con su sentido, avisos, excluidos y enlace. */
export function MetricTile({
  metric: m,
  currency,
  period,
}: {
  metric: Metric;
  currency: string | null;
  period?: Report['period'];
}) {
  const t = useTranslations('reports');
  const format = useFormat();
  const value = useMetricFormat(currency);
  const name = t.has(`metrics.${m.key}.name`) ? t(`metrics.${m.key}.name`) : m.key;
  const help = t.has(`metrics.${m.key}.help`) ? t(`metrics.${m.key}.help`) : null;
  const averageUnit = m.unit === 'days' || m.unit === 'hours' ? m.unit : null;
  const details = Object.entries(m.detail).flatMap(([k, v]) => {
    if (v === null || v === undefined) return [];
    if (k === 'average' && averageUnit)
      return [t('detail.average', { value: value(averageUnit, v) })];
    if (m.key === 'K44' || m.key === 'K45' || !t.has(`detail.${k}`)) return [];
    return [t(`detail.${k}`, { value: value(DETAIL_UNIT[k] ?? 'count', v) })];
  });
  if (m.key === 'K44' && m.detail.withAccess !== undefined) {
    details.push(
      t('detail.withAccess', {
        active: m.detail.active ?? 0,
        withAccess: m.detail.withAccess ?? 0,
      }),
    );
  }
  if (m.key === 'K45') {
    const d = m.detail;
    details.push(
      t('detail.quality', {
        withoutAmount: d.withoutAmount ?? 0,
        withoutDate: d.withoutDate ?? 0,
        withoutRate: d.withoutRate ?? 0,
        staleRate: d.staleRate ?? 0,
        orphaned:
          (d.orphanedParties ?? 0) + (d.orphanedLeads ?? 0) + (d.orphanedOpportunities ?? 0),
      }),
    );
  }
  const change = m.change;
  const favorable =
    change &&
    change.type !== 'new' &&
    change.value !== null &&
    change.value !== 0 &&
    m.direction !== 'neutral'
      ? change.value > 0 === (m.direction === 'up')
      : null;
  const shown = value(m.unit, m.value);
  return (
    <div className="border-line bg-surface flex min-w-0 flex-col gap-1 rounded-md border p-3">
      <div className="text-ink-2 flex items-center gap-1 text-sm">
        <span className="truncate">{name}</span>
        {help ? (
          <Tip label={help}>
            <button type="button" className="text-ink-3 hover:text-ink shrink-0" aria-label={help}>
              <CircleHelp size={14} aria-hidden />
            </button>
          </Tip>
        ) : null}
      </div>
      <div className="flex flex-wrap items-baseline gap-x-2">
        {m.drill && m.value !== null ? (
          <Link
            href={drillHref(m.drill)}
            className="text-xl font-semibold tabular-nums hover:underline"
            title={t('open')}
          >
            {shown}
          </Link>
        ) : (
          <span className="text-xl font-semibold tabular-nums">{shown}</span>
        )}
        {change ? (
          <span
            className={cn(
              'inline-flex items-center gap-0.5 text-xs font-medium tabular-nums',
              favorable === true && 'text-ok',
              favorable === false && 'text-danger',
              favorable === null && 'text-ink-3',
            )}
          >
            {change.type === 'new' ? (
              t('change.new')
            ) : (
              <>
                {change.value !== null && change.value > 0 ? (
                  <ArrowUpRight size={14} aria-hidden />
                ) : null}
                {change.value !== null && change.value < 0 ? (
                  <ArrowDownRight size={14} aria-hidden />
                ) : null}
                {change.type === 'pp'
                  ? t('change.pp', { value: format.number(change.value ?? 0) })
                  : format.percent(change.value ?? 0)}
              </>
            )}
          </span>
        ) : null}
      </div>
      {m.previous !== undefined && period?.compareFrom && period.compareTo ? (
        <p className="text-ink-3 text-xs tabular-nums">
          {value(m.unit, m.previous ?? null)}{' '}
          {t('change.vsPrevious', {
            from: format.day(period.compareFrom),
            to: format.day(period.compareTo),
          })}
        </p>
      ) : null}
      {details.map((d) => (
        <p key={d} className="text-ink-3 text-xs">
          {d}
        </p>
      ))}
      {m.notes.length > 0 || (m.sample !== null && m.notes.includes('small_sample')) ? (
        <p className="text-warn text-xs">
          {m.notes.map((n) => t(`notes.${n}`)).join(' · ')}
          {m.notes.includes('small_sample') && m.sample !== null
            ? ` (${t('sample', { count: m.sample })})`
            : ''}
        </p>
      ) : null}
      {m.excluded > 0 ? (
        m.excludedDrill ? (
          <Link
            href={drillHref(m.excludedDrill)}
            className="text-accent-ink text-xs hover:underline"
          >
            {t('excluded', { count: m.excluded })}
          </Link>
        ) : (
          <p className="text-ink-3 text-xs">{t('excluded', { count: m.excluded })}</p>
        )
      ) : null}
    </div>
  );
}

export function MetricGrid({ metrics, report }: { metrics: Metric[]; report: Report }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-3">
      {metrics.map((m) => (
        <MetricTile key={m.key} metric={m} currency={report.baseCurrency} period={report.period} />
      ))}
    </div>
  );
}

// ── Tabla ──────────────────────────────────────────────────────
function rowLabel(
  row: ReportRow,
  tableId: string,
  t: ReturnType<typeof useTranslations<'reports'>>,
) {
  if (tableId === 'byType')
    return t.has(`activityTypes.${row.id}`) ? t(`activityTypes.${row.id}`) : row.id;
  if (tableId === 'health')
    return t.has(`healthStatuses.${row.id}`) ? t(`healthStatuses.${row.id}`) : row.id;
  if (row.label) return row.inactive ? `${row.label} (${t('inactive')})` : row.label;
  return t('none');
}

/** Tabla de un reporte: cada celda con listado equivalente es un enlace. */
export function ReportTableView({
  table,
  currency,
  bar,
}: {
  table: ReportTable;
  currency: string | null;
  /** Columna que se dibuja también como barra horizontal. */
  bar?: string;
}) {
  const t = useTranslations('reports');
  const column = useColumnLabel();
  const value = useMetricFormat(currency);
  const max = bar ? Math.max(0, ...table.rows.map((r) => r.cells[bar] ?? 0)) : 0;
  if (table.rows.length === 0) return <p className="text-ink-3 text-sm">{t('empty')}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <caption className="sr-only">
          {t.has(`tables.${table.id}`) ? t(`tables.${table.id}`) : table.id}
        </caption>
        <thead className="text-ink-3 text-left text-xs">
          <tr>
            <th scope="col" className="py-2 pr-3 font-medium">
              <span className="sr-only">{t('bucket')}</span>
            </th>
            {table.columns.map((c) => (
              <th key={c.key} scope="col" className="py-2 pl-3 text-right font-medium">
                {column(c.key)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-line divide-y">
          {table.rows.map((r) => (
            <tr key={r.id}>
              <th scope="row" className="max-w-72 py-2 pr-3 text-left font-normal">
                {r.href ? (
                  <Link href={r.href} className="hover:underline">
                    {rowLabel(r, table.id, t)}
                  </Link>
                ) : (
                  <span className={cn(r.inactive && 'text-ink-3')}>{rowLabel(r, table.id, t)}</span>
                )}
                {bar && max > 0 ? (
                  <span
                    aria-hidden
                    className="bg-muted mt-1 block h-1.5 overflow-hidden rounded-full"
                  >
                    <span
                      className="bg-series-1 block h-full rounded-full"
                      style={{ width: `${((r.cells[bar] ?? 0) / max) * 100}%` }}
                    />
                  </span>
                ) : null}
              </th>
              {table.columns.map((c) => {
                const v = r.cells[c.key] ?? null;
                const sample = r.cells[`${c.key}_sample`];
                const text = value(c.unit, v);
                const d = r.drill[c.key];
                return (
                  <td key={c.key} className="py-2 pl-3 text-right tabular-nums">
                    {d && v !== null ? (
                      <Link href={drillHref(d)} className="hover:underline">
                        {text}
                      </Link>
                    ) : (
                      text
                    )}
                    {sample !== undefined && sample !== null && sample > 0 && sample < 5 ? (
                      <span className="text-warn block text-xs">{t('notes.small_sample')}</span>
                    ) : null}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── Gráfico de barras ─────────────────────────────────────────
const SERIES = Array.from({ length: 8 }, (_, i) => `var(--series-${i + 1})`);
/** A partir de la novena serie, todo se agrupa en "Otros" (el color nunca se genera). */
const MAX_SERIES = 7;

function foldSeries(chart: ReportSeries, other: string): ReportSeries['series'] {
  if (chart.series.length <= MAX_SERIES + 1) return chart.series;
  const sorted = [...chart.series].sort(
    (a, b) =>
      b.values.reduce<number>((x, y) => x + (y ?? 0), 0) -
      a.values.reduce<number>((x, y) => x + (y ?? 0), 0),
  );
  const rest = sorted.slice(MAX_SERIES);
  return [
    ...sorted.slice(0, MAX_SERIES),
    {
      id: 'other',
      label: other,
      values: chart.buckets.map((_, i) => rest.reduce((a, s) => a + (s.values[i] ?? 0), 0)),
    },
  ];
}

/**
 * Barras por período (agrupadas o apiladas). Escala única; la vista de tabla está siempre a un
 * clic, y cada barra muestra su valor al pasar el puntero o con el foco.
 */
export function BarChart({
  chart,
  currency,
  stacked = false,
  title,
}: {
  chart: ReportSeries;
  currency: string | null;
  stacked?: boolean;
  title: string;
}) {
  const t = useTranslations('reports');
  const format = useFormat();
  const value = useMetricFormat(currency);
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const [hover, setHover] = useState<{ bucket: number; series: number } | null>(null);
  const series = foldSeries(chart, t('series.other'));
  const seriesName = (s: ReportSeries['series'][number]) =>
    s.label ?? (t.has(`series.${s.id}`) ? t(`series.${s.id}`) : s.id);
  const bucketLabel = (b: ReportSeries['buckets'][number]) =>
    b.from === b.to ? format.day(b.from) : `${format.day(b.from)} – ${format.day(b.to)}`;
  const totals = chart.buckets.map((_, i) =>
    stacked
      ? series.reduce((a, s) => a + Math.max(0, s.values[i] ?? 0), 0)
      : Math.max(0, ...series.map((s) => s.values[i] ?? 0)),
  );
  const max = Math.max(1, ...totals);
  const W = 640;
  const H = 200;
  const PAD = 8;
  const slot = (W - PAD * 2) / Math.max(1, chart.buckets.length);
  const groupWidth = Math.min(slot * 0.7, 72);
  const barWidth = stacked
    ? groupWidth
    : Math.max(2, (groupWidth - (series.length - 1) * 2) / series.length);
  const y = (v: number) => (Math.max(0, v) / max) * (H - 24);

  const toggle = (
    <Segmented
      label={title}
      value={view}
      onChange={setView}
      options={[
        { value: 'chart', label: t('chart'), icon: ChartColumn },
        { value: 'table', label: t('table'), icon: Table2 },
      ]}
    />
  );
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {series.length > 1 ? (
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
            {series.map((s, i) => (
              <li key={s.id} className="text-ink-2 flex items-center gap-1.5">
                <span
                  aria-hidden
                  className="size-2.5 rounded-sm"
                  style={{ background: SERIES[i] }}
                />
                {seriesName(s)}
              </li>
            ))}
          </ul>
        ) : (
          <span />
        )}
        <span className="flex items-center gap-2">
          {toggle}
          <ExportMenu
            title={title}
            headers={[t('bucket'), ...series.map(seriesName)]}
            rows={chart.buckets.map((b, i) => [
              bucketLabel(b),
              ...series.map((s) => s.values[i] ?? 0),
            ])}
          />
        </span>
      </div>
      {view === 'table' ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">{title}</caption>
            <thead className="text-ink-3 text-left text-xs">
              <tr>
                <th scope="col" className="py-2 pr-3 font-medium">
                  {t('bucket')}
                </th>
                {series.map((s) => (
                  <th key={s.id} scope="col" className="py-2 pl-3 text-right font-medium">
                    {seriesName(s)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-line divide-y">
              {chart.buckets.map((b, i) => (
                <tr key={b.from}>
                  <th scope="row" className="py-2 pr-3 text-left font-normal">
                    {bucketLabel(b)}
                  </th>
                  {series.map((s) => (
                    <td key={s.id} className="py-2 pl-3 text-right tabular-nums">
                      {value(chart.unit, s.values[i] ?? 0)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="relative">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="h-52 w-full"
            role="img"
            aria-label={title}
            preserveAspectRatio="none"
          >
            {[0.25, 0.5, 0.75, 1].map((f) => (
              <line
                key={f}
                x1={PAD}
                x2={W - PAD}
                y1={H - 16 - (H - 24) * f}
                y2={H - 16 - (H - 24) * f}
                className="stroke-line"
                strokeWidth={1}
              />
            ))}
            <line
              x1={PAD}
              x2={W - PAD}
              y1={H - 16}
              y2={H - 16}
              className="stroke-line-strong"
              strokeWidth={1}
            />
            {chart.buckets.map((b, i) => {
              const x0 = PAD + slot * i + (slot - groupWidth) / 2;
              let stack = 0;
              return (
                <g key={b.from}>
                  {series.map((s, j) => {
                    const v = Math.max(0, s.values[i] ?? 0);
                    const h = y(v);
                    const x = stacked ? x0 : x0 + j * (barWidth + 2);
                    // Separación de 2px entre segmentos apilados.
                    const top = H - 16 - stack - h;
                    if (stacked) stack += h;
                    const active = hover?.bucket === i && hover.series === j;
                    return (
                      <rect
                        key={s.id}
                        x={x}
                        y={top + (stacked && j > 0 ? 1 : 0)}
                        width={barWidth}
                        height={Math.max(0, h - (stacked && j > 0 ? 2 : 0))}
                        rx={h > 4 ? 3 : 0}
                        fill={SERIES[j]}
                        opacity={hover && !active ? 0.55 : 1}
                        tabIndex={0}
                        aria-label={`${bucketLabel(b)} · ${seriesName(s)}: ${value(chart.unit, v)}`}
                        onMouseEnter={() => setHover({ bucket: i, series: j })}
                        onMouseLeave={() => setHover(null)}
                        onFocus={() => setHover({ bucket: i, series: j })}
                        onBlur={() => setHover(null)}
                      />
                    );
                  })}
                </g>
              );
            })}
          </svg>
          <div className="text-ink-3 flex justify-between px-2 text-xs">
            <span>{chart.buckets[0] ? format.day(chart.buckets[0].from) : ''}</span>
            <span>
              {chart.buckets.length > 1
                ? format.day(chart.buckets[chart.buckets.length - 1]!.to)
                : ''}
            </span>
          </div>
          {hover ? (
            <div
              role="status"
              className="bg-raised border-line-strong shadow-menu pointer-events-none absolute top-0 right-0 rounded-sm border px-2 py-1 text-xs"
            >
              <p className="font-medium">{bucketLabel(chart.buckets[hover.bucket]!)}</p>
              <p className="tabular-nums">
                {seriesName(series[hover.series]!)}:{' '}
                {value(chart.unit, series[hover.series]!.values[hover.bucket] ?? 0)}
              </p>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

/** Exportación de lo que se ve, en CSV o XLSX (D14: queda en la auditoría). */
export function ExportMenu({
  title,
  headers,
  rows,
}: {
  title: string;
  headers: string[];
  rows: (string | number | null)[][];
}) {
  const t = useTranslations('reports');
  const { showError } = useErrors();
  const run = (format: 'csv' | 'xlsx') =>
    exportReport({ format, title, headers, rows }).catch((e: unknown) => showError(e));
  return (
    <Menu
      trigger={
        <Button variant="tertiary" icon={Download} aria-label={`${t('export')}: ${title}`} />
      }
    >
      <MenuItem onSelect={() => void run('csv')}>{t('exportCsv')}</MenuItem>
      <MenuItem onSelect={() => void run('xlsx')}>{t('exportXlsx')}</MenuItem>
    </Menu>
  );
}

/** Filas de una tabla para exportar, con los valores numéricos sin formato. */
export function tableRows(
  table: ReportTable,
  label: (r: ReportRow) => string,
): (string | number | null)[][] {
  return table.rows.map((r) => [label(r), ...table.columns.map((c) => r.cells[c.key] ?? null)]);
}

/** Leyenda de alcance y nota de conversión (`R-ACC`, ux-ui.md §7.11). */
export function ScopeLegend({ report }: { report: Report }) {
  const t = useTranslations('reports');
  return (
    <div className="text-ink-3 flex flex-col gap-0.5 text-xs">
      <p className="flex items-center gap-1">
        {t(`scope.${report.scope}`)} <FieldHelp field="scope" />
      </p>
      <p>
        {report.baseCurrency ? t('conversion', { currency: report.baseCurrency }) : t('noCurrency')}
      </p>
      {report.staleRate ? <p className="text-warn">{t('staleRate')}</p> : null}
      {report.period.inProgress && report.period.compareFrom ? <p>{t('inProgress')}</p> : null}
    </div>
  );
}

export { rowLabel };
