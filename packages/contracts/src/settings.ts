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

export const CurrenciesSchema = z.object({
  baseCurrency: z.string().nullable(),
  /** Monedas habilitadas además de la base, con su última tasa vigente. */
  currencies: z.array(z.object({ currency: z.string(), latest: ExchangeRateSchema.nullable() })),
});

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
