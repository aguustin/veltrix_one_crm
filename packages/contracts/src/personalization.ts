import { z } from 'zod';
import { ActivityQuerySchema } from './activities';
import { CustomerQuerySchema } from './customers';
import { FieldEntity } from './customization';
import { LeadQuerySchema } from './leads';
import { DealType, OpportunityQuerySchema } from './opportunities';

const Id = z.string().uuid();
const Version = z.number().int().positive();
const Label = z.object({
  es: z.string().trim().min(1).max(120),
  en: z.string().trim().min(1).max(120).optional(),
});

/** Campo personalizado dentro de una referencia de campo. */
export const CUSTOM_PREFIX = 'cf:';
const FieldRef = z
  .string()
  .min(1)
  .max(80)
  .regex(/^(cf:)?[a-zA-Z][a-zA-Z0-9_]*$/);

// ── Campos obligatorios por etapa, estado o tipo (FieldRequirement) ──
export const RequirementEntity = z.enum(['lead', 'opportunity']);

/** Condiciones de cada entidad: etapa y tipo de negocio, o estado del lead. */
export const REQUIREMENT_CONDITIONS = {
  lead: ['lead_status'],
  opportunity: ['stage', 'deal_type'],
} as const;
export const RequirementCondition = z.enum(['stage', 'deal_type', 'lead_status']);

/** Campos nativos que se pueden exigir. Los personalizados se exigen como `cf:<clave>`. */
export const REQUIRABLE_FIELDS = {
  lead: ['email', 'phone', 'companyName', 'jobTitle', 'website', 'sourceId', 'city', 'countryCode'],
  opportunity: ['amount', 'expectedCloseDate', 'primaryContactId', 'sourceId'],
} as const;

export const FieldRequirementSchema = z.object({
  entity: RequirementEntity,
  condition: RequirementCondition,
  /** Id de etapa o de estado, o el tipo de negocio. */
  value: z.string(),
  fields: z.array(z.string()),
});

/** Reemplaza los campos exigidos para una condición. Una lista vacía quita la regla. */
export const SetRequirementsSchema = z
  .object({
    entity: RequirementEntity,
    condition: RequirementCondition,
    value: z.string().min(1).max(80),
    fields: z
      .array(FieldRef)
      .max(40)
      .transform((f) => [...new Set(f)]),
  })
  .strict()
  .refine((r) => (REQUIREMENT_CONDITIONS[r.entity] as readonly string[]).includes(r.condition), {
    path: ['condition'],
    params: { code: 'invalid' },
  })
  .refine((r) => r.condition !== 'deal_type' || DealType.safeParse(r.value).success, {
    path: ['value'],
    params: { code: 'invalid' },
  })
  .refine((r) => r.condition === 'deal_type' || Id.safeParse(r.value).success, {
    path: ['value'],
    params: { code: 'invalid' },
  });

// ── Formularios configurables (FormLayout) ─────────────────────
export const FormEntity = FieldEntity;

/** Campos nativos del panel de atributos de cada entidad, en su orden predeterminado. */
export const FORM_FIELDS = {
  company: [
    'name',
    'legalName',
    'taxId',
    'domain',
    'website',
    'contactPoints',
    'addresses',
    'industryId',
    'sizeId',
    'tags',
    'relationshipStatus',
    'customerSince',
    'segmentId',
    'paymentTermsId',
    'preferredCurrency',
    'preferredLocale',
    'commercialConditions',
    'preferences',
    'structureType',
    'parentCompanyId',
    'createdAt',
    'updatedAt',
  ],
  person: [
    'name',
    'jobTitle',
    'contactPoints',
    'addresses',
    'industryId',
    'socialProfiles',
    'tags',
    'relationshipStatus',
    'customerSince',
    'segmentId',
    'paymentTermsId',
    'preferredCurrency',
    'preferredLocale',
    'commercialConditions',
    'preferences',
    'createdAt',
    'updatedAt',
  ],
  lead: [
    'firstName',
    'lastName',
    'companyName',
    'jobTitle',
    'email',
    'phone',
    'sourceId',
    'sourceDetail',
    'city',
    'countryCode',
    'website',
    'team',
  ],
  opportunity: [
    'name',
    'amount',
    'probability',
    'expectedCloseDate',
    'closedAt',
    'dealType',
    'primaryContact',
    'sourceId',
    'tags',
    'team',
    'sourceLead',
    'createdAt',
  ],
} as const satisfies Record<FieldEntity, readonly string[]>;

type DefaultSection = {
  key: string;
  label: { es: string; en: string } | null;
  /** Nativos en orden; la sección `custom` recibe los campos personalizados. */
  fields: readonly string[];
};
const titled = (key: string, es: string, en: string, fields: readonly string[]) => ({
  key,
  label: { es, en },
  fields,
});
const CUSTOMER_COMMERCIAL = [
  'relationshipStatus',
  'customerSince',
  'segmentId',
  'paymentTermsId',
  'preferredCurrency',
  'preferredLocale',
  'commercialConditions',
  'preferences',
];

