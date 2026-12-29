'use client';

import {
  BUILDER_INDICATORS,
  BuilderIndicator,
  dimensionsOf,
  FAMILY_FILTERS,
  type BuilderChart,
  type BuilderDefinition,
  type BuilderDimension,
  type Report,
  type ReportSeries,
  type SavedReportVisibility,
} from '@crm/contracts';
import {
  Banner,
  Button,
  Card,
  ConfirmDialog,
  Field,
  Input,
  PageHeader,
  Segmented,
  Select,
  Skeleton,
  toast,
} from '@crm/ui';
import { ArrowLeft, Save, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { MemberSelect, TeamSelect } from '@/components/customers/pickers';
import { LoadError } from '@/components/load-error';
import { DEAL_TYPES } from '@/components/opportunities/bits';
import { useSession } from '@/components/session';
import { useLookups } from '@/lib/customers';
import { usePipelines } from '@/lib/opportunities';
import {
  useBuilder,
  useDeleteReport,
  useMetricFormat,
  useReportState,
  useSavedReport,
  useSaveReport,
} from '@/lib/reports';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';
import { useLabel } from '@/lib/use-label';
import { BarChart, MetricGrid, ReportTableView, ScopeLegend, useColumnLabel } from './bits';
import { ReportFilterBar } from './filters';

type Filters = BuilderDefinition['filters'];

/** Constructor acotado (R21): un indicador del catálogo, hasta 2 agrupaciones, filtros y gráfico. */
export function ReportBuilder({ id }: { id: string | null }) {
  const t = useTranslations('reports.library');
  const saved = useSavedReport(id);
  if (id && saved.error && !saved.data)
    return <LoadError error={saved.error} retry={saved.refetch} />;
  if (id && !saved.data) return <Skeleton className="h-96" />;
  return (
    <Editor
      key={saved.data?.id ?? 'new'}
      id={id}
      initial={
        saved.data ?? {
          name: '',
          definition: { indicator: 'K04', dimensions: ['owner'], filters: {}, chart: 'bar' },
          visibility: 'private',
          team: null,
          canEdit: true,
          version: undefined,
        }
      }
      title={id ? (saved.data?.name ?? '') : t('new')}
    />
  );
}

function Editor({
  id,
  initial,
  title,
}: {
  id: string | null;
  initial: {
    name: string;
    definition: BuilderDefinition;
    visibility: SavedReportVisibility;
    team: { id: string } | null;
    canEdit: boolean;
    version: number | undefined;
  };
  title: string;
}) {
  const t = useTranslations('reports.library');
  const common = useTranslations('common');
  const column = useColumnLabel();
  const router = useRouter();
  const { can, access } = useSession();
  const save = useSaveReport();
  const remove = useDeleteReport();
  const { showError } = useErrors();
  const { preset, filters: pageFilters, set } = useReportState();
  const [name, setName] = useState(initial.name);
  const [def, setDef] = useState<BuilderDefinition>(initial.definition);
  const [visibility, setVisibility] = useState(initial.visibility);
  const [teamId, setTeamId] = useState<string | null>(initial.team?.id ?? null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const allowedDims = dimensionsOf(def.indicator);
  const allowedFilters = FAMILY_FILTERS[
    BUILDER_INDICATORS[def.indicator].family
  ] as readonly string[];
  // Al cambiar de indicador se descartan agrupaciones, filtros y gráfico que ya no admite.
  useEffect(() => {
    setDef((d) => {
      const dims = d.dimensions.filter((x) => dimensionsOf(d.indicator).includes(x));
      const allowed = FAMILY_FILTERS[BUILDER_INDICATORS[d.indicator].family] as readonly string[];
      const f = Object.fromEntries(Object.entries(d.filters).filter(([k]) => allowed.includes(k)));
      const chart: BuilderChart = d.chart === 'line' && !dims.includes('time') ? 'bar' : d.chart;
      return dims.length === d.dimensions.length &&
        Object.keys(f).length === Object.keys(d.filters).length &&
        chart === d.chart
        ? d
        : { ...d, dimensions: dims, filters: f, chart };
    });
  }, [def.indicator]);
  // Los filtros de la página no se aplican: el reporte tiene los suyos; sólo el período.
  const runFilters = {
    ...pageFilters,
    teamId: undefined,
    ownerId: undefined,
    pipelineId: undefined,
    dealType: undefined,
    sourceId: undefined,
  };
  const result = useBuilder(def, runFilters);
  const setDim = (i: number, v: string) => {
    const dims = [...def.dimensions];
    if (v) dims[i] = v as BuilderDimension;
    else dims.splice(i, 1);
    setDef({ ...def, dimensions: [...new Set(dims)].slice(0, 2) });
  };
  const setFilter = (k: keyof Filters, v: string | null) =>
    setDef({ ...def, filters: { ...def.filters, ...(v ? { [k]: v } : { [k]: undefined }) } });
  const submit = async () => {
    setBusy(true);
    try {
      const cleanFilters = Object.fromEntries(
        Object.entries(def.filters).filter(([, v]) => v !== undefined && v !== ''),
      );
      const r = await save(id, {
        name,
        definition: { ...def, filters: cleanFilters },
        visibility,
        teamId: visibility === 'team' ? teamId : null,
        ...(initial.version ? { version: initial.version } : {}),
      });
      toast({ title: t('saved') });
      if (!id) router.replace(`/reports/library/${r.id}`);
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
    }
  };
  const families = [...new Set(Object.values(BUILDER_INDICATORS).map((x) => x.family))];
  return (
    <div className="flex flex-col gap-4">
      <Link
        href="/reports/library"
        className="text-ink-2 hover:text-ink inline-flex items-center gap-1 text-sm"
      >
        <ArrowLeft size={14} aria-hidden />
        {t('back')}
      </Link>
      <PageHeader
        title={title}
        description={t('builderHint')}
        actions={
          initial.canEdit ? (
            <>
              {id ? (
                <Button icon={Trash2} variant="tertiary" onClick={() => setDeleting(true)}>
                  {common('delete')}
                </Button>
              ) : null}
              <Button icon={Save} variant="primary" loading={busy} onClick={() => void submit()}>
                {common('save')}
              </Button>
            </>
          ) : null
        }
      />
      <div className="grid gap-4 lg:grid-cols-[20rem_1fr]">
        <Card>
          <div className="flex flex-col gap-3">
            <Field label={t('fields.name')} required>
              <Input
                value={name}
                maxLength={120}
                disabled={!initial.canEdit}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <Field label={t('fields.indicator')} hint={t('indicatorHint')}>
              <Select
                value={def.indicator}
                onChange={(e) =>
                  setDef({ ...def, indicator: e.target.value as BuilderDefinition['indicator'] })
                }
              >
                {families.map((f) => (
                  <optgroup key={f} label={t(`families.${f}`)}>
                    {BuilderIndicator.options
                      .filter((k) => BUILDER_INDICATORS[k].family === f)
                      .map((k) => (
                        <option key={k} value={k}>
                          {k} · {column(k)}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </Select>
            </Field>
            {[0, 1].map((i) => (
              <Field key={i} label={t('fields.dimension', { n: i + 1 })}>
                <Select
                  value={def.dimensions[i] ?? ''}
                  disabled={i === 1 && def.dimensions.length === 0}
                  onChange={(e) => setDim(i, e.target.value)}
                >
                  <option value="">{t('noDimension')}</option>
                  {allowedDims
                    .filter((d) => !def.dimensions.includes(d) || def.dimensions[i] === d)
                    .filter(
                      (d) =>
                        d !== 'time' ||
                        !def.dimensions.includes('time') ||
                        def.dimensions[i] === 'time',
                    )
                    .map((d) => (
                      <option key={d} value={d}>
                        {t(`dimensions.${d}`)}
                      </option>
                    ))}
                </Select>
              </Field>
            ))}
            <BuilderFilters filters={def.filters} allowed={allowedFilters} set={setFilter} />
            <Segmented
              label={t('fields.chart')}
              value={def.chart}
              onChange={(c) => setDef({ ...def, chart: c })}
              options={(['bar', 'line', 'table'] as const)
                .filter((c) => c !== 'line' || def.dimensions.includes('time'))
                .map((c) => ({ value: c, label: t(`charts.${c}`) }))}
            />
            <Field label={t('fields.visibility')} hint={t('visibilityHint')}>
              <Select
                value={visibility}
                disabled={!initial.canEdit}
                onChange={(e) => setVisibility(e.target.value as SavedReportVisibility)}
              >
                {(['private', 'team', 'org'] as const)
                  .filter(
                    (v) =>
                      v !== 'org' ||
                      can('settings.views.manage') ||
                      access.permissions['reports.view'] === 'org',
                  )
                  .map((v) => (
                    <option key={v} value={v}>
                      {t(`visibility.${v}`)}
                    </option>
                  ))}
              </Select>
            </Field>
            {visibility === 'team' ? (
              <Field label={t('fields.team')} required>
                <TeamSelect value={teamId} onChange={setTeamId} />
              </Field>
            ) : null}
          </div>
        </Card>
        <div className="flex min-w-0 flex-col gap-4">
          <ReportFilterBar preset={preset} filters={pageFilters} set={set} show={[]} />
          {result.error && !result.data ? (
            <LoadError error={result.error} retry={result.refetch} />
          ) : !result.data ? (
            <Skeleton className="h-72" />
          ) : (
            <BuilderResult
              report={result.data}
              chart={def.chart}
              title={name || column(def.indicator)}
            />
          )}
        </div>
      </div>
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t('deleteTitle')}
        description={t('deleteHint')}
        confirmLabel={common('delete')}
        danger
        onConfirm={async () => {
          try {
            if (id) await remove(id);
            toast({ title: t('deleted') });
            router.push('/reports/library');
          } catch (error) {
            showError(error);
          }
        }}
      />
    </div>
  );
}

function BuilderFilters({
  filters,
  allowed,
  set,
}: {
  filters: Filters;
  allowed: readonly string[];
  set: (k: keyof Filters, v: string | null) => void;
}) {
  const t = useTranslations('reports.filters');
  const tt = useTranslations('opportunities');
  const label = useLabel();
  const pipelines = usePipelines().filter((p) => !p.isArchived);
  const { data: lookups } = useLookups();
  return (
    <>
      {allowed.includes('teamId') ? (
        <Field label={t('team')}>
          <TeamSelect value={filters.teamId ?? null} onChange={(v) => set('teamId', v)} />
        </Field>
      ) : null}
      {allowed.includes('ownerId') ? (
        <Field label={t('owner')}>
          <MemberSelect
            clearable
            value={filters.ownerId ?? null}
            onChange={(v) => set('ownerId', v)}
          />
        </Field>
      ) : null}
      {allowed.includes('pipelineId') ? (
        <Field label={t('pipeline')}>
          <Select
            value={filters.pipelineId ?? ''}
            onChange={(e) => set('pipelineId', e.target.value || null)}
          >
            <option value="">{tt('allPipelines')}</option>
            {pipelines.map((p) => (
              <option key={p.id} value={p.id}>
                {label(p.name)}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {allowed.includes('dealType') ? (
        <Field label={t('dealType')}>
          <Select
            value={filters.dealType ?? ''}
            onChange={(e) => set('dealType', e.target.value || null)}
          >
            <option value="">{t('all')}</option>
            {DEAL_TYPES.map((d) => (
              <option key={d} value={d}>
                {tt(`dealTypes.${d}`)}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {allowed.includes('sourceId') ? (
        <Field label={t('source')}>
          <Select
            value={filters.sourceId ?? ''}
            onChange={(e) => set('sourceId', e.target.value || null)}
          >
            <option value="">{t('all')}</option>
            {(lookups?.lists.lead_source ?? []).map((v) => (
              <option key={v.id} value={v.id}>
                {label(v.label)}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
    </>
  );
}

/** Resultado del constructor: total, tabla o gráfico. También se usa en los widgets de Inicio. */
export function BuilderResult({
  report,
  chart,
  title,
  blockId = 'builder',
}: {
  report: Report;
  chart: BuilderChart;
  title: string;
  blockId?: string;
}) {
  const t = useTranslations('reports.library');
  const block = report.blocks.find((b) => b.id === blockId);
  if (!block) return null;
  const table = block.tables.find((x) => x.id.startsWith('builder'));
  const series = block.series[0];
  return (
    <div className="flex flex-col gap-3">
      <ScopeLegend report={report} />
      <MetricGrid metrics={block.metrics} report={report} />
      {series ? (
        chart === 'line' ? (
          <LineChart chart={series} currency={report.baseCurrency} title={title} />
        ) : (
          <BarChart chart={series} currency={report.baseCurrency} title={title} />
        )
      ) : table && table.columns.length > 0 ? (
        <ReportTableView
          table={table}
          currency={report.baseCurrency}
          {...(chart === 'bar' ? { bar: table.columns[0]?.key as string } : {})}
        />
      ) : null}
      {table?.id === 'builder_truncated' ? <Banner tone="info">{t('truncated')}</Banner> : null}
    </div>
  );
}

const LINE_COLORS = ['var(--accent)', 'var(--ok)', 'var(--warn)', 'var(--danger)', 'var(--ink-3)'];

/** Líneas para la evolución en el tiempo, con la tabla de valores como alternativa accesible. */
function LineChart({
  chart,
  currency,
  title,
}: {
  chart: ReportSeries;
  currency: string | null;
  title: string;
}) {
  const t = useTranslations('reports');
  const format = useFormat();
  const value = useMetricFormat(currency);
  const w = 640;
  const h = 200;
  const pad = 8;
  const all = chart.series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const max = Math.max(1, ...all);
  const x = (i: number) => pad + (i * (w - pad * 2)) / Math.max(1, chart.buckets.length - 1);
  const y = (v: number) => h - pad - (v / max) * (h - pad * 2);
  const series = chart.series.slice(0, LINE_COLORS.length);
  return (
    <figure className="flex flex-col gap-2">
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={title} className="h-52 w-full">
        {series.map((s, si) => (
          <polyline
            key={s.id}
            fill="none"
            stroke={LINE_COLORS[si]}
            strokeWidth={2}
            points={s.values
              .map((v, i) => (v === null ? null : `${x(i)},${y(v)}`))
              .filter(Boolean)
              .join(' ')}
          />
        ))}
      </svg>
      <figcaption className="flex flex-wrap gap-3 text-xs">
        {series.map((s, si) => (
          <span key={s.id} className="inline-flex items-center gap-1">
            <span
              className="inline-block h-2 w-3 rounded-sm"
              style={{ background: LINE_COLORS[si] }}
            />
            {s.label ?? t('series.total')}
          </span>
        ))}
      </figcaption>
      <details className="text-xs">
        <summary className="text-ink-2 cursor-pointer">{t('viewTable')}</summary>
        <table className="mt-2 w-full">
          <thead>
            <tr>
              <th scope="col" className="text-left">
                {t('bucket')}
              </th>
              {series.map((s) => (
                <th key={s.id} scope="col" className="text-right">
                  {s.label ?? t('series.total')}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {chart.buckets.map((b, i) => (
              <tr key={b.from}>
                <td>{format.day(b.from)}</td>
                {series.map((s) => (
                  <td key={s.id} className="text-right tabular-nums">
                    {value(chart.unit, s.values[i] ?? null)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
