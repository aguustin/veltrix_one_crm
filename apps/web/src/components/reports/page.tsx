'use client';

import {
  REPORT_SECTIONS,
  type Report,
  type ReportBlock,
  type ReportSection,
  type ReportTable,
} from '@crm/contracts';
import { Banner, Card, cn, PageHeader, Segmented, Select, Skeleton } from '@crm/ui';
import { useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { useReport, useReportState } from '@/lib/reports';
import {
  BarChart,
  ExportMenu,
  MetricGrid,
  ReportTableView,
  rowLabel,
  ScopeLegend,
  tableRows,
  useColumnLabel,
} from './bits';
import { ReportFilterBar, type FilterKey } from './filters';
import { HelpButton } from '@/components/help/help';

/** Filtros que admiten los indicadores de cada sección (`R-FIL`). */
const FILTERS: Record<ReportSection, FilterKey[]> = {
  summary: ['teamId', 'ownerId', 'pipelineId', 'dealType'],
  pipeline: ['teamId', 'ownerId', 'pipelineId', 'dealType', 'sourceId'],
  performance: ['teamId', 'pipelineId', 'dealType', 'groupBy'],
  activity: ['teamId', 'ownerId'],
  losses: ['teamId', 'ownerId', 'pipelineId', 'dealType', 'sourceId'],
  renewals: ['teamId', 'ownerId'],
  times: ['teamId', 'ownerId', 'pipelineId'],
};

/** Las tablas de etapas se ven mejor con la barra del pipeline abierto. */
const BAR: Record<string, string> = {
  funnel: 'K01',
  distribution: 'K01',
  stages: 'K02',
  bySource: 'K19',
  ranking: 'K04',
};

/** Reportes P1 (docs/ux-ui.md §7.11). */
export function ReportsPage({ section }: { section: ReportSection }) {
  const t = useTranslations('reports');
  const { can, hasFeature } = useSession();
  const { preset, filters, set } = useReportState();
  const allowed = REPORT_SECTIONS.filter((s) =>
    s === 'performance'
      ? can('reports.view_team_performance')
      : s === 'renewals'
        ? can('services.view') && hasFeature('crm.renewals')
        : true,
  );
  const query = useReport(section, filters, allowed.includes(section));
  const query_ = useSearchParams().toString();
  const router = useRouter();
  const href = (s: ReportSection) => `/reports/${s}${query_ ? `?${query_}` : ''}`;
  // E12: objetivos, pronóstico y biblioteca tienen pantalla propia.
  const extra = [
    ...(can('goals.view') && hasFeature('crm.goals')
      ? [{ key: 'goals', href: '/reports/goals' }]
      : []),
    ...(can('opportunities.view') ? [{ key: 'forecast', href: '/opportunities/forecast' }] : []),
    { key: 'library', href: '/reports/library' },
  ];
  return (
    <div className="flex flex-col gap-4">
      <PageHeader help={<HelpButton />} title={t('title')} description={t('subtitle')} />
      <div className="flex flex-col gap-4 lg:flex-row">
        <nav aria-label={t('section')} className="lg:w-52 lg:shrink-0">
          <ul className="hidden flex-col gap-0.5 lg:flex">
            {allowed.map((s) => (
              <li key={s}>
                <Link
                  href={href(s)}
                  aria-current={s === section ? 'page' : undefined}
                  className={cn(
                    'hover:bg-muted block rounded-sm px-2 py-1.5 text-sm',
                    s === section && 'bg-muted font-medium',
                  )}
                >
                  {t(`sections.${s}`)}
                </Link>
              </li>
            ))}
            {extra.map((x) => (
              <li
                key={x.key}
                className={x.key === extra[0]?.key ? 'border-line mt-2 border-t pt-2' : ''}
              >
                <Link href={x.href} className="hover:bg-muted block rounded-sm px-2 py-1.5 text-sm">
                  {t(`links.${x.key}`)}
                </Link>
              </li>
            ))}
          </ul>
          <Select
            className="lg:hidden"
            aria-label={t('section')}
            value={section}
            onChange={(e) =>
              router.push(
                e.target.value.startsWith('/')
                  ? e.target.value
                  : href(e.target.value as ReportSection),
              )
            }
          >
            {allowed.map((s) => (
              <option key={s} value={s}>
                {t(`sections.${s}`)}
              </option>
            ))}
            {extra.map((x) => (
              <option key={x.key} value={x.href}>
                {t(`links.${x.key}`)}
              </option>
            ))}
          </Select>
        </nav>
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <ReportFilterBar preset={preset} filters={filters} set={set} show={FILTERS[section]} />
          {!allowed.includes(section) ? (
            <Banner tone="warn">{t('performanceDenied')}</Banner>
          ) : query.error && !query.data ? (
            <LoadError error={query.error} retry={query.refetch} />
          ) : !query.data ? (
            <Skeleton className="h-96" />
          ) : (
            <div className={cn('flex flex-col gap-4', query.isPlaceholderData && 'opacity-60')}>
              <ScopeLegend report={query.data} />
              {query.data.blocks.map((b) => (
                <ReportBlockView key={b.id} block={b} report={query.data} section={section} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ReportBlockView({
  block,
  report,
  section,
}: {
  block: ReportBlock;
  report: Report;
  section: ReportSection;
}) {
  const t = useTranslations('reports');
  const title = t.has(`blocks.${block.id}`) ? t(`blocks.${block.id}`) : block.id;
  if (section === 'times' && block.id === 'breakdown') {
    return (
      <Card title={title}>
        <TimesBreakdown block={block} report={report} />
      </Card>
    );
  }
  return (
    <Card title={title}>
      <div className="flex flex-col gap-5">
        {block.metrics.length > 0 ? <MetricGrid metrics={block.metrics} report={report} /> : null}
        {block.series.map((s) => (
          <BarChart
            key={s.id}
            chart={s}
            currency={report.baseCurrency}
            title={`${t(`sections.${section}`)} · ${title}`}
          />
        ))}
        {block.tables.map((table) => (
          <TableSection key={table.id} table={table} report={report} />
        ))}
      </div>
    </Card>
  );
}

export function TableSection({ table, report }: { table: ReportTable; report: Report }) {
  const t = useTranslations('reports');
  const column = useColumnLabel();
  const title = t.has(`tables.${table.id}`) ? t(`tables.${table.id}`) : table.id;
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        <ExportMenu
          title={title}
          headers={[t('bucket'), ...table.columns.map((c) => column(c.key))]}
          rows={tableRows(table, (r) => rowLabel(r, table.id, t))}
        />
      </div>
      <ReportTableView
        table={table}
        currency={report.baseCurrency}
        {...(BAR[table.id] ? { bar: BAR[table.id] } : {})}
      />
    </section>
  );
}

/** Tiempos (E12): un indicador y una agrupación a la vez, con mediana, promedio y casos. */
function TimesBreakdown({ block, report }: { block: ReportBlock; report: Report }) {
  const t = useTranslations('reports');
  const [key, setKey] = useState<'K09' | 'K23' | 'K24'>('K09');
  const tables = block.tables.filter((x) => x.id.startsWith(`${key}:`));
  const [dim, setDim] = useState('owner');
  const table = tables.find((x) => x.id === `${key}:${dim}`) ?? tables[0];
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-3">
        <Segmented
          label={t('times.indicator')}
          value={key}
          onChange={setKey}
          options={(['K09', 'K23', 'K24'] as const).map((k) => ({
            value: k,
            label: t(`metrics.${k}.name`),
          }))}
        />
        <Segmented
          label={t('times.dimension')}
          value={table ? (table.id.split(':')[1] as string) : dim}
          onChange={setDim}
          options={tables.map((x) => {
            const d = x.id.split(':')[1] as string;
            return { value: d, label: t(`times.dimensions.${d}`) };
          })}
        />
      </div>
      {table ? <TableSection table={table} report={report} /> : null}
    </div>
  );
}
