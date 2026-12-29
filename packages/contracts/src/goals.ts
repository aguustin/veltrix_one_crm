import { z } from 'zod';
import { ActivityType } from './activities';
import { DealType } from './opportunities';
import { DrillSchema } from './reports';

/**
 * Objetivos (M09, E12). El avance es el indicador base de la métrica (K36) sobre el período y los
 * filtros del objetivo; el esperado y el estado, K37; la proyección, K38 (docs/indicadores.md §3.5).
 */
const Id = z.string().uuid();
const Day = z.string().date();
const Currency = z.string().regex(/^[A-Z]{3}$/);
/** Meta con hasta dos decimales, como texto para no perder precisión. */
const Target = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => /^\d{1,16}(\.\d{1,2})?$/.test(v) && Number(v) > 0, {
    params: { code: 'invalid_amount' },
  });

export const GoalMetric = z.enum([
  'won_amount',
  'won_count',
  'new_opportunities',
  'leads_converted',
  'activities_completed',
  'renewals_amount',
]);
export const GoalPeriodType = z.enum(['month', 'quarter', 'year', 'custom']);
export const GoalTeamAttribution = z.enum(['record_team', 'members']);
export const GoalStatus = z.enum(['achieved', 'on_track', 'at_risk']);

/** Indicador base de cada métrica (K36). */
export const GOAL_INDICATOR = {
  won_amount: 'K04',
  won_count: 'K05',
  new_opportunities: 'K10',
  leads_converted: 'K22',
  activities_completed: 'K26',
  renewals_amount: 'K43',
} as const satisfies Record<z.infer<typeof GoalMetric>, string>;

/** Métricas de importe: admiten moneda propia (D09). */
export const AMOUNT_GOAL_METRICS: readonly z.infer<typeof GoalMetric>[] = [
  'won_amount',
  'renewals_amount',
];

/** Filtros del objetivo que admite cada métrica (`R-FIL`). */
export const GOAL_FILTERS = {
  won_amount: ['pipelineId', 'dealType'],
  won_count: ['pipelineId', 'dealType'],
  new_opportunities: ['pipelineId', 'dealType'],
  leads_converted: [],
  activities_completed: ['activityType'],
  renewals_amount: [],
} as const satisfies Record<z.infer<typeof GoalMetric>, readonly string[]>;

/** V09: "en camino" desde este porcentaje del avance esperado. */
export const GOAL_ON_TRACK_RATIO = 0.9;

export const GoalFiltersSchema = z
  .object({
    pipelineId: Id.optional(),
    dealType: DealType.optional(),
    activityType: ActivityType.optional(),
  })
  .strict();

const Assignee = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('member'),
      /** Varios a la vez: cada uno recibe su objetivo, con la meta común o la propia. */
      members: z
        .array(z.object({ memberId: Id, target: Target.optional() }).strict())
        .min(1)
        .max(50),
    })
    .strict(),
  z.object({ type: z.literal('team'), teamId: Id, attribution: GoalTeamAttribution }).strict(),
]);

export const CreateGoalSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    metric: GoalMetric,
    periodType: GoalPeriodType,
    /** Cualquier día del período; en `custom`, el inicio. */
    periodStart: Day,
    /** Sólo en `custom`. */
    periodEnd: Day.optional(),
    target: Target,
    currency: Currency.optional(),
    assignee: Assignee,
    filters: GoalFiltersSchema.default({}),
    /** Al terminar el período se crea el siguiente. No en `custom`. */
    recurring: z.boolean().default(false),
  })
  .strict();

export const UpdateGoalSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    target: Target,
    currency: Currency.nullable().optional(),
    filters: GoalFiltersSchema.default({}),
    recurring: z.boolean(),
    version: z.number().int().positive(),
  })
  .strict();

export const GoalListQuerySchema = z
  .object({
    /** Objetivos cuyo período se superpone con `[from, to]`. Por defecto, los vigentes hoy. */
    from: Day.optional(),
    to: Day.optional(),
    ownerId: Id.optional(),
    teamId: Id.optional(),
    metric: GoalMetric.optional(),
  })
  .strict();

const Named = z.object({ id: Id, name: z.string(), active: z.boolean() });

export const GoalSchema = z.object({
  id: Id,
  name: z.string(),
  metric: GoalMetric,
  indicator: z.string(),
  unit: z.enum(['amount', 'count']),
  periodType: GoalPeriodType,
  periodStart: Day,
  periodEnd: Day,
  target: z.string(),
  /** Moneda de la meta; null = la base. */
  currency: z.string().nullable(),
  /** Meta en la moneda base (null: sin tasa al inicio del período). */
  targetBase: z.number().nullable(),
  assignee: z.object({ type: z.enum(['member', 'team']) }).merge(Named),
  teamAttribution: GoalTeamAttribution.nullable(),
  filters: GoalFiltersSchema,
  recurring: z.boolean(),
  /** K36: valor actual del indicador base. null: no se puede calcular (sin moneda base, sin permiso). */
  actual: z.number().nullable(),
  /** K37 lineal. */
  expected: z.number().nullable(),
  progress: z.number().nullable(),
  status: GoalStatus.nullable(),
  /** K38; siempre se rotula como proyección. */
  projection: z.number().nullable(),
  excluded: z.number(),
  drill: DrillSchema.nullable(),
  /** El período no empezó todavía. */
  upcoming: z.boolean(),
  canEdit: z.boolean(),
  canDelete: z.boolean(),
  version: z.number(),
});

export const GoalListSchema = z.object({
  baseCurrency: z.string().nullable(),
  scope: z.enum(['own', 'team', 'org']),
  items: z.array(GoalSchema),
});

export const GoalDetailSchema = GoalSchema.extend({
  /** Acumulado al cierre de cada día (snapshots) y hoy; el esperado es lineal. */
  evolution: z.array(z.object({ day: Day, actual: z.number(), expected: z.number() })),
  /** Objetivos de equipo: aporte de cada miembro actual; `others` es lo que suma el equipo sin ellos. */
  contribution: z.array(Named.extend({ actual: z.number().nullable() })),
  others: z.number().nullable(),
  /**
   * Objetivos de oportunidades: las que componen el avance (hasta 500), con el valor que aporta cada
   * una. Las que no suman importe (`I-AMT`) aparecen con valor null.
   */
  records: z.array(z.object({ id: Id, name: z.string(), value: z.number().nullable(), day: Day })),
  recordsTruncated: z.boolean(),
});

export type GoalMetric = z.infer<typeof GoalMetric>;
export type GoalPeriodType = z.infer<typeof GoalPeriodType>;
export type GoalTeamAttribution = z.infer<typeof GoalTeamAttribution>;
export type GoalStatus = z.infer<typeof GoalStatus>;
export type GoalFilters = z.infer<typeof GoalFiltersSchema>;
export type CreateGoal = z.input<typeof CreateGoalSchema>;
export type UpdateGoal = z.input<typeof UpdateGoalSchema>;
export type GoalListQuery = z.infer<typeof GoalListQuerySchema>;
export type Goal = z.infer<typeof GoalSchema>;
export type GoalList = z.infer<typeof GoalListSchema>;
export type GoalDetail = z.infer<typeof GoalDetailSchema>;
