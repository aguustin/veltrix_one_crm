import { z } from 'zod';
import { ProductRecurrence } from './catalog';
import { CustomerRefSchema } from './customers';
import { MemberRefSchema } from './customization';
import { OpportunityRefSchema } from './opportunities';
import { pageSchema } from './pagination';

/** Ciclo de vida y renovaciones (E9): servicios contratados, períodos, renovaciones y salud (D04). */

const Id = z.string().uuid();
const Version = z.number().int().positive();
const text = (max: number) => z.string().trim().max(max);
const optionalText = (max: number) =>
  text(max)
    .nullish()
    .transform((v) => (v === '' ? null : v));
const Currency = z.string().regex(/^[A-Z]{3}$/);
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Amount = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => /^\d{1,16}(\.\d{1,2})?$/.test(v), { params: { code: 'invalid_amount' } });
const TermMonths = z.number().int().min(1).max(120);
const NoticeDays = z.number().int().min(0).max(365);

/** `renewed` del modelo no se usa: el servicio renovado sigue activo con un período nuevo. */
export const ServiceStatus = z.enum(['active', 'expiring', 'expired', 'not_renewed', 'cancelled']);
export const RenewalMode = z.enum(['manual', 'automatic_informative']);
export const RenewalStatus = z.enum([
  'upcoming',
  'in_progress',
  'renewed',
  'not_renewed',
  'cancelled',
]);
export const HealthStatus = z.enum(['active', 'inactive', 'at_risk']);
export type ServiceStatus = z.infer<typeof ServiceStatus>;
export type RenewalMode = z.infer<typeof RenewalMode>;
export type RenewalStatus = z.infer<typeof RenewalStatus>;
export type HealthStatus = z.infer<typeof HealthStatus>;

/** Renovaciones aún sin decidir. */
export const OPEN_RENEWAL_STATUSES: readonly RenewalStatus[] = ['upcoming', 'in_progress'];

// ── Salud (D04) ────────────────────────────────────────────────
/** Umbrales configurables por organización. */
export const HealthRulesSchema = z
  .object({
    /** En riesgo: servicio vigente sin interacción en N días. */
    atRiskNoInteractionDays: z.number().int().min(1).max(730),
    /** En riesgo: renovación vencida hace más de N días sin gestionar (0 = desde el día siguiente). */
    overdueRenewalGraceDays: z.number().int().min(0).max(365),
    /** Activo: venta ganada en los últimos N meses. También fija el plazo de "ex cliente". */
    activeWonMonths: z.number().int().min(1).max(60),
  })
  .strict();
export type HealthRules = z.infer<typeof HealthRulesSchema>;
export const DEFAULT_HEALTH_RULES: HealthRules = {
  atRiskNoInteractionDays: 60,
  overdueRenewalGraceDays: 0,
  activeWonMonths: 12,
};

/** Cada regla que se cumplió: la explicación que ve el usuario. */
export const HealthReasonSchema = z.discriminatedUnion('code', [
  z.object({
    code: z.literal('renewal_overdue'),
    days: z.number().int(),
    serviceId: Id,
    serviceName: z.string(),
  }),
  /** `days` null: nunca hubo interacción. */
  z.object({ code: z.literal('no_interaction'), days: z.number().int().nullable() }),
  z.object({ code: z.literal('live_services'), count: z.number().int() }),
  z.object({ code: z.literal('recent_win'), closedOn: Day }),
  z.object({ code: z.literal('nothing_recent'), months: z.number().int() }),
]);
export type HealthReason = z.infer<typeof HealthReasonSchema>;

export const HealthSchema = z.object({
  /** Vigente. null: el registro no es cliente. */
  status: HealthStatus.nullable(),
  isManual: z.boolean(),
  /** Lo que dicen las reglas, aunque esté fijada a mano. */
  auto: HealthStatus.nullable(),
  reasons: z.array(HealthReasonSchema),
  manual: z
    .object({
      status: HealthStatus,
      reason: z.string(),
      by: MemberRefSchema.nullable(),
      at: z.string(),
    })
    .nullable(),
  updatedAt: z.string().nullable(),
  history: z.array(
    z.object({
      from: HealthStatus.nullable(),
      to: HealthStatus.nullable(),
      manual: z.boolean(),
      changedAt: z.string(),
      changedBy: MemberRefSchema.nullable(),
    }),
  ),
  can: z.object({ edit: z.boolean() }),
});
export type HealthDto = z.infer<typeof HealthSchema>;

/** Fijar a mano (con motivo) o volver al cálculo (`status: null`). */
export const SetHealthSchema = z.discriminatedUnion('mode', [
  z
    .object({ mode: z.literal('manual'), status: HealthStatus, reason: text(500).min(1) })
    .strict(),
  z.object({ mode: z.literal('auto') }).strict(),
]);
export type SetHealth = z.infer<typeof SetHealthSchema>;

