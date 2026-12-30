import { z } from 'zod';
import {
  BULK_LIMIT,
  ContactPointInputSchema,
  CustomerRefSchema,
  CustomRefsSchema,
  DuplicateReason,
} from './customers';
import { MemberRefSchema } from './customization';
import { LeadPriority, ScoreReasonSchema } from './intelligence';
import { FiltersSchema, SortSchema, type FilterType } from './filters';
import { pageSchema } from './pagination';
import { CategoryColor } from './settings';

export { LeadStatusCategory, LeadStatusSchema, MANUAL_LEAD_CATEGORIES } from './settings';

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

// ── Ciclo de vida ──────────────────────────────────────────────
/** Se crean estados abiertos o de calificado; convertido y descartado son únicos. */
export const CreateLeadStatusSchema = z
  .object({
    name: Label,
    category: z.enum(['open', 'qualified']),
    color: CategoryColor.nullable().default(null),
  })
  .strict();
export const UpdateLeadStatusSchema = z
  .object({
    name: Label.optional(),
    color: CategoryColor.nullable().optional(),
    isDefault: z.literal(true).optional(),
    isArchived: z.boolean().optional(),
    version: Version,
  })
  .strict();
export const ReorderLeadStatusesSchema = z.object({ ids: z.array(Id).min(1).max(50) }).strict();

// ── Escritura ──────────────────────────────────────────────────
const leadFields = {
  firstName: optionalText(150),
  lastName: optionalText(150),
  companyName: optionalText(300),
  jobTitle: optionalText(200),
  city: optionalText(200),
  countryCode: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .nullish(),
  website: optionalText(500),
  sourceId: Id.nullish(),
  sourceDetail: optionalText(300),
  contactPoints: z.array(ContactPointInputSchema).max(10),
  tagIds: z.array(Id).max(50),
  /** Por clave de campo. Al editar se combinan con los actuales; null borra el valor. */
  customFields: z.record(z.unknown()),
};

const named = (l: {
  firstName?: string | null;
  lastName?: string | null;
  companyName?: string | null;
}) => Boolean(l.firstName || l.lastName || l.companyName);

export const CreateLeadSchema = z
  .object(leadFields)
  .partial()
  .extend({
    ownerId: Id.optional(),
    teamId: Id.nullish(),
    /** Un estado abierto; por defecto, el inicial. */
    statusId: Id.optional(),
    /** Nota de la captura rápida. */
    note: text(5000).optional(),
  })
  .strict()
  .refine(named, { path: ['firstName'], params: { code: 'name_required' } });

export const UpdateLeadSchema = z
  .object(leadFields)
  .partial()
  .extend({ version: Version })
  .strict();

export const TransferLeadSchema = z
  .object({ ownerId: Id.optional(), teamId: Id.nullable().optional(), version: Version })
  .strict()
  .refine((t) => t.ownerId !== undefined || t.teamId !== undefined, {
    message: 'Nothing to change',
  });

export const ChangeLeadStatusSchema = z.object({ statusId: Id, version: Version }).strict();

export const DisqualifyLeadSchema = z
  .object({ reasonId: Id, comment: optionalText(2000), version: Version })
  .strict();

/** Vuelve a un estado abierto; por defecto, el inicial. */
export const ReopenLeadSchema = z.object({ statusId: Id.optional(), version: Version }).strict();

// ── Conversión (F01) ───────────────────────────────────────────
const ConvertPerson = z.discriminatedUnion('mode', [
  z
    .object({
      mode: z.literal('create'),
      firstName: text(150).min(1),
      lastName: optionalText(150),
      jobTitle: optionalText(150),
    })
    .strict(),
  z.object({ mode: z.literal('link'), id: Id }).strict(),
]);
const ConvertCompany = z.discriminatedUnion('mode', [
  z
    .object({ mode: z.literal('create'), name: text(300).min(1), website: optionalText(500) })
    .strict(),
  z.object({ mode: z.literal('link'), id: Id }).strict(),
]);

/**
 * Persona, empresa o ambas. Los registros nuevos quedan como prospecto, con el responsable y el
 * equipo indicados (por defecto, los del lead), igual que la oportunidad.
 */
