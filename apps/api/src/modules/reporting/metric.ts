import type { Drill, Metric, MetricNote, MetricUnit, ReportFilters } from '@crm/contracts';

/** `I-SAMPLE` (V05): una tasa o un tiempo con menos casos se muestra con advertencia. */
export const SMALL_SAMPLE = 5;

export type FilterKey = 'teamId' | 'ownerId' | 'pipelineId' | 'dealType' | 'sourceId';
const FILTER_KEYS: FilterKey[] = ['teamId', 'ownerId', 'pipelineId', 'dealType', 'sourceId'];

/** Filtros que admite cada familia de indicadores (`R-FIL`). */
export const SUPPORTS = {
  opportunities: ['teamId', 'ownerId', 'pipelineId', 'dealType'],
  created: ['teamId', 'ownerId', 'pipelineId', 'dealType', 'sourceId'],
  leads: ['teamId', 'ownerId', 'sourceId'],
  activities: ['teamId', 'ownerId'],
  customers: ['teamId', 'ownerId'],
  proposals: ['teamId', 'ownerId', 'pipelineId'],
  services: ['teamId', 'ownerId'],
  none: [],
} as const satisfies Record<string, readonly FilterKey[]>;
export type Family = keyof typeof SUPPORTS;

/** Un filtro activo que el indicador no admite no se ignora en silencio: el valor queda vacío. */
export const unsupported = (filters: ReportFilters, family: Family): boolean =>
  FILTER_KEYS.some(
    (k) => filters[k] !== undefined && !(SUPPORTS[family] as readonly FilterKey[]).includes(k),
  );

export interface MetricInput {
  value: number | null;
  /** undefined: sin comparación. */
  previous?: number | null;
  sample?: number | null;
  notes?: MetricNote[];
  excluded?: number;
  excludedDrill?: Drill | null;
  drill?: Drill | null;
  detail?: Record<string, number | null>;
}

const round = (v: number | null, unit: MetricUnit) =>
  v === null ? null : unit === 'rate' ? Math.round(v * 10_000) / 10_000 : Math.round(v * 100) / 100;

/** Variación `R-CMP`: % en importes y cantidades, puntos en tasas; "nuevo" si el anterior es 0. */
function changeOf(unit: MetricUnit, value: number | null, previous: number | null | undefined) {
  if (previous === undefined || previous === null || value === null) return null;
  if (unit === 'rate')
    return { type: 'pp' as const, value: Math.round((value - previous) * 1000) / 10 };
  if (previous === 0)
    return value === 0 ? { type: 'pct' as const, value: 0 } : { type: 'new' as const, value: null };
  return {
    type: 'pct' as const,
    value: Math.round(((value - previous) / Math.abs(previous)) * 1000) / 10,
  };
}

export function metric(
  key: string,
  unit: MetricUnit,
  direction: Metric['direction'],
  input: MetricInput,
): Metric {
  const notes = [...(input.notes ?? [])];
  const sample = input.sample ?? null;
  if (sample !== null && sample > 0 && sample < SMALL_SAMPLE && !notes.includes('small_sample')) {
    notes.push('small_sample');
  }
  const value = round(input.value, unit);
  const previous = input.previous === undefined ? undefined : round(input.previous, unit);
  return {
    key,
    unit,
    value,
    ...(previous === undefined ? {} : { previous }),
    change: changeOf(unit, value, previous),
    direction,
    sample,
    notes,
    excluded: input.excluded ?? 0,
    excludedDrill: input.excluded ? (input.excludedDrill ?? null) : null,
    drill: input.drill ?? null,
    detail: input.detail ?? {},
  };
}

/** Indicador que no admite alguno de los filtros activos. */
export const notFilterable = (key: string, unit: MetricUnit, direction: Metric['direction']) =>
  metric(key, unit, direction, { value: null, notes: ['not_filterable'] });

export const ratio = (num: number, den: number): number | null => (den > 0 ? num / den : null);
