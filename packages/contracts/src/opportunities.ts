import { z } from 'zod';
import { BULK_LIMIT, CustomerRefSchema, CustomRefsSchema } from './customers';
import { MemberRefSchema } from './customization';
import { OpportunityRiskSchema } from './intelligence';
import { FiltersSchema, SortSchema, type FilterType } from './filters';
import { pageSchema } from './pagination';
import { CategoryColor } from './settings';

export { PipelineSchema, PipelineStageSchema, StageCategory } from './settings';

const Id = z.string().uuid();
const Version = z.number().int().positive();
const text = (max: number) => z.string().trim().max(max);
/** En una edición, la cadena vacía borra el dato. */
const optionalText = (max: number) =>
  text(max)
    .nullish()
    .transform((v) => (v === '' ? null : v));
const Label = z.object({
  es: z.string().trim().min(1).max(80),
  en: z.string().trim().min(1).max(80).optional(),
});
const Currency = z.string().regex(/^[A-Z]{3}$/);
/** Fecha sin hora (AAAA-MM-DD). */
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** Importe con hasta dos decimales, como texto para no perder precisión. */
const Amount = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => /^\d{1,16}(\.\d{1,2})?$/.test(v), { params: { code: 'invalid_amount' } });
const Probability = z.number().int().min(0).max(100);

// ── Configuración de pipelines ─────────────────────────────────
export const CreatePipelineSchema = z
  .object({
    name: Label,
    teamIds: z.array(Id).max(100).default([]),
    /** Copia las etapas de otro pipeline (acción "Duplicar"). */
    copyFromId: Id.optional(),
  })
  .strict();

export const UpdatePipelineSchema = z
  .object({
    name: Label.optional(),
    teamIds: z.array(Id).max(100).optional(),
    isDefault: z.literal(true).optional(),
    version: Version,
  })
  .strict();

/**
 * Archivar exige que no tenga oportunidades abiertas, o moverlas a otro pipeline indicando a qué
 * etapa abierta va cada etapa abierta actual.
 */
export const ArchivePipelineSchema = z
  .object({
    moveTo: z
      .object({ pipelineId: Id, stages: z.record(Id, Id) })
      .strict()
      .optional(),
    version: Version,
  })
  .strict();

export const ReorderSchema = z.object({ ids: z.array(Id).min(1).max(100) }).strict();

/** Se crean etapas abiertas; ganada y perdida son únicas y fijas. */
export const CreateStageSchema = z
  .object({
    name: Label,
    probability: Probability,
    stallAfterDays: z.number().int().min(1).max(3650).nullable().default(null),
    isCommit: z.boolean().default(false),
    color: CategoryColor.nullable().default(null),
  })
  .strict();

export const UpdateStageSchema = z
  .object({
    name: Label.optional(),
    /** Sólo en etapas abiertas. */
    probability: Probability.optional(),
    stallAfterDays: z.number().int().min(1).max(3650).nullable().optional(),
    isCommit: z.boolean().optional(),
    color: CategoryColor.nullable().optional(),
    version: Version,
  })
  .strict();

/** Una etapa con oportunidades abiertas se elimina moviéndolas a otra etapa abierta. */
export const DeleteStageSchema = z.object({ moveToStageId: Id.optional() }).strict();

// ── Escritura ──────────────────────────────────────────────────
export const DealType = z.enum(['new_business', 'renewal', 'upsell', 'cross_sell']);
export type DealType = z.infer<typeof DealType>;
export const OpportunityStatus = z.enum(['open', 'won', 'lost']);
export type OpportunityStatus = z.infer<typeof OpportunityStatus>;

const opportunityFields = {
  name: text(300).min(1),
  partyId: Id,
  primaryContactId: Id.nullish(),
  dealType: DealType,
  amount: Amount.nullish(),
  currency: Currency.nullish(),
  /** Requiere `opportunities.edit_probability`. null vuelve a la de la etapa. */
  probabilityOverride: Probability.nullish(),
  expectedCloseDate: Day.nullish(),
  sourceId: Id.nullish(),
  tagIds: z.array(Id).max(50),
  /** Por clave de campo. Al editar se combinan con los actuales; null borra el valor. */
  customFields: z.record(z.unknown()),
};

