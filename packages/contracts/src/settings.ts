import { z } from 'zod';
import { SupportedLocale } from './me';

// ── Organización ───────────────────────────────────────────────
const Currency = z.string().regex(/^[A-Z]{3}$/);

export const OrganizationSettingsSchema = z.object({
  /** Dato de la plataforma, sólo lectura. */
  name: z.string(),
  baseCurrency: z.string().nullable(),
  /** La moneda base deja de poder cambiarse cuando hay tasas cargadas contra ella (D09). */
  baseCurrencyLocked: z.boolean(),
  defaultLocale: SupportedLocale,
  timezone: z.string(),
  fiscalYearStartMonth: z.number().int(),
  /** ISO-8601: 1 = lunes … 7 = domingo. */
  weekStart: z.number().int(),
  /** Recordatorio que proponen las actividades nuevas. null = ninguno. */
  defaultReminderMinutes: z.number().int().nullable(),
  version: z.number().int(),
});

export const UpdateOrganizationSettingsSchema = z
  .object({
    baseCurrency: Currency.optional(),
    defaultLocale: SupportedLocale.optional(),
    timezone: z.string().min(1).max(64).optional(),
    fiscalYearStartMonth: z.number().int().min(1).max(12).optional(),
    weekStart: z.number().int().min(1).max(7).optional(),
    defaultReminderMinutes: z
      .number()
      .int()
      .min(0)
      .max(60 * 24 * 28)
      .nullable()
      .optional(),
    version: z.number().int().positive(),
  })
  .strict();

// ── Listas configurables ───────────────────────────────────────
/** Listas del CRM (docs/modelo-datos.md §3.3), agrupadas como se muestran en Configuración. */
export const LIST_GROUPS = {
  customers: ['industry', 'segment', 'company_size', 'contact_role', 'payment_terms'],
  sales: [
    'lead_source',
    'disqualify_reason',
    'lost_reason',
    'opportunity_contact_role',
    'proposal_decline_reason',
  ],
  activities: ['activity_category', 'call_outcome', 'meeting_outcome'],
  catalog: ['unit'],
  services: ['service_not_renewed_reason', 'service_cancel_reason'],
} as const;

export type ListKey = (typeof LIST_GROUPS)[keyof typeof LIST_GROUPS][number];
export const LIST_KEYS = Object.values(LIST_GROUPS).flat() as ListKey[];
export const ListKeySchema = z.enum(LIST_KEYS as [ListKey, ...ListKey[]]);

/** Paleta categórica (docs/ux-ui.md §4.1): el usuario elige de aquí, no colores libres. */
export const CategoryColor = z.enum([
  'blue',
  'violet',
  'cyan',
  'teal',
  'olive',
  'orange',
  'pink',
  'gray',
]);

const Label = z.object({
  es: z.string().trim().min(1).max(120),
  en: z.string().trim().min(1).max(120).optional(),
});

export const ListValueSchema = z.object({
  id: z.string().uuid(),
  key: z.string(),
  label: Label,
  color: CategoryColor.nullable(),
  isActive: z.boolean(),
  isSystem: z.boolean(),
  sort: z.number().int(),
  version: z.number().int(),
});

export const CreateListValueSchema = z
  .object({ label: Label, color: CategoryColor.nullish() })
  .strict();

export const UpdateListValueSchema = z
  .object({
    label: Label.optional(),
    color: CategoryColor.nullable().optional(),
    isActive: z.boolean().optional(),
    version: z.number().int().positive(),
  })
  .strict();

/** Reemplazo obligatorio si algún registro usa el valor que se elimina. */
export const DeleteListValueSchema = z.object({ replaceWith: z.string().uuid().optional() });

/** Orden completo de la lista. */
export const ReorderListSchema = z.object({ ids: z.array(z.string().uuid()).max(500) }).strict();

// ── Monedas y tasas ────────────────────────────────────────────
const RateDate = z.string().date();

export const ExchangeRateSchema = z.object({
  id: z.string().uuid(),
  currency: z.string(),
  date: z.string(),
  /** Unidades de moneda base por 1 unidad de la moneda. Texto: nunca pasa por coma flotante. */
  rateToBase: z.string(),
  source: z.enum(['manual', 'provider']),
});

