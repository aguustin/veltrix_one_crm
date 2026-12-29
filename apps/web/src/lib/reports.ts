'use client';

import {
  ReportFiltersSchema,
  type Drill,
  type Home,
  type HomeLayout,
  type Metric,
  type BuilderDefinition,
  type Report,
  type ReportFilters,
  type ReportSection,
  type RoleLayout,
  type SaveSavedReport,
  type SavedReport,
} from '@crm/contracts';
import { addDays, localDate } from '@crm/shared';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocale } from 'next-intl';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useMemo } from 'react';
import { useSession } from '@/components/session';
import { api, csrfToken } from './client-api';
import { useFormat } from './use-format';

export const PERIOD_PRESETS = [
  'this_week',
  'this_month',
  'this_quarter',
  'this_year',
  'last_30',
  'last_90',
  'custom',
] as const;
export type PeriodPreset = (typeof PERIOD_PRESETS)[number];

const pad = (n: number) => String(n).padStart(2, '0');
const monthStart = (y: number, m: number) => {
  const total = y * 12 + (m - 1);
  return `${Math.floor(total / 12)}-${pad((total % 12) + 1)}-01`;
};

/** Rango de un período predefinido en la zona de la organización (`R-PER`). */
export function presetRange(
  preset: Exclude<PeriodPreset, 'custom'>,
  today: string,
  weekStart: number,
  fiscalStartMonth: number,
): { from: string; to: string } {
  const [y, m] = today.split('-').map(Number) as [number, number];
  switch (preset) {
    case 'this_week': {
      const iso = ((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
      const from = addDays(today, -((iso - weekStart + 7) % 7));
      return { from, to: addDays(from, 6) };
    }
    case 'this_month':
      return { from: monthStart(y, m), to: addDays(monthStart(y, m + 1), -1) };
    case 'this_quarter': {
      // El primer trimestre empieza en el mes de inicio del año fiscal (S09).
      const offset = (m - fiscalStartMonth + 12) % 12;
      const first = monthStart(y, m - (offset % 3));
      const [fy, fm] = first.split('-').map(Number) as [number, number];
      return { from: first, to: addDays(monthStart(fy, fm + 3), -1) };
    }
    case 'this_year':
      return { from: `${y}-01-01`, to: `${y}-12-31` };
    case 'last_30':
      return { from: addDays(today, -29), to: today };
    case 'last_90':
      return { from: addDays(today, -89), to: today };
  }
}

export interface ReportState {
  preset: PeriodPreset;
  filters: ReportFilters;
}

/** Filtros del reporte en la URL, para que se puedan compartir y volver con el navegador. */
export function useReportState(defaults: { preset?: PeriodPreset } = {}) {
  const { me } = useSession();
  const locale = useLocale() === 'en' ? 'en' : 'es';
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const raw = params.toString();
  const org = me.organization;
  const today = localDate(new Date(), org.timezone);

  const state = useMemo((): ReportState => {
    const q = new URLSearchParams(raw);
    const asked = q.get('period') as PeriodPreset | null;
    const preset: PeriodPreset =
      asked && PERIOD_PRESETS.includes(asked) ? asked : (defaults.preset ?? 'this_month');
    const range =
      preset === 'custom'
        ? { from: q.get('from') ?? today, to: q.get('to') ?? today }
        : presetRange(preset, today, org.weekStart, org.fiscalYearStartMonth);
    const parsed = ReportFiltersSchema.safeParse({
      ...range,
      compare: q.get('compare') ?? 'previous',
      ...Object.fromEntries(
        (['teamId', 'ownerId', 'pipelineId', 'dealType', 'sourceId', 'groupBy'] as const)
          .map((k) => [k, q.get(k)] as const)
          .filter(([, v]) => v),
      ),
      locale,
    });
    return {
      preset,
      filters: parsed.success
        ? parsed.data
        : ReportFiltersSchema.parse({
            ...presetRange('this_month', today, org.weekStart, org.fiscalYearStartMonth),
            locale,
          }),
    };
  }, [raw, today, org.weekStart, org.fiscalYearStartMonth, locale, defaults.preset]);

  const set = useCallback(
    (patch: Record<string, string | null>) => {
      const q = new URLSearchParams(window.location.search);
      for (const [k, v] of Object.entries(patch)) {
        if (v) q.set(k, v);
        else q.delete(k);
      }
      const text = q.toString();
      router.replace(text ? `${path}?${text}` : path, { scroll: false });
    },
    [router, path],
  );
  return { ...state, set };
}

export const useReport = (section: ReportSection, filters: ReportFilters, enabled = true) =>
  useQuery({
    queryKey: ['reports', section, filters],
    queryFn: () => api<Report>(`reports/${section}`, { method: 'POST', body: filters }),
    placeholderData: keepPreviousData,
    enabled,
  });

export const useHome = (filters: ReportFilters) =>
  useQuery({
    queryKey: ['reports', 'home', filters],
    queryFn: () => api<Home>('reports/home', { method: 'POST', body: filters }),
    placeholderData: keepPreviousData,
  });

export function useSaveLayout() {
  const client = useQueryClient();
  return async (layout: HomeLayout) => {
    await api<HomeLayout>('reports/home/layout', { method: 'PUT', body: layout });
    await client.invalidateQueries({ queryKey: ['reports', 'home'] });
  };
}

/** URL del listado equivalente a una cifra. */
export function drillHref(d: Drill): string {
  const q = new URLSearchParams();
  if (d.tab) q.set('tab', d.tab);
  if (d.filters.length) q.set('filters', JSON.stringify(d.filters));
  if (d.path === '/opportunities') {
    // Las cerradas y "todas" sólo se listan en la tabla.
    q.set('mode', 'table');
    q.set('pipeline', d.pipelineId ?? 'all');
  }
  const text = q.toString();
  return text ? `${d.path}?${text}` : d.path;
}

/** Formato de un valor según su unidad; importes en la moneda base. */
export function useMetricFormat(currency: string | null) {
  const format = useFormat();
  return useCallback(
    (unit: Metric['unit'], value: number | null, compact = false): string => {
      if (value === null) return '—';
      switch (unit) {
        case 'amount':
          return format.money(value, currency, compact);
        case 'rate':
          return format.rate(value);
        case 'days':
          return format.unit(value, 'day');
        case 'hours':
          return format.unit(value, 'hour');
        case 'seconds':
          return value >= 86_400
            ? format.unit(Math.round(value / 8_640) / 10, 'day')
            : format.unit(Math.round(value / 360) / 10, 'hour');
        default:
          return format.number(value);
      }
    },
    [format, currency],
  );
}

/** Descarga los datos que muestra una tabla o gráfico, por la API (queda auditado). */
export async function exportReport(input: {
  format: 'csv' | 'xlsx';
  title: string;
  headers: string[];
  rows: (string | number | null)[][];
}): Promise<void> {
  const response = await fetch('/api/reports/export', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-csrf-token': csrfToken() },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw new Error(String(response.status));
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = `${input.title}.${input.format}`;
  link.click();
  URL.revokeObjectURL(url);
}

// ── E12: constructor, biblioteca y tableros por rol ───────────
export const useBuilder = (definition: BuilderDefinition | null, filters: ReportFilters) =>
  useQuery({
    queryKey: ['reports', 'builder', definition, filters],
    queryFn: () =>
      api<Report>('reports/builder', { method: 'POST', body: { definition, filters } }),
    placeholderData: keepPreviousData,
    enabled: definition !== null,
  });

export const useSavedReports = () =>
  useQuery({
    queryKey: ['reports', 'saved'],
    queryFn: () => api<{ items: SavedReport[] }>('reports/saved').then((r) => r.items),
  });

export const useSavedReport = (id: string | null) =>
  useQuery({
    queryKey: ['reports', 'saved', id],
    queryFn: () => api<SavedReport>(`reports/saved/${id}`),
    enabled: !!id,
  });

export function useSaveReport() {
  const client = useQueryClient();
  return async (id: string | null, body: SaveSavedReport) => {
    const saved = await api<SavedReport>(id ? `reports/saved/${id}` : 'reports/saved', {
      method: id ? 'PUT' : 'POST',
      body,
    });
    await client.invalidateQueries({ queryKey: ['reports'] });
    return saved;
  };
}

export function useDeleteReport() {
  const client = useQueryClient();
  return async (id: string) => {
    await api(`reports/saved/${id}`, { method: 'DELETE' });
    await client.invalidateQueries({ queryKey: ['reports'] });
  };
}

export function useResetLayout() {
  const client = useQueryClient();
  return async () => {
    await api('reports/home/layout', { method: 'DELETE' });
    await client.invalidateQueries({ queryKey: ['reports', 'home'] });
  };
}

export const useRoleLayout = (roleId: string | null) =>
  useQuery({
    queryKey: ['reports', 'role-layout', roleId],
    queryFn: () => api<RoleLayout>(`reports/home/roles/${roleId}/layout`),
    enabled: !!roleId,
  });

export function useSaveRoleLayout() {
  const client = useQueryClient();
  return async (roleId: string, layout: HomeLayout | null) => {
    const saved = await api<RoleLayout>(`reports/home/roles/${roleId}/layout`, {
      method: 'PUT',
      body: { layout },
    });
    await client.invalidateQueries({ queryKey: ['reports'] });
    return saved;
  };
}