// ── Servicios ──────────────────────────────────────────────────
const ServiceFields = {
  productId: Id.nullish(),
  name: text(300).min(1),
  description: optionalText(4000),
  renewalMode: RenewalMode.default('manual'),
  /** Por defecto, el de la configuración (30 días). */
  renewalNoticeDays: NoticeDays.optional(),
  recurrence: ProductRecurrence,
  /** Por cada período de `recurrence`. */
  recurringAmount: Amount,
  currency: Currency,
};

export const CreateServiceSchema = z
  .object({
    partyId: Id,
    ...ServiceFields,
    originOpportunityId: Id.nullish(),
    originProposalLineId: Id.nullish(),
    startDate: Day,
    /** Duración de cada período. Sin duración ni fin: indefinido, sin renovaciones. */
    termMonths: TermMonths.nullish(),
    /** Fin del primer período, si no coincide con la duración. */
    endDate: Day.nullish(),
    ownerId: Id.optional(),
    teamId: Id.nullish(),
  })
  .strict()
  .refine((s) => !s.endDate || s.endDate >= s.startDate, {
    path: ['endDate'],
    params: { code: 'before_start' },
  })
  .refine((s) => s.renewalMode === 'manual' || Boolean(s.termMonths), {
    path: ['termMonths'],
    params: { code: 'required_for_automatic' },
  });
export type CreateService = z.infer<typeof CreateServiceSchema>;

/** F08: varios a la vez (desde un cierre ganado o desde las líneas de una propuesta). */
export const CreateServicesSchema = z
  .object({ services: z.array(CreateServiceSchema).min(1).max(50) })
  .strict();
export type CreateServices = z.infer<typeof CreateServicesSchema>;

export const UpdateServiceSchema = z
  .object({
    productId: Id.nullish(),
    name: text(300).min(1).optional(),
    description: optionalText(4000),
    renewalMode: RenewalMode.optional(),
    renewalNoticeDays: NoticeDays.optional(),
    termMonths: TermMonths.nullish(),
    recurrence: ProductRecurrence.optional(),
    /** Corrigen el período en curso mientras su renovación no esté decidida. */
    recurringAmount: Amount.optional(),
    currency: Currency.optional(),
    endDate: Day.nullish(),
    ownerId: Id.optional(),
    teamId: Id.nullish(),
    version: Version,
  })
  .strict();
export type UpdateService = z.infer<typeof UpdateServiceSchema>;

export const CancelServiceSchema = z
  .object({ reasonId: Id, comment: optionalText(2000), version: Version })
  .strict();
export type CancelService = z.infer<typeof CancelServiceSchema>;

export const ServiceTermSchema = z.object({
  id: Id,
  termNumber: z.number().int(),
  startDate: Day,
  endDate: Day.nullable(),
  /** Importe del período completo. */
  amount: z.string(),
  currency: z.string(),
  amountBase: z.string().nullable(),
  renewalId: Id.nullable(),
});
export type ServiceTermDto = z.infer<typeof ServiceTermSchema>;

const ServiceRef = z.object({
  id: Id,
  name: z.string(),
  recurrence: ProductRecurrence,
  renewalMode: RenewalMode,
});

export const RenewalSchema = z.object({
  id: Id,
  serviceId: Id,
  termId: Id,
  dueDate: Day,
  status: RenewalStatus,
  opportunity: OpportunityRefSchema.nullable(),
  /** Importe del período que vence y del nuevo; `variationPct` en moneda base. */
  from: z.object({ amount: z.string(), currency: z.string(), amountBase: z.string().nullable() }),
  to: z
    .object({ amount: z.string(), currency: z.string(), amountBase: z.string().nullable() })
    .nullable(),
  variationPct: z.string().nullable(),
  outcomeReasonId: Id.nullable(),
  outcomeComment: z.string().nullable(),
  isAutomatic: z.boolean(),
  decidedAt: z.string().nullable(),
  decidedBy: MemberRefSchema.nullable(),
  owner: MemberRefSchema,
  version: Version,
});
export type RenewalDto = z.infer<typeof RenewalSchema>;

export const RenewalRowSchema = RenewalSchema.extend({
  service: ServiceRef,
  party: CustomerRefSchema,
  health: HealthStatus.nullable(),
});
export type RenewalRow = z.infer<typeof RenewalRowSchema>;

export const ServiceRowSchema = z.object({
  id: Id,
  name: z.string(),
  party: CustomerRefSchema,
  product: z.object({ id: Id, name: z.string() }).nullable(),
  status: ServiceStatus,
  renewalMode: RenewalMode,
  recurrence: ProductRecurrence,
  recurringAmount: z.string(),
  currency: z.string(),
  termMonths: z.number().int().nullable(),
  currentTerm: ServiceTermSchema.nullable(),
  /** La renovación del período en curso. */
  renewal: z
    .object({
      id: Id,
      status: RenewalStatus,
      dueDate: Day,
      opportunity: OpportunityRefSchema.nullable(),
    })
    .nullable(),
  owner: MemberRefSchema,
  team: z.object({ id: Id, name: z.string() }).nullable(),
  health: HealthStatus.nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: Version,
});
export type ServiceRow = z.infer<typeof ServiceRowSchema>;

