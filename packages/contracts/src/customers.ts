import { z } from 'zod';
import { MemberRefSchema } from './customization';
import { FilterConditionSchema, SortSchema, type FilterType } from './filters';
import { SupportedLocale } from './me';
import { pageSchema } from './pagination';

const Id = z.string().uuid();
const Version = z.number().int().positive();
const text = (max: number) => z.string().trim().max(max);
/** En una edición, la cadena vacía borra el dato. */
const optionalText = (max: number) =>
  text(max)
    .nullish()
    .transform((v) => (v === '' ? null : v));

export const PartyKind = z.enum(['company', 'person']);
export const RelationshipStatus = z.enum(['contact', 'prospect', 'customer', 'former_customer']);
export const CompanyStructure = z.enum(['group', 'company', 'branch', 'business_unit']);
export const ContactPointType = z.enum(['email', 'phone', 'mobile', 'whatsapp', 'other']);
export const ContactPointLabel = z.enum(['work', 'personal', 'other']);
export const AddressType = z.enum(['office', 'billing', 'shipping', 'other']);
export const RelationshipPeriod = z.enum(['current', 'former']);

/** Profundidad máxima de un grupo empresarial. */
export const MAX_COMPANY_DEPTH = 6;
export const BULK_LIMIT = 200;

// ── Datos de contacto ──────────────────────────────────────────
export const ContactPointInputSchema = z
  .object({
    id: Id.optional(),
    type: ContactPointType,
    label: ContactPointLabel.default('work'),
    value: text(320).min(1),
    isPrimary: z.boolean().default(false),
  })
  .strict()
  .superRefine((c, ctx) => {
    const ok =
      c.type === 'email'
        ? z.string().email().safeParse(c.value).success
        : c.type === 'other' || /^[+\d][\d\s().-]{4,}$/.test(c.value);
    if (!ok) {
      ctx.addIssue({
        code: 'custom',
        path: ['value'],
        message: 'Invalid',
        params: { code: c.type === 'email' ? 'invalid_email' : 'invalid_phone' },
      });
    }
  });

export const AddressInputSchema = z
  .object({
    id: Id.optional(),
    type: AddressType.default('office'),
    line1: optionalText(300),
    line2: optionalText(300),
    city: optionalText(150),
    region: optionalText(150),
    postalCode: optionalText(20),
    countryCode: z
      .string()
      .regex(/^[A-Z]{2}$/)
      .nullish(),
    isPrimary: z.boolean().default(false),
  })
  .strict();

const ContactPointSchema = z.object({
  id: Id,
  type: ContactPointType,
  label: ContactPointLabel,
  value: z.string(),
  isPrimary: z.boolean(),
});
const AddressSchema = z.object({
  id: Id,
  type: AddressType,
  line1: z.string().nullable(),
  line2: z.string().nullable(),
  city: z.string().nullable(),
  region: z.string().nullable(),
  postalCode: z.string().nullable(),
  countryCode: z.string().nullable(),
  isPrimary: z.boolean(),
});

const SocialProfiles = z
  .object({
    linkedin: text(300).url().optional(),
    x: text(300).url().optional(),
    instagram: text(300).url().optional(),
    facebook: text(300).url().optional(),
    other: text(300).url().optional(),
  })
  .strict();

// ── Creación y edición ─────────────────────────────────────────
const commonFields = {
  relationshipStatus: RelationshipStatus,
  customerSince: z.string().date().nullable(),
  industryId: Id.nullable(),
  segmentId: Id.nullable(),
  paymentTermsId: Id.nullable(),
  preferredCurrency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .nullable(),
  preferredLocale: SupportedLocale.nullable(),
  commercialConditions: optionalText(4000),
  preferences: optionalText(4000),
  contactPoints: z.array(ContactPointInputSchema).max(30),
  addresses: z.array(AddressInputSchema).max(20),
  tagIds: z.array(Id).max(50),
  /** Por clave de campo. Al editar se combinan con los actuales; null borra el valor. */
  customFields: z.record(z.unknown()),
};
const companyFields = {
  name: text(300).min(1),
  legalName: optionalText(300),
  taxId: optionalText(60),
  taxIdType: optionalText(30),
  domain: optionalText(300),
  website: optionalText(500),
  sizeId: Id.nullable(),
  structureType: CompanyStructure,
  parentCompanyId: Id.nullable(),
};
const personFields = {
  firstName: text(150).min(1),
  lastName: optionalText(150),
  jobTitle: optionalText(150),
  socialProfiles: SocialProfiles,
};