export const CreateOpportunitySchema = z
  .object(opportunityFields)
  .partial()
  .required({ name: true, partyId: true })
  .extend({
    /** Por defecto, el predeterminado disponible para el equipo. */
    pipelineId: Id.optional(),
    /** Una etapa abierta; por defecto, la primera. */
    stageId: Id.optional(),
    ownerId: Id.optional(),
    teamId: Id.nullish(),
    /** Personas con rol en la oportunidad. */
    contacts: z
      .array(z.object({ personId: Id, roleId: Id.nullish() }).strict())
      .max(50)
      .default([]),
  })
  .strict();

export const UpdateOpportunitySchema = z
  .object(opportunityFields)
  .partial()
  .extend({ version: Version })
  .strict();

export const TransferOpportunitySchema = z
  .object({ ownerId: Id.optional(), teamId: Id.nullable().optional(), version: Version })
  .strict()
  .refine((t) => t.ownerId !== undefined || t.teamId !== undefined, {
    message: 'Nothing to change',
  });

/** Mueve a otra etapa abierta del mismo pipeline. */
export const MoveStageSchema = z.object({ stageId: Id, version: Version }).strict();

/** Cambia de pipeline: la etapa debe ser abierta y del pipeline nuevo. */
export const ChangePipelineSchema = z
  .object({ pipelineId: Id, stageId: Id, version: Version })
  .strict();

/** Qué hacer con las actividades pendientes vinculadas al cerrar (F07). */
export const OpenActivitiesChoice = z.enum(['keep', 'cancel']);

export const WinOpportunitySchema = z
  .object({
    /** Por defecto, hoy. No puede ser futura. */
    closedOn: Day.optional(),
    /** Importe final; si se omite, se conserva el actual. */
    amount: Amount.nullish(),
    currency: Currency.nullish(),
    /** D03: el cliente pasa a "cliente". La casilla viene marcada. */
    markCustomer: z.boolean().default(true),
    openActivities: OpenActivitiesChoice.default('keep'),
    version: Version,
  })
  .strict();

export const LoseOpportunitySchema = z
  .object({
    reasonId: Id,
    comment: optionalText(2000),
    closedOn: Day.optional(),
    /** Crea una tarea de recontacto para el responsable en esa fecha. */
    recontactOn: Day.nullish(),
    openActivities: OpenActivitiesChoice.default('keep'),
    version: Version,
  })
  .strict();

/** Reabrir exige `opportunities.reopen` y elegir una etapa abierta. */
export const ReopenOpportunitySchema = z.object({ stageId: Id, version: Version }).strict();

export const AddOpportunityContactSchema = z
  .object({ personId: Id, roleId: Id.nullish() })
  .strict();
export const UpdateOpportunityContactSchema = z.object({ roleId: Id.nullable() }).strict();

// ── Listado ────────────────────────────────────────────────────
export const OpportunityTab = z.enum([
  'open',
  'mine',
  'stalled',
  'closing_this_month',
  'no_next_activity',
  'won',
  'lost',
  'all',
]);
export type OpportunityTab = z.infer<typeof OpportunityTab>;

export const OPPORTUNITY_FILTERS = {
  stageId: 'select',
  ownerId: 'select',
  teamId: 'select',
  partyId: 'select',
  dealType: 'select',
  sourceId: 'select',
  lostReasonId: 'select',
  tagId: 'select',
  currency: 'select',
  amount: 'number',
  expectedCloseDate: 'date',
  closedAt: 'date',
  createdAt: 'date',
  stageEnteredAt: 'date',
  nextActivityAt: 'date',
  lastInteractionAt: 'date',
  /** E18: en riesgo. */
  atRisk: 'boolean',
} as const satisfies Record<string, FilterType>;

export const OPPORTUNITY_SORTS = [
  'name',
  'amount',
  'expectedCloseDate',
  'closedAt',
  'createdAt',
  'updatedAt',
  'stageEnteredAt',
  'nextActivityAt',
  'lastInteractionAt',
] as const;

export const OpportunityQuerySchema = z
  .object({
    /** Sin pipeline: todos (sólo en Tabla). */
    pipelineId: Id.optional(),
    tab: OpportunityTab.default('open'),
    q: text(200).optional(),
    filters: FiltersSchema,
    sort: z.array(SortSchema).max(3).default([]),
    cursor: z.string().max(2000).optional(),
    limit: z.number().int().min(1).max(200).default(50),
  })
  .strict();

/** Kanban: columnas por etapa abierta, cada una con su primera página. */
export const OpportunityBoardQuerySchema = OpportunityQuerySchema.omit({
  cursor: true,
  limit: true,
  sort: true,
})
  .extend({ pipelineId: Id, perStage: z.number().int().min(1).max(100).default(30) })
  .strict();