/** Oportunidad opcional: se crea para la empresa o, si no hay empresa, para la persona. */
const ConvertOpportunity = z
  .object({
    name: text(300).min(1),
    pipelineId: Id.optional(),
    stageId: Id.optional(),
    amount: z.union([z.string(), z.number()]).nullish(),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .nullish(),
    expectedCloseDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullish(),
  })
  .strict();

export const ConvertLeadSchema = z
  .object({
    person: ConvertPerson.nullable(),
    company: ConvertCompany.nullable(),
    opportunity: ConvertOpportunity.nullable().default(null),
    ownerId: Id.optional(),
    teamId: Id.nullish(),
    version: Version,
  })
  .strict()
  .refine((c) => c.person !== null || c.company !== null, {
    path: ['person'],
    params: { code: 'required' },
  });

export const ConvertResultSchema = z.object({
  person: CustomerRefSchema.nullable(),
  company: CustomerRefSchema.nullable(),
  opportunity: z.object({ id: Id, name: z.string(), restricted: z.boolean() }).nullable(),
});

// ── Listado ────────────────────────────────────────────────────
/** "Sin contactar" cuenta desde las 24 h sin primer contacto (V11). */
export const LEAD_UNCONTACTED_HOURS = 24;

export const LeadTab = z.enum(['open', 'mine', 'uncontacted', 'converted', 'disqualified', 'all']);
export type LeadTab = z.infer<typeof LeadTab>;

export const LEAD_FILTERS = {
  statusId: 'select',
  ownerId: 'select',
  teamId: 'select',
  sourceId: 'select',
  tagId: 'select',
  city: 'text',
  countryCode: 'select',
  createdAt: 'date',
  statusChangedAt: 'date',
  convertedAt: 'date',
  disqualifiedAt: 'date',
  disqualifyReasonId: 'select',
  lastInteractionAt: 'date',
  nextActivityAt: 'date',
  /** E18: prioridad y puntuación (sólo leads abiertos). */
  priority: 'select',
  score: 'number',
} as const satisfies Record<string, FilterType>;

export const LEAD_SORTS = [
  'name',
  'createdAt',
  'updatedAt',
  'statusChangedAt',
  'lastInteractionAt',
  'nextActivityAt',
  'score',
] as const;

export const LeadQuerySchema = z
  .object({
    tab: LeadTab.default('open'),
    q: text(200).optional(),
    filters: FiltersSchema,
    sort: z.array(SortSchema).max(3).default([]),
    cursor: z.string().max(2000).optional(),
    limit: z.number().int().min(1).max(200).default(50),
  })
  .strict();

/** Referencia a un lead. Fuera de alcance sólo lleva el nombre (D25). */
export const LeadRefSchema = z.object({ id: Id, name: z.string(), restricted: z.boolean() });

const TeamRef = z.object({ id: Id, name: z.string() });