const relationshipFields = {
  jobTitle: optionalText(150),
  department: optionalText(150),
  roleIds: z.array(Id).max(20),
  isPrimaryContact: z.boolean(),
  isPrimaryCompany: z.boolean(),
  status: RelationshipPeriod,
  startDate: z.string().date().nullable(),
  endDate: z.string().date().nullable(),
};
export const LinkCustomerSchema = z
  .object({ ...relationshipFields })
  .partial()
  .extend({ partyId: Id })
  .strict();
export const UpdateRelationshipSchema = z
  .object({ ...relationshipFields })
  .partial()
  .extend({ version: Version })
  .strict();

const assignment = { ownerId: Id.optional(), teamId: Id.nullish() };

export const CreateCustomerSchema = z.discriminatedUnion('kind', [
  z
    .object({ ...commonFields, ...companyFields })
    .partial()
    .extend({
      kind: z.literal('company'),
      name: companyFields.name,
      ...assignment,
      /** Vincula a una persona existente en el mismo paso. */
      link: LinkCustomerSchema.optional(),
    })
    .strict(),
  z
    .object({ ...commonFields, ...personFields })
    .partial()
    .extend({
      kind: z.literal('person'),
      firstName: personFields.firstName,
      ...assignment,
      /** Vincula a una empresa existente en el mismo paso. */
      link: LinkCustomerSchema.optional(),
    })
    .strict(),
]);

/** Responsable y equipo no se editan aquí: se transfieren. */
export const UpdateCustomerSchema = z
  .object({ ...commonFields, ...companyFields, ...personFields })
  .partial()
  .extend({ version: Version })
  .strict();

export const TransferCustomerSchema = z
  .object({ ownerId: Id.optional(), teamId: Id.nullable().optional() })
  .strict()
  .refine((t) => t.ownerId !== undefined || t.teamId !== undefined, {
    message: 'Nothing to change',
  });

// ── Listado ────────────────────────────────────────────────────
/** Campos nativos filtrables; los personalizados marcados como filtrables son `cf:<clave>`. */
export const CUSTOMER_FILTERS = {
  relationshipStatus: 'select',
  ownerId: 'select',
  teamId: 'select',
  tagId: 'select',
  industryId: 'select',
  segmentId: 'select',
  sizeId: 'select',
  city: 'text',
  countryCode: 'select',
  lastInteractionAt: 'date',
  nextActivityAt: 'date',
  createdAt: 'date',
  updatedAt: 'date',
} as const satisfies Record<string, FilterType>;

export const CUSTOMER_SORTS = [
  'name',
  'createdAt',
  'updatedAt',
  'lastInteractionAt',
  'nextActivityAt',
] as const;

export const CustomerQuerySchema = z
  .object({
    kind: PartyKind.optional(),
    q: text(200).optional(),
    filters: z.array(FilterConditionSchema).max(30).default([]),
    sort: z.array(SortSchema).max(3).default([]),
    cursor: z.string().max(2000).optional(),
    limit: z.number().int().min(1).max(200).default(50),
  })
  .strict();

/**
 * Referencia a otro registro. Fuera del alcance de quien consulta sólo lleva el nombre y
 * `restricted: true`: no enlaza a la ficha (D25).
 */
export const CustomerRefSchema = z.object({
  id: Id,
  kind: PartyKind,
  name: z.string(),
  restricted: z.boolean(),
});

const TeamRef = z.object({ id: Id, name: z.string() });

export const CustomerRowSchema = z.object({
  id: Id,
  kind: PartyKind,
  name: z.string(),
  relationshipStatus: RelationshipStatus,
  owner: MemberRefSchema,
  team: TeamRef.nullable(),
  /** Empresa principal de una persona. */
  primaryCompany: CustomerRefSchema.nullable(),
  /** Personas vinculadas a una empresa. */
  contactCount: z.number().int().nullable(),
  tagIds: z.array(Id),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  industryId: Id.nullable(),
  segmentId: Id.nullable(),
  sizeId: Id.nullable(),
  city: z.string().nullable(),
  countryCode: z.string().nullable(),
  customFields: z.record(z.unknown()),
  lastInteractionAt: z.string().nullable(),
  nextActivityAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: Version,
});

/** Nombres de los usuarios y registros que aparecen en campos personalizados. */
const Refs = z.object({
  members: z.record(MemberRefSchema),
  customers: z.record(CustomerRefSchema),
});

export const CustomerPageSchema = pageSchema(CustomerRowSchema).extend({
  /** Sólo en la primera página. `total` se corta en 10.000: más allá, `totalCapped`. */
  total: z.number().int().nullable(),
  totalCapped: z.boolean(),
  refs: Refs,
});