/** Referencia a una oportunidad. Fuera de alcance sólo lleva el nombre (D25). */
export const OpportunityRefSchema = z.object({
  id: Id,
  name: z.string(),
  restricted: z.boolean(),
});

const TeamRef = z.object({ id: Id, name: z.string() });

/** Importe en moneda base: congelado en las cerradas; a la tasa vigente en las abiertas (D09). */
const BaseAmount = z.object({
  value: z.string().nullable(),
  /** Sin tasa: el importe no se suma (`I-FX`). */
  missingRate: z.boolean(),
  /** La tasa usada tiene más de 31 días (V04). */
  staleRate: z.boolean(),
});

export const OpportunityRowSchema = z.object({
  id: Id,
  name: z.string(),
  party: CustomerRefSchema,
  primaryContact: CustomerRefSchema.nullable(),
  pipelineId: Id,
  stageId: Id,
  status: OpportunityStatus,
  dealType: DealType,
  amount: z.string().nullable(),
  currency: z.string().nullable(),
  amountBase: BaseAmount,
  /** Efectiva: la propia o la de la etapa. */
  probability: z.number().int(),
  probabilityOverride: z.number().int().nullable(),
  expectedCloseDate: z.string().nullable(),
  closedAt: z.string().nullable(),
  lostReasonId: Id.nullable(),
  sourceId: Id.nullable(),
  owner: MemberRefSchema,
  team: TeamRef.nullable(),
  tagIds: z.array(Id),
  customFields: z.record(z.unknown()),
  /** Nombres de los usuarios y clientes que aparecen en sus campos personalizados. */
  customRefs: CustomRefsSchema,
  stageEnteredAt: z.string(),
  isStalled: z.boolean(),
  stalledSince: z.string().nullable(),
  /** E18 (D36). */
  risk: OpportunityRiskSchema,
  nextActivityAt: z.string().nullable(),
  lastInteractionAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: Version,
});

/** Sumas en moneda base de lo que se puede valuar. */
const Totals = z.object({
  count: z.number().int(),
  amountBase: z.string(),
  weightedBase: z.string(),
  /** Sin importe (`I-AMT`) o sin tasa (`I-FX`): cuentan pero no suman. */
  withoutAmount: z.number().int(),
  withoutRate: z.number().int(),
});

export const OpportunityPageSchema = pageSchema(OpportunityRowSchema).extend({
  total: z.number().int().nullable(),
  totalCapped: z.boolean(),
});

export const OpportunityBoardSchema = z.object({
  baseCurrency: z.string().nullable(),
  stages: z.array(
    z.object({
      stageId: Id,
      totals: Totals,
      items: z.array(OpportunityRowSchema),
      nextCursor: z.string().nullable(),
    }),
  ),
});

export const OpportunityContactSchema = z.object({
  id: Id,
  person: CustomerRefSchema,
  roleId: Id.nullable(),
  isPrimary: z.boolean(),
  jobTitle: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
});

export const OpportunitySchema = OpportunityRowSchema.extend({
  fxRate: z.string().nullable(),
  closeComment: z.string().nullable(),
  closedBy: MemberRefSchema.nullable(),
  sourceLead: z.object({ id: Id, name: z.string(), restricted: z.boolean() }).nullable(),
  ownerAtClose: MemberRefSchema.nullable(),
  contacts: z.array(OpportunityContactSchema),
  createdBy: MemberRefSchema.nullable(),
  /** El contacto principal no está relacionado con el cliente: aviso, no error. */
  contactWarning: z.boolean(),
  /** E9: servicio cuya renovación gestiona. Sin permiso sobre servicios, null. */
  renewal: z
    .object({ id: Id, serviceId: Id, serviceName: z.string(), dueDate: z.string() })
    .nullable(),
  can: z.object({
    edit: z.boolean(),
    delete: z.boolean(),
    assign: z.boolean(),
    editProbability: z.boolean(),
    reopen: z.boolean(),
  }),
});

export const StageHistoryEntrySchema = z.object({
  id: Id,
  pipelineId: Id,
  fromStageId: Id.nullable(),
  toStageId: Id,
  changedAt: z.string(),
  changedBy: MemberRefSchema.nullable(),
  /** Tiempo en la etapa anterior. */
  secondsInPreviousStage: z.number().int().nullable(),
});

