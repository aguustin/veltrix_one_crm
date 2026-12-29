import { z } from 'zod';
import { FilterConditionSchema } from './filters';
import { DealType } from './opportunities';

/**
 * Reportes e Inicio (M01, M10). Cada cifra es un indicador de docs/indicadores.md, identificado por
 * su código (`K01`…); ninguna pantalla calcula por su cuenta.
 */
const Id = z.string().uuid();
const Day = z.string().date();

export const REPORT_SECTIONS = [
  'summary',
  'pipeline',
  'performance',
  'activity',
  'losses',
  /** E9: requiere ver servicios. */
  'renewals',
  /** E12: K09, K14, K23 y K24 desglosados. */
  'times',
] as const;
export const ReportSection = z.enum(REPORT_SECTIONS);

/** Bloques de Inicio (docs/ux-ui.md §8). Objetivos y renovaciones son P2. */
export const HOME_WIDGETS = [
  'kpis',
  'evolution',
  'distribution',
  'agenda',
  'overdue',
  'stalled',
  'proposals',
  'leads',
  'health',
  /** E9: requiere ver servicios. */
  'renewals',
  /** E12: objetivos vigentes (K36, K37); requiere `goals.view`. */
  'goals',
  /** E12: reporte guardado fijado (`reportId`); puede haber varios. */
  'report',
] as const;
export const HomeWidget = z.enum(HOME_WIDGETS);

/** Tablero según el alcance de `reports.view`; el rol administrador tiene el suyo. */
export const HomeProfile = z.enum(['seller', 'supervisor', 'management', 'admin']);

/** Filtros comunes (`R-FIL`). El período es `[from, to]`, en días de la zona de la organización. */
export const ReportFiltersSchema = z
  .object({
    from: Day,
    to: Day,
    /** `R-CMP`: período anterior (mismo tramo si está en curso) o mismo período del año anterior. */
    compare: z.enum(['none', 'previous', 'year']).default('previous'),
    teamId: Id.optional(),
    ownerId: Id.optional(),
    pipelineId: Id.optional(),
    dealType: DealType.optional(),
    sourceId: Id.optional(),
    /** Rendimiento: filas por vendedor o por equipo. */
    groupBy: z.enum(['owner', 'team']).default('owner'),
    locale: z.enum(['es', 'en']).default('es'),
  })
  .strict();

/** Listado equivalente a una cifra: ruta, pestaña y filtros en la URL del listado. */
export const DrillSchema = z.object({
  path: z.enum([
    '/opportunities',
    '/leads',
    '/activities',
    '/proposals',
    '/customers',
    '/renewals',
  ]),
  tab: z.string().optional(),
  pipelineId: Id.optional(),
  filters: z.array(FilterConditionSchema),
});

export const MetricUnit = z.enum(['amount', 'count', 'rate', 'days', 'hours', 'seconds']);
export const MetricNote = z.enum([
  /** `I-SAMPLE` (V05). */
  'small_sample',
  /** K07 sin cierres en el período. */
  'no_closures',
  /** Stock de una fecha sin snapshot (`R-PER`). */
  'no_history',
  /** Comparación de stock sin snapshot (`R-CMP`). */
  'no_comparable',
  /** Tasa de más de 31 días (V04). */
  'stale_rate',
  /** Sólo en vivo: no admite período ni comparación. */
  'live',
  /** Alguno de los filtros activos no aplica a este indicador (`R-FIL`). */
  'not_filterable',
]);

export const MetricSchema = z.object({
  key: z.string(),
  unit: MetricUnit,
  value: z.number().nullable(),
  /** Ausente si no se compara o el indicador no admite comparación. */
  previous: z.number().nullable().optional(),
  /** Importes y cantidades en %; tasas en puntos (`R-CMP`). `new`: el anterior era 0. */
  change: z.object({ type: z.enum(['pct', 'pp', 'new']), value: z.number().nullable() }).nullable(),
  /** Sentido favorable del aumento. */
  direction: z.enum(['up', 'down', 'neutral']),
  /** Denominador de una tasa o cantidad de casos de un tiempo. */
  sample: z.number().nullable(),
  notes: z.array(MetricNote),
  /** `R-INC`: registros fuera de la suma y su listado. */
  excluded: z.number(),
  excludedDrill: DrillSchema.nullable(),
  drill: DrillSchema.nullable(),
  /** Valores de apoyo de la ficha (promedio, % abierto de la cohorte, vencidas…). */
  detail: z.record(z.string(), z.number().nullable()),
});

