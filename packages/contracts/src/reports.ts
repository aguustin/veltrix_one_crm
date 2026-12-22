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
    z.object({ id: z.string(), label: z.string().nullable(), values: z.array(z.number()) }),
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

export const HomeLayoutSchema = z
  .object({
    widgets: z
      .array(z.object({ id: HomeWidget, hidden: z.boolean() }).strict())
      .max(HOME_WIDGETS.length),
  })
  .strict();

export const HomeSchema = ReportSchema.extend({
  profile: HomeProfile,
  /** Widgets disponibles para el perfil, en el orden y visibilidad elegidos. */
  layout: HomeLayoutSchema.shape.widgets,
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