/** Disposición predeterminada: la del panel de atributos antes de configurarlo. */
export const DEFAULT_FORM_SECTIONS: Record<FieldEntity, DefaultSection[]> = {
  company: [
    {
      key: 'main',
      label: null,
      fields: FORM_FIELDS.company.slice(0, FORM_FIELDS.company.indexOf('relationshipStatus')),
    },
    titled('commercial', 'Información comercial', 'Commercial details', CUSTOMER_COMMERCIAL),
    titled('custom', 'Campos personalizados', 'Custom fields', []),
    titled('system', 'Sistema', 'System', [
      'structureType',
      'parentCompanyId',
      'createdAt',
      'updatedAt',
    ]),
  ],
  person: [
    {
      key: 'main',
      label: null,
      fields: FORM_FIELDS.person.slice(0, FORM_FIELDS.person.indexOf('relationshipStatus')),
    },
    titled('commercial', 'Información comercial', 'Commercial details', CUSTOMER_COMMERCIAL),
    titled('custom', 'Campos personalizados', 'Custom fields', []),
    titled('system', 'Sistema', 'System', ['createdAt', 'updatedAt']),
  ],
  lead: [
    { key: 'main', label: null, fields: FORM_FIELDS.lead },
    titled('custom', 'Campos personalizados', 'Custom fields', []),
  ],
  opportunity: [
    { key: 'main', label: null, fields: FORM_FIELDS.opportunity },
    titled('custom', 'Campos personalizados', 'Custom fields', []),
  ],
};

const SectionSchema = z
  .object({
    key: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
    /** null: la sección principal, sin título. */
    label: Label.nullable(),
    fields: z.array(FieldRef).max(80),
  })
  .strict();

export const FormLayoutInputSchema = z
  .object({
    sections: z.array(SectionSchema).min(1).max(12),
  })
  .strict();

export const FormLayoutSchema = FormLayoutInputSchema.extend({
  entity: FormEntity,
  /** '' = general; para oportunidades, un tipo de negocio. */
  variant: z.string(),
  /** false: no se configuró y se muestra el predeterminado. */
  custom: z.boolean(),
  version: Version.nullable(),
});

export const SaveFormLayoutSchema = FormLayoutInputSchema.extend({
  /** null: todavía no existe. */
  version: Version.nullable(),
}).strict();

// ── Agrupación de tablas ───────────────────────────────────────
export const GROUP_FIELDS = {
  customers: ['kind', 'relationshipStatus', 'ownerId', 'teamId', 'industryId', 'segmentId'],
  leads: ['statusId', 'ownerId', 'teamId', 'sourceId'],
  opportunities: ['stageId', 'ownerId', 'teamId', 'dealType', 'sourceId'],
  activities: ['type', 'status', 'ownerId', 'categoryId', 'priority'],
} as const;
export type GroupEntity = keyof typeof GROUP_FIELDS;

const ungrouped = { cursor: true, limit: true, sort: true } as const;

export const CustomerGroupQuerySchema = CustomerQuerySchema.omit(ungrouped).extend({
  groupBy: z.enum(GROUP_FIELDS.customers),
});
export const LeadGroupQuerySchema = LeadQuerySchema.omit(ungrouped).extend({
  groupBy: z.enum(GROUP_FIELDS.leads),
});
export const OpportunityGroupQuerySchema = OpportunityQuerySchema.omit(ungrouped).extend({
  groupBy: z.enum(GROUP_FIELDS.opportunities),
});
export const ActivityGroupQuerySchema = ActivityQuerySchema.omit(ungrouped).extend({
  groupBy: z.enum(GROUP_FIELDS.activities),
});

export const GroupSchema = z.object({
  /** null: sin valor. */
  key: z.string().nullable(),
  /** Nombre del responsable, al agrupar por responsable. */
  label: z.string().optional(),
  count: z.number().int(),
  /** Sólo oportunidades: sumas en moneda base. */
  amountBase: z.string().optional(),
  weightedBase: z.string().optional(),
  /** Sin importe o sin tasa: cuentan pero no suman (como en el tablero). */
  withoutAmount: z.number().int().optional(),
  withoutRate: z.number().int().optional(),
});

export const GroupsSchema = z.object({
  field: z.string(),
  items: z.array(GroupSchema),
  /** Más grupos que los que se devuelven. */
  capped: z.boolean(),
});

export const GROUP_LIMIT = 100;

export type RequirementEntity = z.infer<typeof RequirementEntity>;
export type RequirementCondition = z.infer<typeof RequirementCondition>;
export type FieldRequirementDto = z.infer<typeof FieldRequirementSchema>;
export type SetRequirements = z.infer<typeof SetRequirementsSchema>;
export type FormEntity = z.infer<typeof FormEntity>;
export type FormLayoutDto = z.infer<typeof FormLayoutSchema>;
export type SaveFormLayout = z.infer<typeof SaveFormLayoutSchema>;
export type GroupDto = z.infer<typeof GroupSchema>;
export type CustomerGroupQuery = z.infer<typeof CustomerGroupQuerySchema>;
export type LeadGroupQuery = z.infer<typeof LeadGroupQuerySchema>;
export type OpportunityGroupQuery = z.infer<typeof OpportunityGroupQuerySchema>;
export type ActivityGroupQuery = z.infer<typeof ActivityGroupQuerySchema>;
export type GroupsDto = z.infer<typeof GroupsSchema>;