export const ReportColumnSchema = z.object({ key: z.string(), unit: MetricUnit });
export const ReportRowSchema = z.object({
  id: z.string(),
  /** Nombre ya traducido; null = "sin valor" (sin equipo, sin fuente…). */
  label: z.string().nullable(),
  /** Miembro sin acceso (`R-ACC`) o registro fuera de alcance. */
  inactive: z.boolean().default(false),
  cells: z.record(z.string(), z.number().nullable()),
  drill: z.record(z.string(), DrillSchema).default({}),
  /** Registro concreto (oportunidad estancada, por ejemplo). */
  href: z.string().optional(),
});
export const ReportTableSchema = z.object({
  id: z.string(),
  columns: z.array(ReportColumnSchema),
  rows: z.array(ReportRowSchema),
});

export const ReportSeriesSchema = z.object({
  id: z.string(),
  unit: MetricUnit,
  buckets: z.array(z.object({ from: Day, to: Day })),
  series: z.array(
    /** null: tramo sin casos (tiempos, E12). */
    z.object({
      id: z.string(),
      label: z.string().nullable(),
      values: z.array(z.number().nullable()),
    }),
  ),
});

export const ReportBlockSchema = z.object({
  id: z.string(),
  metrics: z.array(MetricSchema),
  tables: z.array(ReportTableSchema),
  series: z.array(ReportSeriesSchema),
});

export const ReportSchema = z.object({
  baseCurrency: z.string().nullable(),
  period: z.object({
    from: Day,
    to: Day,
    compareFrom: Day.nullable(),
    compareTo: Day.nullable(),
    inProgress: z.boolean(),
  }),
  /** Leyenda "Datos de tu alcance" (`R-ACC`). */
  scope: z.enum(['own', 'team', 'org']),
  staleRate: z.boolean(),
  blocks: z.array(ReportBlockSchema),
});

/** Hasta este número de reportes fijados en un tablero. */
export const MAX_PINNED_REPORTS = 6;

const HomeLayoutItem = z
  .object({ id: HomeWidget, hidden: z.boolean(), reportId: Id.optional() })
  .strict()
  .refine((w) => (w.id === 'report') === (w.reportId !== undefined), {
    params: { code: 'invalid' },
  });

export const HomeLayoutSchema = z
  .object({ widgets: z.array(HomeLayoutItem).max(HOME_WIDGETS.length + MAX_PINNED_REPORTS) })
  .strict();

export const BuilderChart = z.enum(['bar', 'line', 'table']);

export const HomeSchema = ReportSchema.extend({
  profile: HomeProfile,
  /** Widgets disponibles para el perfil, en el orden y visibilidad elegidos. */
  layout: z.array(
    z.object({
      id: HomeWidget,
      hidden: z.boolean(),
      reportId: Id.optional(),
      /** Reporte fijado: nombre y gráfico. */
      name: z.string().optional(),
      chart: BuilderChart.optional(),
    }),
  ),
  /** De dónde sale la disposición: propia, la del rol (E12) o la del perfil. */
  layoutSource: z.enum(['member', 'role', 'profile']),
  /** Resumen en una línea: K28, K27 y K12 propios. */
  line: z.object({
    today: z.number(),
    overdue: z.number(),
    stalled: z.number(),
    stalledAmount: z.number(),
  }),
});

/** Descarga de los datos que muestra un reporte (los ya calculados con el alcance del usuario). */
export const ReportExportSchema = z
  .object({
    format: z.enum(['csv', 'xlsx']),
    title: z.string().trim().min(1).max(120),
    headers: z.array(z.string().max(200)).min(1).max(60),
    rows: z
      .array(z.array(z.union([z.string().max(2000), z.number(), z.null()])).max(60))
      .max(5_000),
  })
  .strict();

// ── Constructor acotado (E12, R21) ─────────────────────────────
/**
 * Indicadores del catálogo que el constructor ofrece. `flow` admite la agrupación por tiempo; `stock`
 * se mide en la fecha de corte; `live` sólo en vivo. Quedan fuera los que ya son una tabla (K14,
 * K15, K42), los personales de hoy (K28) y los de administración (K44, K45).
 */