// ── Ficha ──────────────────────────────────────────────────────
export const CustomerSchema = CustomerRowSchema.extend({
  customerSince: z.string().nullable(),
  paymentTermsId: Id.nullable(),
  preferredCurrency: z.string().nullable(),
  preferredLocale: z.string().nullable(),
  commercialConditions: z.string().nullable(),
  preferences: z.string().nullable(),
  contactPoints: z.array(ContactPointSchema),
  addresses: z.array(AddressSchema),
  company: z
    .object({
      legalName: z.string().nullable(),
      taxId: z.string().nullable(),
      taxIdType: z.string().nullable(),
      domain: z.string().nullable(),
      website: z.string().nullable(),
      structureType: CompanyStructure,
      parent: CustomerRefSchema.nullable(),
    })
    .nullable(),
  person: z
    .object({
      firstName: z.string(),
      lastName: z.string().nullable(),
      jobTitle: z.string().nullable(),
      socialProfiles: z.record(z.string()),
    })
    .nullable(),
  createdBy: MemberRefSchema.nullable(),
  updatedBy: MemberRefSchema.nullable(),
  refs: Refs,
  /** Acciones disponibles para quien consulta. La API vuelve a comprobarlas. */
  can: z.object({
    edit: z.boolean(),
    assign: z.boolean(),
    delete: z.boolean(),
    merge: z.boolean(),
    share: z.boolean(),
    history: z.boolean(),
  }),
});

export const RelationshipSchema = z.object({
  id: Id,
  /** El registro del otro extremo. */
  party: CustomerRefSchema,
  email: z.string().nullable(),
  phone: z.string().nullable(),
  jobTitle: z.string().nullable(),
  department: z.string().nullable(),
  roleIds: z.array(Id),
  isPrimaryContact: z.boolean(),
  isPrimaryCompany: z.boolean(),
  status: RelationshipPeriod,
  startDate: z.string().nullable(),
  endDate: z.string().nullable(),
  version: Version,
});

/** Nodo del grupo empresarial. `parentId` null = empresa matriz. */
export const StructureNodeSchema = z.object({
  party: CustomerRefSchema,
  structureType: CompanyStructure,
  parentId: Id.nullable(),
});

// ── Compartidos ────────────────────────────────────────────────
const ShareAccess = z.enum(['read', 'edit']);
export const ShareSchema = z.object({
  id: Id,
  member: MemberRefSchema.nullable(),
  team: TeamRef.nullable(),
  access: ShareAccess,
  expiresAt: z.string().nullable(),
});
export const CreateShareSchema = z
  .object({
    memberId: Id.optional(),
    teamId: Id.optional(),
    access: ShareAccess,
    expiresAt: z.string().datetime({ offset: true }).nullish(),
  })
  .strict()
  .refine((s) => Boolean(s.memberId) !== Boolean(s.teamId), { message: 'Member or team' });

// ── Acciones masivas ───────────────────────────────────────────
export const BulkCustomersSchema = z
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
      z
        .object({
          type: z.literal('tags'),
          add: z.array(Id).max(20).default([]),
          remove: z.array(Id).max(20).default([]),
        })
        .strict(),
      z.object({ type: z.literal('status'), relationshipStatus: RelationshipStatus }).strict(),
      z.object({ type: z.literal('delete') }).strict(),
      z.object({ type: z.literal('restore') }).strict(),
    ]),
  })
  .strict();

export const BulkResultSchema = z.object({
  done: z.array(Id),
  failed: z.array(z.object({ id: Id, code: z.string() })),
});

// ── Papelera ───────────────────────────────────────────────────
export const TrashItemSchema = z.object({
  id: Id,
  kind: PartyKind,
  name: z.string(),
  deletedAt: z.string(),
  deletedBy: MemberRefSchema.nullable(),
  /** Momento desde el que puede eliminarse definitivamente de forma automática (D13). */
  purgeAt: z.string(),
});

// ── Duplicados y fusión ────────────────────────────────────────
export const DuplicateReason = z.enum(['tax_id', 'email', 'phone', 'domain', 'name']);

export const CheckDuplicatesSchema = z
  .object({
    kind: PartyKind,
    name: text(300).optional(),
    email: text(320).optional(),
    phone: text(60).optional(),
    domain: text(300).optional(),
    taxId: text(60).optional(),
    excludeId: Id.optional(),
  })
  .strict();