/** E13 (D09 P2): política de conversión. Por defecto, la de P1. */
export const FxClosedPolicy = z.enum(['close', 'current']);
export const FxMissingPolicy = z.enum(['previous', 'none']);
export const CurrencyPolicySchema = z.object({
  /** Ganadas y perdidas: a la tasa del cierre (`amount_base` fijo) o a la vigente. */
  closed: FxClosedPolicy,
  /** Sin tasa del día: la anterior más reciente, o el importe queda fuera ("sin tasa"). */
  missing: FxMissingPolicy,
});

export const BaseCurrencyChangeStatus = z.enum(['pending', 'running', 'done', 'failed']);
export const BaseCurrencyChangeSchema = z.object({
  id: z.string().uuid(),
  from: z.string(),
  to: z.string(),
  status: BaseCurrencyChangeStatus,
  requestedAt: z.string(),
  finishedAt: z.string().nullable(),
  error: z.string().nullable(),
  counts: z.record(z.number().int()),
});
/** Entre dos cambios de moneda base. */
export const BASE_CURRENCY_CHANGE_DAYS = 30;

export const CurrenciesSchema = z.object({
  baseCurrency: z.string().nullable(),
  /** Monedas habilitadas además de la base, con su última tasa vigente. */
  currencies: z.array(z.object({ currency: z.string(), latest: ExchangeRateSchema.nullable() })),
  policy: CurrencyPolicySchema,
  /** Tasas automáticas: `provider` null = el entorno no tiene un proveedor configurado. */
  rateSync: z.object({
    provider: z.string().nullable(),
    enabled: z.boolean(),
    syncedAt: z.string().nullable(),
  }),
  /** Último cambio de moneda base y desde cuándo se puede volver a cambiar. */
  baseChange: z.object({
    last: BaseCurrencyChangeSchema.nullable(),
    nextAllowedAt: z.string().nullable(),
  }),
});