export const BUILDER_INDICATORS = {
  K01: { family: 'opportunities', kind: 'stock' },
  K02: { family: 'opportunities', kind: 'stock' },
  K03: { family: 'opportunities', kind: 'stock' },
  K04: { family: 'opportunities', kind: 'flow' },
  K05: { family: 'opportunities', kind: 'flow' },
  K06: { family: 'opportunities', kind: 'flow' },
  K07: { family: 'opportunities', kind: 'flow' },
  K07b: { family: 'opportunities', kind: 'flow' },
  K08: { family: 'opportunities', kind: 'flow' },
  K09: { family: 'opportunities', kind: 'flow' },
  K10: { family: 'created', kind: 'flow' },
  K11: { family: 'created', kind: 'flow' },
  K12: { family: 'opportunities', kind: 'stock' },
  K13: { family: 'opportunities', kind: 'live' },
  K16: { family: 'opportunities', kind: 'stock' },
  K17: { family: 'opportunities', kind: 'stock' },
  K18: { family: 'opportunities', kind: 'live' },
  K19: { family: 'leads', kind: 'flow' },
  K20: { family: 'leads', kind: 'live' },
  K21: { family: 'leads', kind: 'flow' },
  K22: { family: 'leads', kind: 'flow' },
  K23: { family: 'leads', kind: 'flow' },
  K24: { family: 'leads', kind: 'flow' },
  K25: { family: 'leads', kind: 'flow' },
  K26: { family: 'activities', kind: 'flow' },
  K27: { family: 'activities', kind: 'live' },
  K29: { family: 'activities', kind: 'flow' },
  K30: { family: 'customers', kind: 'live' },
  K31: { family: 'proposals', kind: 'flow' },
  K32: { family: 'proposals', kind: 'live' },
  K33: { family: 'proposals', kind: 'flow' },
  K35: { family: 'proposals', kind: 'flow' },
  K39: { family: 'services', kind: 'flow' },
  K40: { family: 'services', kind: 'live' },
  K41: { family: 'services', kind: 'flow' },
  K41b: { family: 'services', kind: 'flow' },
  K43: { family: 'services', kind: 'flow' },
} as const;
export type BuilderIndicator = keyof typeof BUILDER_INDICATORS;
export const BuilderIndicator = z.enum(
  Object.keys(BUILDER_INDICATORS) as [BuilderIndicator, ...BuilderIndicator[]],
);

/** Agrupaciones: las que son filtros comunes (`R-FIL`), etapa (K01–K03) y tiempo (semana o mes). */
export const BuilderDimension = z.enum([
  'owner',
  'team',
  'pipeline',
  'dealType',
  'source',
  'stage',
  'time',
]);
/** Filtros comunes que admite cada familia, igual que en la API (`reporting/metric.ts`). */
export const FAMILY_FILTERS = {
  opportunities: ['teamId', 'ownerId', 'pipelineId', 'dealType'],
  created: ['teamId', 'ownerId', 'pipelineId', 'dealType', 'sourceId'],
  leads: ['teamId', 'ownerId', 'sourceId'],
  activities: ['teamId', 'ownerId'],
  customers: ['teamId', 'ownerId'],
  proposals: ['teamId', 'ownerId', 'pipelineId'],
  services: ['teamId', 'ownerId'],
} as const;
const DIMENSION_FILTER = {
  owner: 'ownerId',
  team: 'teamId',
  pipeline: 'pipelineId',
  dealType: 'dealType',
  source: 'sourceId',
} as const;

/** Agrupaciones que admite un indicador. */
export function dimensionsOf(indicator: BuilderIndicator): BuilderDimension[] {
  const { family, kind } = BUILDER_INDICATORS[indicator];
  const filters = FAMILY_FILTERS[family] as readonly string[];
  const out = (Object.keys(DIMENSION_FILTER) as (keyof typeof DIMENSION_FILTER)[]).filter((d) =>
    filters.includes(DIMENSION_FILTER[d]),
  ) as BuilderDimension[];
  if (indicator === 'K01' || indicator === 'K02' || indicator === 'K03') out.push('stage');
  if (kind === 'flow') out.push('time');
  return out;
}

/** Filas como máximo; lo demás queda sólo en el total. */
export const BUILDER_MAX_ROWS = 60;