// ── Acciones masivas ───────────────────────────────────────────
export const BulkOpportunitiesSchema = z
  .object({
    ids: z
      .array(Id)
      .min(1)
      .max(BULK_LIMIT)
      .transform((ids) => [...new Set(ids)]),
    action: z.discriminatedUnion('type', [
      z
        .object({
          type: z.literal('assign'),
          ownerId: Id.optional(),
          teamId: Id.nullable().optional(),
        })
        .strict(),
      /** Etapa abierta: sólo cambian las del mismo pipeline. */
      z.object({ type: z.literal('stage'), stageId: Id }).strict(),
      z.object({ type: z.literal('close_date'), expectedCloseDate: Day.nullable() }).strict(),
      z
        .object({
          type: z.literal('tags'),
          add: z.array(Id).max(20).default([]),
          remove: z.array(Id).max(20).default([]),
        })
        .strict(),
      z.object({ type: z.literal('delete') }).strict(),
      z.object({ type: z.literal('restore') }).strict(),
    ]),
  })
  .strict();

export const OpportunityTrashItemSchema = z.object({
  id: Id,
  name: z.string(),
  deletedAt: z.string(),
  deletedBy: MemberRefSchema.nullable(),
  purgeAt: z.string(),
});

// ── Vista Pipeline (K14, K15) ──────────────────────────────────
export const PipelineSummaryQuerySchema = z
  .object({
    pipelineId: Id,
    /** Período de las transiciones, en la zona de la organización. */
    from: Day,
    to: Day,
    q: text(200).optional(),
    filters: FiltersSchema,
  })
  .strict();

export const PipelineSummarySchema = z.object({
  baseCurrency: z.string().nullable(),
  stages: z.array(
    z.object({
      stageId: Id,
      /** Abiertas hoy en la etapa (K01, K02, K03). */
      totals: Totals,
      /** K15: entraron en el período / de ésas, avanzaron. */
      entered: z.number().int(),
      advanced: z.number().int(),
      /** K14: mediana y promedio de las permanencias que terminaron en el período. */
      medianSeconds: z.number().int().nullable(),
      averageSeconds: z.number().int().nullable(),
      stays: z.number().int(),
    }),
  ),
});

// ── Pronóstico (D10 P1: K04, K16, K17) ─────────────────────────
export const ForecastQuerySchema = z
  .object({
    periodType: z.enum(['month', 'quarter']).default('month'),
    /** Primer período: el que contiene esta fecha. Por defecto, el actual. */
    from: Day.optional(),
    periods: z.coerce.number().int().min(1).max(12).default(3),
    groupBy: z.enum(['owner', 'team']).default('owner'),
    pipelineId: Id.optional(),
    dealType: DealType.optional(),
  })
  .strict();

const ForecastCell = z.object({
  /** K04: ganado en el período. */
  won: z.string(),
  /** K16: abiertas en etapas de compromiso con cierre estimado en el período. null: período pasado, sin snapshot. */
  commit: z.string().nullable(),
  /** K17: ganado + abiertas ponderadas con cierre estimado entre hoy y el fin del período. */
  weighted: z.string(),
  /** Abiertas con cierre estimado en el período, sin ponderar. null: período pasado, sin snapshot. */
  pipeline: z.string().nullable(),
  /** E12: meta de los objetivos de importe ganado de ese período (individuales o de equipo). */
  target: z.string().nullable(),
  /** E12 (D10): ajuste de supervisión vigente; nunca reemplaza lo calculado. */
  adjusted: z
    .object({
      amount: z.string(),
      comment: z.string(),
      by: z.object({ id: Id, name: z.string() }),
      at: z.string(),
    })
    .nullable(),
});

export const ForecastSchema = z.object({
  baseCurrency: z.string().nullable(),
  periods: z.array(z.object({ start: Day, end: Day, label: z.string(), isPast: z.boolean() })),
  rows: z.array(
    z.object({
      /** Responsable o equipo; null: sin equipo. */
      group: z.object({ id: Id, name: z.string(), active: z.boolean() }).nullable(),
      cells: z.array(ForecastCell),
      /** Quien consulta puede ajustar esta fila (períodos en curso o futuros). */
      canAdjust: z.boolean(),
    }),
  ),
  totals: z.array(ForecastCell),
  /** Excluidas de las sumas (`R-INC`). */
  excluded: z.object({
    withoutDate: z.number().int(),
    withoutAmount: z.number().int(),
    withoutRate: z.number().int(),
    overdue: z.number().int(),
  }),
  staleRate: z.boolean(),
  /** Los períodos pasados toman comprometido y pipeline del snapshot de su último día. */
  snapshotDays: z.array(Day.nullable()),
});