export const LeadRowSchema = z.object({
  id: Id,
  name: z.string(),
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
  companyName: z.string().nullable(),
  jobTitle: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  statusId: Id,
  sourceId: Id.nullable(),
  owner: MemberRefSchema,
  team: TeamRef.nullable(),
  tagIds: z.array(Id),
  city: z.string().nullable(),
  countryCode: z.string().nullable(),
  customFields: z.record(z.unknown()),
  /** Nombres de los usuarios y clientes que aparecen en sus campos personalizados. */
  customRefs: CustomRefsSchema,
  statusChangedAt: z.string(),
  firstContactedAt: z.string().nullable(),
  lastInteractionAt: z.string().nullable(),
  nextActivityAt: z.string().nullable(),
  /** E18: null si el lead no está abierto o todavía no se calculó. */
  score: z.number().int().nullable(),
  priority: LeadPriority.nullable(),
  scoreReasons: z.array(ScoreReasonSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: Version,
});

export const LeadPageSchema = pageSchema(LeadRowSchema).extend({
  total: z.number().int().nullable(),
  totalCapped: z.boolean(),
});

const LeadContactPoint = z.object({
  id: Id,
  type: z.enum(['email', 'phone', 'mobile', 'whatsapp', 'other']),
  label: z.enum(['work', 'personal', 'other']),
  value: z.string(),
  isPrimary: z.boolean(),
});

export const LeadSchema = LeadRowSchema.extend({
  website: z.string().nullable(),
  sourceDetail: z.string().nullable(),
  contactPoints: z.array(LeadContactPoint),
  qualifiedAt: z.string().nullable(),
  disqualifyReasonId: Id.nullable(),
  disqualifyComment: z.string().nullable(),
  disqualifiedAt: z.string().nullable(),
  convertedAt: z.string().nullable(),
  convertedBy: MemberRefSchema.nullable(),
  convertedPerson: CustomerRefSchema.nullable(),
  convertedCompany: CustomerRefSchema.nullable(),
  convertedOpportunity: z.object({ id: Id, name: z.string(), restricted: z.boolean() }).nullable(),
  createdBy: MemberRefSchema.nullable(),
  can: z.object({
    edit: z.boolean(),
    delete: z.boolean(),
    assign: z.boolean(),
    convert: z.boolean(),
  }),
});

// ── Acciones masivas ───────────────────────────────────────────
export const BulkLeadsSchema = z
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
      /** Reparte por turnos, en el orden recibido, entre los usuarios elegidos. */
      z
        .object({
          type: z.literal('distribute'),
          memberIds: z
            .array(Id)
            .min(1)
            .max(50)
            .transform((ids) => [...new Set(ids)]),
        })
        .strict(),
      z.object({ type: z.literal('status'), statusId: Id }).strict(),
      z
        .object({ type: z.literal('disqualify'), reasonId: Id, comment: optionalText(2000) })
        .strict(),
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

export const LeadTrashItemSchema = z.object({
  id: Id,
  name: z.string(),
  deletedAt: z.string(),
  deletedBy: MemberRefSchema.nullable(),
  purgeAt: z.string(),
});

// ── Duplicados ─────────────────────────────────────────────────
/** Contra otros leads y contra personas y empresas. */
export const CheckLeadDuplicatesSchema = z
  .object({
    name: text(300).optional(),
    companyName: text(300).optional(),
    email: text(320).optional(),
    phone: text(60).optional(),
    excludeId: Id.optional(),
  })
  .strict();

export const LeadDuplicateSchema = z.object({
  lead: LeadRefSchema.nullable(),
  customer: CustomerRefSchema.nullable(),
  ownerName: z.string(),
  score: z.number().int(),
  reasons: z.array(DuplicateReason),
});

export type CreateLeadStatus = z.infer<typeof CreateLeadStatusSchema>;
export type UpdateLeadStatus = z.infer<typeof UpdateLeadStatusSchema>;
export type CreateLead = z.infer<typeof CreateLeadSchema>;
export type UpdateLead = z.infer<typeof UpdateLeadSchema>;
export type TransferLead = z.infer<typeof TransferLeadSchema>;
export type ChangeLeadStatus = z.infer<typeof ChangeLeadStatusSchema>;
export type DisqualifyLead = z.infer<typeof DisqualifyLeadSchema>;
export type ReopenLead = z.infer<typeof ReopenLeadSchema>;
export type ConvertLead = z.infer<typeof ConvertLeadSchema>;
export type ConvertResult = z.infer<typeof ConvertResultSchema>;
export type LeadQuery = z.infer<typeof LeadQuerySchema>;
export type LeadRef = z.infer<typeof LeadRefSchema>;
export type LeadRow = z.infer<typeof LeadRowSchema>;
export type LeadPage = z.infer<typeof LeadPageSchema>;
export type LeadDto = z.infer<typeof LeadSchema>;
export type BulkLeads = z.infer<typeof BulkLeadsSchema>;
export type LeadTrashItem = z.infer<typeof LeadTrashItemSchema>;
export type CheckLeadDuplicates = z.infer<typeof CheckLeadDuplicatesSchema>;
export type LeadDuplicate = z.infer<typeof LeadDuplicateSchema>;