export const UpdateCurrencyPolicySchema = z
  .object({
    closed: FxClosedPolicy.optional(),
    missing: FxMissingPolicy.optional(),
    rateSyncEnabled: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field is required' });

/** Qué impide cambiar la moneda base a `to`. Vacío: se puede. */
export const BaseCurrencyBlocker = z.enum([
  'no_base',
  'same',
  'not_enabled',
  'no_rate',
  'missing_rates',
  'recent_change',
  'in_progress',
]);
export const BaseCurrencyPreviewQuerySchema = z.object({ to: Currency });
export const BaseCurrencyPreviewSchema = z.object({
  from: z.string().nullable(),
  to: z.string(),
  blockers: z.array(BaseCurrencyBlocker),
  /** Primera tasa cargada de la nueva moneda. */
  firstRate: z.string().nullable(),
  /** Fecha más antigua que hay que convertir. Si es anterior a `firstRate`, faltan tasas. */
  earliestNeeded: z.string().nullable(),
  /** Registros que se reconvierten, por tipo. */
  counts: z.record(z.number().int()),
  nextAllowedAt: z.string().nullable(),
});
export const StartBaseCurrencyChangeSchema = z
  .object({ to: Currency, confirm: z.literal(true) })
  .strict();

// ── Alertas de actividad sospechosa (E13) ───────────────────────
const Threshold = z.object({
  count: z.number().int().min(2).max(10_000),
  minutes: z
    .number()
    .int()
    .min(1)
    .max(24 * 60),
});
export const SecurityAlertsSchema = z.object({
  /** Exportaciones de una misma persona. */
  exports: Threshold,
  /** Registros eliminados por una misma persona. */
  deletions: Threshold,
  /** Accesos denegados a una misma persona. */
  denials: Threshold,
});
export const SECURITY_ALERT_DEFAULTS: z.infer<typeof SecurityAlertsSchema> = {
  exports: { count: 5, minutes: 60 },
  deletions: { count: 50, minutes: 10 },
  denials: { count: 10, minutes: 10 },
};
export const UpdateSecurityAlertsSchema = SecurityAlertsSchema.strict();

export const EnableCurrencySchema = z.object({ currency: Currency }).strict();

export const UpsertRateSchema = z
  .object({
    date: RateDate,
    rateToBase: z
      .string()
      .regex(/^\d{1,10}(\.\d{1,10})?$/)
      .refine((v) => Number(v) > 0, { message: 'Must be positive' }),
  })
  .strict();

export type OrganizationSettings = z.infer<typeof OrganizationSettingsSchema>;
export type UpdateOrganizationSettings = z.infer<typeof UpdateOrganizationSettingsSchema>;
export type CategoryColor = z.infer<typeof CategoryColor>;
export type ListValueDto = z.infer<typeof ListValueSchema>;
export type CreateListValue = z.infer<typeof CreateListValueSchema>;
export type UpdateListValue = z.infer<typeof UpdateListValueSchema>;
export type DeleteListValue = z.infer<typeof DeleteListValueSchema>;
export type ReorderList = z.infer<typeof ReorderListSchema>;
export type ExchangeRateDto = z.infer<typeof ExchangeRateSchema>;
export type Currencies = z.infer<typeof CurrenciesSchema>;
export type EnableCurrency = z.infer<typeof EnableCurrencySchema>;
export type UpsertRate = z.infer<typeof UpsertRateSchema>;
export type FxClosedPolicy = z.infer<typeof FxClosedPolicy>;
export type FxMissingPolicy = z.infer<typeof FxMissingPolicy>;
export type CurrencyPolicy = z.infer<typeof CurrencyPolicySchema>;
export type UpdateCurrencyPolicy = z.infer<typeof UpdateCurrencyPolicySchema>;
export type BaseCurrencyChangeDto = z.infer<typeof BaseCurrencyChangeSchema>;
export type BaseCurrencyBlocker = z.infer<typeof BaseCurrencyBlocker>;
export type BaseCurrencyPreview = z.infer<typeof BaseCurrencyPreviewSchema>;
export type StartBaseCurrencyChange = z.infer<typeof StartBaseCurrencyChangeSchema>;
export type SecurityAlerts = z.infer<typeof SecurityAlertsSchema>;

// ── Ciclo de vida de los leads ─────────────────────────────────
const LeadStatusLabel = z.object({
  es: z.string().trim().min(1).max(80),
  en: z.string().trim().min(1).max(80).optional(),
});
/** Convertido y descartado sólo se alcanzan con sus acciones (docs/modelo-datos.md §3.5). */
export const LeadStatusCategory = z.enum(['open', 'qualified', 'converted', 'disqualified']);
export type LeadStatusCategory = z.infer<typeof LeadStatusCategory>;
/** Categorías que se eligen a mano: las demás tienen su acción. */
export const MANUAL_LEAD_CATEGORIES: readonly LeadStatusCategory[] = ['open', 'qualified'];

export const LeadStatusSchema = z.object({
  id: z.string().uuid(),
  name: LeadStatusLabel,
  category: LeadStatusCategory,
  sort: z.number().int(),
  isDefault: z.boolean(),
  color: CategoryColor.nullable(),
  isSystem: z.boolean(),
  isArchived: z.boolean(),
  version: z.number().int().positive(),
});

export type LeadStatusDto = z.infer<typeof LeadStatusSchema>;

// ── Pipelines (docs/modelo-datos.md §3.6) ──────────────────────
export const StageCategory = z.enum(['open', 'won', 'lost']);
export type StageCategory = z.infer<typeof StageCategory>;

export const PipelineStageSchema = z.object({
  id: z.string().uuid(),
  name: LeadStatusLabel,
  sort: z.number().int(),
  category: StageCategory,
  probability: z.number().int(),
  stallAfterDays: z.number().int().nullable(),
  isCommit: z.boolean(),
  color: CategoryColor.nullable(),
  isArchived: z.boolean(),
  version: z.number().int().positive(),
});

export const PipelineSchema = z.object({
  id: z.string().uuid(),
  name: LeadStatusLabel,
  sort: z.number().int(),
  isDefault: z.boolean(),
  isArchived: z.boolean(),
  /** Vacío: disponible para todos los equipos. */
  teamIds: z.array(z.string().uuid()),
  /** En orden; incluye las archivadas. */
  stages: z.array(PipelineStageSchema),
  version: z.number().int().positive(),
});

export type PipelineStageDto = z.infer<typeof PipelineStageSchema>;
export type PipelineDto = z.infer<typeof PipelineSchema>;