/** D10: ajuste de supervisión de una celda (período × responsable o equipo). */
export const ForecastAdjustSchema = z
  .object({
    periodType: z.enum(['month', 'quarter']),
    periodStart: Day,
    groupBy: z.enum(['owner', 'team']),
    groupId: Id,
    /** null: quita el ajuste. */
    amount: Amount.nullable(),
    comment: z.string().trim().min(1).max(500),
  })
  .strict();

export const ForecastCellQuerySchema = z
  .object({
    periodType: z.enum(['month', 'quarter']),
    periodStart: Day,
    groupBy: z.enum(['owner', 'team']).optional(),
    groupId: Id.optional(),
    pipelineId: Id.optional(),
    dealType: DealType.optional(),
  })
  .strict();

export const ForecastAdjustmentSchema = z.object({
  id: Id,
  amount: z.string().nullable(),
  comment: z.string(),
  by: z.object({ id: Id, name: z.string() }),
  at: z.string(),
});

/** Evolución diaria del pronóstico del período (ForecastSnapshot) y la meta. */
export const ForecastHistorySchema = z.object({
  baseCurrency: z.string().nullable(),
  target: z.string().nullable(),
  days: z.array(
    z.object({
      day: Day,
      won: z.string(),
      commit: z.string(),
      weighted: z.string(),
      pipeline: z.string(),
    }),
  ),
});

export type ForecastAdjust = z.input<typeof ForecastAdjustSchema>;
export type ForecastCellQuery = z.infer<typeof ForecastCellQuerySchema>;
export type ForecastAdjustment = z.infer<typeof ForecastAdjustmentSchema>;
export type ForecastHistory = z.infer<typeof ForecastHistorySchema>;
export type CreatePipeline = z.infer<typeof CreatePipelineSchema>;
export type UpdatePipeline = z.infer<typeof UpdatePipelineSchema>;
export type ArchivePipeline = z.infer<typeof ArchivePipelineSchema>;
export type CreateStage = z.infer<typeof CreateStageSchema>;
export type UpdateStage = z.infer<typeof UpdateStageSchema>;
export type DeleteStage = z.infer<typeof DeleteStageSchema>;
export type CreateOpportunity = z.infer<typeof CreateOpportunitySchema>;
export type UpdateOpportunity = z.infer<typeof UpdateOpportunitySchema>;
export type TransferOpportunity = z.infer<typeof TransferOpportunitySchema>;
export type MoveStage = z.infer<typeof MoveStageSchema>;
export type ChangePipeline = z.infer<typeof ChangePipelineSchema>;
export type WinOpportunity = z.infer<typeof WinOpportunitySchema>;
export type LoseOpportunity = z.infer<typeof LoseOpportunitySchema>;
export type ReopenOpportunity = z.infer<typeof ReopenOpportunitySchema>;
export type AddOpportunityContact = z.infer<typeof AddOpportunityContactSchema>;
export type OpportunityQuery = z.infer<typeof OpportunityQuerySchema>;
export type OpportunityBoardQuery = z.infer<typeof OpportunityBoardQuerySchema>;
export type OpportunityRef = z.infer<typeof OpportunityRefSchema>;
export type OpportunityRow = z.infer<typeof OpportunityRowSchema>;
export type OpportunityPage = z.infer<typeof OpportunityPageSchema>;
export type OpportunityBoard = z.infer<typeof OpportunityBoardSchema>;
export type OpportunityDto = z.infer<typeof OpportunitySchema>;
export type OpportunityContactDto = z.infer<typeof OpportunityContactSchema>;
export type StageHistoryEntry = z.infer<typeof StageHistoryEntrySchema>;
export type BulkOpportunities = z.infer<typeof BulkOpportunitiesSchema>;
export type OpportunityTrashItem = z.infer<typeof OpportunityTrashItemSchema>;
export type PipelineSummaryQuery = z.infer<typeof PipelineSummaryQuerySchema>;
export type PipelineSummary = z.infer<typeof PipelineSummarySchema>;
export type ForecastQuery = z.infer<typeof ForecastQuerySchema>;
export type Forecast = z.infer<typeof ForecastSchema>;
export type OpportunityTotals = z.infer<typeof Totals>;