export const ServiceSchema = ServiceRowSchema.extend({
  description: z.string().nullable(),
  renewalNoticeDays: z.number().int(),
  originOpportunity: OpportunityRefSchema.nullable(),
  originProposal: z.object({ id: Id, number: z.string() }).nullable(),
  cancelledAt: z.string().nullable(),
  cancelReasonId: Id.nullable(),
  cancelComment: z.string().nullable(),
  terms: z.array(ServiceTermSchema),
  renewals: z.array(RenewalSchema),
  can: z.object({
    edit: z.boolean(),
    renew: z.boolean(),
    delete: z.boolean(),
    createOpportunity: z.boolean(),
  }),
});
export type ServiceDto = z.infer<typeof ServiceSchema>;

export const ServiceQuerySchema = z
  .object({
    q: text(200).optional(),
    status: ServiceStatus.optional(),
    partyId: Id.optional(),
    productId: Id.optional(),
    ownerId: Id.optional(),
    cursor: z.string().max(2000).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();
export type ServiceQuery = z.infer<typeof ServiceQuerySchema>;
export const ServicePageSchema = pageSchema(ServiceRowSchema);
export type ServicePage = z.infer<typeof ServicePageSchema>;

export const RenewalTab = z.enum(['upcoming', 'history']);
export const RenewalQuerySchema = z
  .object({
    tab: RenewalTab.default('upcoming'),
    /** Próximas: hasta N días; las vencidas sin decidir siempre aparecen. */
    days: z.coerce.number().int().min(1).max(365).default(90),
    ownerId: Id.optional(),
    partyId: Id.optional(),
    cursor: z.string().max(2000).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();
export type RenewalQuery = z.infer<typeof RenewalQuerySchema>;
export const RenewalPageSchema = pageSchema(RenewalRowSchema);
export type RenewalPage = z.infer<typeof RenewalPageSchema>;

/** Precarga de F08: líneas recurrentes de la propuesta aceptada o, si no hay, la oportunidad. */
export const ServiceCandidatesSchema = z.object({
  opportunity: OpportunityRefSchema,
  party: CustomerRefSchema,
  proposal: z.object({ id: Id, number: z.string() }).nullable(),
  startDate: Day,
  candidates: z.array(
    z.object({
      originProposalLineId: Id.nullable(),
      productId: Id.nullable(),
      name: z.string(),
      description: z.string().nullable(),
      recurrence: ProductRecurrence,
      recurringAmount: z.string(),
      currency: z.string(),
      termMonths: z.number().int().nullable(),
      /** Propuesta: las líneas recurrentes vienen marcadas. */
      selected: z.boolean(),
      /** Ya registrado desde esta línea u oportunidad. */
      alreadyRegistered: z.boolean(),
    }),
  ),
});
export type ServiceCandidates = z.infer<typeof ServiceCandidatesSchema>;

/** Papelera (D13): se purgan a los 30 días. */
export const ServiceTrashItemSchema = z.object({
  id: Id,
  name: z.string(),
  deletedAt: z.string(),
  deletedBy: MemberRefSchema.nullable(),
  purgeAt: z.string(),
});
export type ServiceTrashItem = z.infer<typeof ServiceTrashItemSchema>;

// ── Renovaciones ───────────────────────────────────────────────
/** F09: crea la oportunidad de tipo renovación con el importe del período actual. */
export const StartRenewalSchema = z.object({ version: Version }).strict();
export type StartRenewal = z.infer<typeof StartRenewalSchema>;

/** F09 alternativa: nuevo período sin negociación. */
export const DirectRenewalSchema = z
  .object({
    /** Por defecto, la duración del servicio. */
    termMonths: TermMonths.optional(),
    endDate: Day.optional(),
    /** Por defecto, el importe recurrente actual. */
    recurringAmount: Amount.optional(),
    currency: Currency.optional(),
    version: Version,
  })
  .strict();
export type DirectRenewal = z.infer<typeof DirectRenewalSchema>;

/** Motivo de la lista `service_not_renewed_reason`. También deshace una renovación automática. */
export const NotRenewedSchema = z
  .object({ reasonId: Id, comment: optionalText(2000), version: Version })
  .strict();
export type NotRenewed = z.infer<typeof NotRenewedSchema>;

// ── Configuración ──────────────────────────────────────────────
export const RenewalSettingsSchema = z.object({
  renewalPipelineId: Id.nullable(),
  renewalNoticeDays: NoticeDays,
  health: HealthRulesSchema,
  version: Version,
});
export type RenewalSettings = z.infer<typeof RenewalSettingsSchema>;
export const UpdateRenewalSettingsSchema = z
  .object({
    renewalPipelineId: Id.nullable().optional(),
    renewalNoticeDays: NoticeDays.optional(),
    health: HealthRulesSchema.optional(),
    version: Version,
  })
  .strict();
export type UpdateRenewalSettings = z.infer<typeof UpdateRenewalSettingsSchema>;