export const BuilderDefinitionSchema = z
  .object({
    indicator: BuilderIndicator,
    dimensions: z.array(BuilderDimension).max(2),
    /** Filtros fijos del reporte; el período lo elige quien lo mira. */
    filters: ReportFiltersSchema.pick({
      teamId: true,
      ownerId: true,
      pipelineId: true,
      dealType: true,
      sourceId: true,
    })
      .partial()
      .strict()
      .default({}),
    chart: BuilderChart,
  })
  .strict()
  .superRefine((d, ctx) => {
    const allowed = dimensionsOf(d.indicator);
    if (
      new Set(d.dimensions).size !== d.dimensions.length ||
      d.dimensions.some((x) => !allowed.includes(x))
    )
      ctx.addIssue({ code: 'custom', path: ['dimensions'], params: { code: 'unsupported' } });
    const filters = FAMILY_FILTERS[BUILDER_INDICATORS[d.indicator].family] as readonly string[];
    if (Object.keys(d.filters).some((k) => !filters.includes(k)))
      ctx.addIssue({ code: 'custom', path: ['filters'], params: { code: 'unsupported' } });
    if (d.chart === 'line' && !d.dimensions.includes('time'))
      ctx.addIssue({ code: 'custom', path: ['chart'], params: { code: 'unsupported' } });
  });

export const RunBuilderSchema = z
  .object({ definition: BuilderDefinitionSchema, filters: ReportFiltersSchema })
  .strict();

export const SavedReportVisibility = z.enum(['private', 'team', 'org']);

export const SaveSavedReportSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    definition: BuilderDefinitionSchema,
    visibility: SavedReportVisibility,
    teamId: Id.nullable().optional(),
    version: z.number().int().positive().optional(),
  })
  .strict();

export const SavedReportSchema = z.object({
  id: Id,
  name: z.string(),
  definition: BuilderDefinitionSchema,
  visibility: SavedReportVisibility,
  team: z.object({ id: Id, name: z.string() }).nullable(),
  owner: z.object({ id: Id, name: z.string(), active: z.boolean() }),
  canEdit: z.boolean(),
  updatedAt: z.string(),
  version: z.number(),
});

/** Tablero por defecto de un rol (E12). */
export const RoleLayoutSchema = z.object({
  roleId: Id,
  /** Perfil que el rol recibe, según su alcance de `reports.view`. null: el rol no ve reportes. */
  profile: HomeProfile.nullable(),
  /** Widgets que el perfil admite. */
  available: z.array(HomeWidget),
  /** null: el rol usa el tablero del perfil. */
  widgets: HomeLayoutSchema.shape.widgets.nullable(),
  pinnable: z.array(z.object({ id: Id, name: z.string() })),
});

export type BuilderDimension = z.infer<typeof BuilderDimension>;
export type BuilderChart = z.infer<typeof BuilderChart>;
export type BuilderDefinition = z.infer<typeof BuilderDefinitionSchema>;
export type RunBuilder = z.input<typeof RunBuilderSchema>;
export type SavedReportVisibility = z.infer<typeof SavedReportVisibility>;
export type SaveSavedReport = z.input<typeof SaveSavedReportSchema>;
export type SavedReport = z.infer<typeof SavedReportSchema>;
export type RoleLayout = z.infer<typeof RoleLayoutSchema>;
export type ReportSection = z.infer<typeof ReportSection>;
export type HomeWidget = z.infer<typeof HomeWidget>;
export type HomeProfile = z.infer<typeof HomeProfile>;
export type ReportFilters = z.infer<typeof ReportFiltersSchema>;
export type Drill = z.infer<typeof DrillSchema>;
export type MetricUnit = z.infer<typeof MetricUnit>;
export type MetricNote = z.infer<typeof MetricNote>;
export type Metric = z.infer<typeof MetricSchema>;
export type ReportColumn = z.infer<typeof ReportColumnSchema>;
export type ReportRow = z.infer<typeof ReportRowSchema>;
export type ReportTable = z.infer<typeof ReportTableSchema>;
export type ReportSeries = z.infer<typeof ReportSeriesSchema>;
export type ReportBlock = z.infer<typeof ReportBlockSchema>;
export type Report = z.infer<typeof ReportSchema>;
export type HomeLayout = z.infer<typeof HomeLayoutSchema>;
export type Home = z.infer<typeof HomeSchema>;
export type ReportExport = z.infer<typeof ReportExportSchema>;