export const DuplicateMatchSchema = z.object({
  customer: CustomerRefSchema,
  ownerName: z.string(),
  score: z.number().int(),
  reasons: z.array(DuplicateReason),
});

export const DuplicatePairSchema = z.object({
  id: Id,
  score: z.number().int(),
  reasons: z.array(DuplicateReason),
  a: CustomerRowSchema,
  b: CustomerRowSchema,
});

/** Campos que se comparan al fusionar; contactos, etiquetas y vínculos siempre se combinan. */
export const MERGE_FIELDS = {
  common: [
    'relationshipStatus',
    'customerSince',
    'industryId',
    'segmentId',
    'paymentTermsId',
    'preferredCurrency',
    'preferredLocale',
    'commercialConditions',
    'preferences',
  ],
  company: [
    'name',
    'legalName',
    'taxId',
    'domain',
    'website',
    'sizeId',
    'structureType',
    'parentCompanyId',
  ],
  person: ['name', 'jobTitle', 'socialProfiles'],
} as const;

export const MergeCustomersSchema = z
  .object({
    survivorId: Id,
    mergedId: Id,
    survivorVersion: Version,
    mergedVersion: Version,
    /** Campos (nativos o `cf:<clave>`) cuyo valor se toma del registro que se absorbe. */
    takeFromMerged: z.array(z.string().max(80)).max(200).default([]),
  })
  .strict()
  .refine((m) => m.survivorId !== m.mergedId, { message: 'Same record' });

export const MergeRecordSchema = z.object({
  id: Id,
  survivor: CustomerRefSchema,
  mergedName: z.string(),
  mergedBy: MemberRefSchema.nullable(),
  mergedAt: z.string(),
  revertibleUntil: z.string(),
});

// ── Búsqueda global ────────────────────────────────────────────
export const SearchResultSchema = z.discriminatedUnion('entityType', [
  z.object({
    entityType: z.literal('customer'),
    id: Id,
    kind: PartyKind,
    title: z.string(),
    subtitle: z.string().nullable(),
  }),
  z.object({
    entityType: z.literal('lead'),
    id: Id,
    title: z.string(),
    subtitle: z.string().nullable(),
  }),
  z.object({
    entityType: z.literal('opportunity'),
    id: Id,
    title: z.string(),
    subtitle: z.string().nullable(),
  }),
  z.object({
    entityType: z.literal('proposal'),
    id: Id,
    title: z.string(),
    subtitle: z.string().nullable(),
  }),
]);

export type PartyKind = z.infer<typeof PartyKind>;
export type RelationshipStatus = z.infer<typeof RelationshipStatus>;
export type CompanyStructure = z.infer<typeof CompanyStructure>;
export type ContactPointInput = z.infer<typeof ContactPointInputSchema>;
export type AddressInput = z.infer<typeof AddressInputSchema>;
export type CreateCustomer = z.infer<typeof CreateCustomerSchema>;
export type UpdateCustomer = z.infer<typeof UpdateCustomerSchema>;
export type TransferCustomer = z.infer<typeof TransferCustomerSchema>;
export type LinkCustomer = z.infer<typeof LinkCustomerSchema>;
export type UpdateRelationship = z.infer<typeof UpdateRelationshipSchema>;
export type CustomerQuery = z.infer<typeof CustomerQuerySchema>;
export type CustomerRef = z.infer<typeof CustomerRefSchema>;
export type CustomerRow = z.infer<typeof CustomerRowSchema>;
export type CustomerPage = z.infer<typeof CustomerPageSchema>;
export type CustomerDto = z.infer<typeof CustomerSchema>;
export type RelationshipDto = z.infer<typeof RelationshipSchema>;
export type StructureNode = z.infer<typeof StructureNodeSchema>;
export type ShareDto = z.infer<typeof ShareSchema>;
export type CreateShare = z.infer<typeof CreateShareSchema>;
export type BulkCustomers = z.infer<typeof BulkCustomersSchema>;
export type BulkResult = z.infer<typeof BulkResultSchema>;
export type TrashItem = z.infer<typeof TrashItemSchema>;
export type DuplicateReason = z.infer<typeof DuplicateReason>;
export type CheckDuplicates = z.infer<typeof CheckDuplicatesSchema>;
export type DuplicateMatch = z.infer<typeof DuplicateMatchSchema>;
export type DuplicatePair = z.infer<typeof DuplicatePairSchema>;
export type MergeCustomers = z.infer<typeof MergeCustomersSchema>;
export type MergeRecordDto = z.infer<typeof MergeRecordSchema>;
export type SearchResult = z.infer<typeof SearchResultSchema>;
