'use client';

import { DealType, type ReportFilters } from '@crm/contracts';
import { Button, Field, Input, Select } from '@crm/ui';
import { useTranslations } from 'next-intl';
import { MemberSelect } from '@/components/customers/pickers';
import { useLookups } from '@/lib/customers';
import { PERIOD_PRESETS, type PeriodPreset } from '@/lib/reports';
import { useLabel } from '@/lib/use-label';

export type FilterKey = 'teamId' | 'ownerId' | 'pipelineId' | 'dealType' | 'sourceId' | 'groupBy';

/** Filtros de período y comunes en una sola fila (`R-FIL`). Sólo se ofrecen los que se indican. */
export function ReportFilterBar({
  preset,
  filters,
  set,
  show,
}: {
  preset: PeriodPreset;
  filters: ReportFilters;
  set: (patch: Record<string, string | null>) => void;
  show: FilterKey[];
}) {
  const t = useTranslations('reports.filters');
  const deal = useTranslations('opportunities.dealTypes');
  const label = useLabel();
  const { data: lookups } = useLookups();
  const has = (k: FilterKey) => show.includes(k);
  const active = (['teamId', 'ownerId', 'pipelineId', 'dealType', 'sourceId'] as const).some(
    (k) => filters[k],
  );
  return (
    <div className="flex flex-wrap items-end gap-3">
      <Field label={t('period')} className="w-44">
        <Select
          value={preset}
          onChange={(e) => set({ period: e.target.value, from: null, to: null })}
        >
          {PERIOD_PRESETS.map((p) => (
            <option key={p} value={p}>
              {t(`presets.${p}`)}
            </option>
          ))}
        </Select>
      </Field>
      {preset === 'custom' ? (
        <>
          <Field label={t('from')} className="w-40">
            <Input
              type="date"
              value={filters.from}
              max={filters.to}
              onChange={(e) => e.target.value && set({ from: e.target.value })}
            />
          </Field>
          <Field label={t('to')} className="w-40">
            <Input
              type="date"
              value={filters.to}
              min={filters.from}
              onChange={(e) => e.target.value && set({ to: e.target.value })}
            />
          </Field>
        </>
      ) : null}
      <Field label={t('compare')} className="w-56">
        <Select value={filters.compare} onChange={(e) => set({ compare: e.target.value })}>
          {(['previous', 'year', 'none'] as const).map((c) => (
            <option key={c} value={c}>
              {t(`compares.${c}`)}
            </option>
          ))}
        </Select>
      </Field>
      {has('teamId') ? (
        <Field label={t('team')} className="w-44">
          <Select
            value={filters.teamId ?? ''}
            onChange={(e) => set({ teamId: e.target.value || null })}
          >
            <option value="">{t('all')}</option>
            {(lookups?.teams ?? []).map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {has('ownerId') ? (
        <Field label={t('owner')} className="w-52">
          <MemberSelect
            value={filters.ownerId ?? null}
            onChange={(id) => set({ ownerId: id })}
            clearable
            placeholder={t('all')}
          />
        </Field>
      ) : null}
      {has('pipelineId') ? (
        <Field label={t('pipeline')} className="w-44">
          <Select
            value={filters.pipelineId ?? ''}
            onChange={(e) => set({ pipelineId: e.target.value || null })}
          >
            <option value="">{t('all')}</option>
            {(lookups?.pipelines ?? [])
              .filter((p) => !p.isArchived)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {label(p.name)}
                </option>
              ))}
          </Select>
        </Field>
      ) : null}
      {has('dealType') ? (
        <Field label={t('dealType')} className="w-44">
          <Select
            value={filters.dealType ?? ''}
            onChange={(e) => set({ dealType: e.target.value || null })}
          >
            <option value="">{t('all')}</option>
            {DealType.options.map((d) => (
              <option key={d} value={d}>
                {deal(d)}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {has('sourceId') ? (
        <Field label={t('source')} className="w-44">
          <Select
            value={filters.sourceId ?? ''}
            onChange={(e) => set({ sourceId: e.target.value || null })}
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
      {has('groupBy') ? (
        <Field label={t('groupBy')} className="w-40">
          <Select value={filters.groupBy} onChange={(e) => set({ groupBy: e.target.value })}>
            {(['owner', 'team'] as const).map((g) => (
              <option key={g} value={g}>
                {t(`groups.${g}`)}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {active ? (
        <Button
          variant="tertiary"
          onClick={() =>
            set({ teamId: null, ownerId: null, pipelineId: null, dealType: null, sourceId: null })
          }
        >
          {t('clear')}
        </Button>
      ) : null}
    </div>
  );
}
