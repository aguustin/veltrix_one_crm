import { z } from 'zod';
import {
  DaySchema,
  DiscountKind,
  PercentSchema,
  ProductKind,
  QuantitySchema,
  ProductRecurrence,
  UnitPriceSchema,
} from './catalog';
import { CustomerRefSchema } from './customers';
import { MemberRefSchema } from './customization';
import { OpenActivitiesChoice, OpportunityRefSchema } from './opportunities';
import { pageSchema } from './pagination';

// Propuestas (docs/modelo-datos.md §3.8, docs/ux-ui.md §7.6, F04). Sin impuestos (D42).

const Id = z.string().uuid();
const Version = z.number().int().positive();
const text = (max: number) => z.string().trim().max(max);
const optionalText = (max: number) =>
  text(max)
    .nullish()
    .transform((v) => (v === '' ? null : v));
const Currency = z.string().regex(/^[A-Z]{3}$/);
const Day = DaySchema;

export const ProposalStatus = z.enum([
  'draft',
  'pending_approval',
  'approved',
  'sent',
  'accepted',
  'declined',
  'expired',
  'withdrawn',
  'superseded',
]);
export type ProposalStatus = z.infer<typeof ProposalStatus>;
export const ProposalVersionStatus = z.enum([
  'draft',
  'pending_approval',
  'approved',
  'changes_requested',
  'sent',
  'superseded',
]);
export type ProposalVersionStatus = z.infer<typeof ProposalVersionStatus>;
export const ProposalLineType = z.enum(['product', 'bundle', 'bundle_component', 'custom']);
export type ProposalLineType = z.infer<typeof ProposalLineType>;

export const DiscountSchema = z
  .object({ type: DiscountKind, value: UnitPriceSchema })
  .strict()
  .refine((d) => d.type !== 'percent' || Number(d.value) <= 100, {
    params: { code: 'invalid_percent' },
    path: ['value'],
  });
export type DiscountInput = z.infer<typeof DiscountSchema>;

// ── Creación ───────────────────────────────────────────────────
export const CreateProposalSchema = z
  .object({
    opportunityId: Id,
    title: text(300).min(1).optional(),
    templateId: Id.optional(),
    /** Por defecto, la de la oportunidad (o la base). */
    currency: Currency.optional(),
    /** Por defecto, hoy + validez configurada. */
    validUntil: Day.optional(),
    contactPersonId: Id.nullish(),
    /** Copia las líneas y secciones de la versión actual de otra propuesta. */
    copyFromProposalId: Id.optional(),
  })
  .strict();

// ── Edición del borrador ───────────────────────────────────────
/**
 * Guardado del editor: reemplaza el contenido del borrador. Los precios de lista, la recurrencia y
 * los componentes de los paquetes los resuelve el servidor desde el catálogo.
 */
export const ProposalLineInputSchema = z
  .object({
    /** Identificador del cliente para ubicar la línea en la respuesta. */
    key: z.string().max(60),
    sectionKey: z.string().max(60).nullable(),
    lineType: z.enum(['product', 'bundle', 'custom']),
    productId: Id.nullable(),
    name: text(300).min(1),
    description: optionalText(10000),
    quantity: QuantitySchema,
    unitLabel: optionalText(60),
    /** Sin `proposals.edit_prices`, debe coincidir con el de lista (los conceptos libres no tienen). */
    unitPrice: UnitPriceSchema,
    discount: DiscountSchema.nullable(),
    discountRuleId: Id.nullable(),
  })
  .strict();

export const SaveProposalSchema = z
  .object({
    title: text(300).min(1),
    contactPersonId: Id.nullable(),
    priceListId: Id.nullable(),
    validUntil: Day,
    templateId: Id.nullable(),
    locale: z.enum(['es', 'en']),
    intro: optionalText(10000),
    terms: optionalText(20000),
    notesToCustomer: optionalText(10000),
    globalDiscount: DiscountSchema.nullable(),
    sections: z
      .array(z.object({ key: z.string().max(60), title: text(300).min(1) }).strict())
      .max(50),
    lines: z.array(ProposalLineInputSchema).max(300),
    version: Version,
  })
  .strict();

/** Precio sugerido de un producto para el editor. */
export const QuoteRequestSchema = z
  .object({ productId: Id, quantity: QuantitySchema, priceListId: Id.nullable() })
  .strict();
export const QuoteSchema = z.object({
  productId: Id,
  kind: ProductKind,
  name: z.string(),
  description: z.string().nullable(),
  unitLabel: z.string().nullable(),
  recurrence: ProductRecurrence,
  /** null: sin precio vigente en la lista. */
  listUnitPrice: z.string().nullable(),
  discount: z.object({ type: DiscountKind, value: z.string() }).nullable(),
  discountRuleId: Id.nullable(),
  maxWithoutApprovalPct: z.string().nullable(),
  components: z.array(
    z.object({
      productId: Id,
      name: z.string(),
      quantity: z.string(),
      unitPrice: z.string().nullable(),
    }),
  ),
});

// ── Acciones ───────────────────────────────────────────────────
export const SubmitProposalSchema = z
  .object({ comment: optionalText(2000), version: Version })
  .strict();
export const ApprovalDecisionSchema = z
  .object({ comment: optionalText(2000), version: Version })
  .strict();
export const RejectApprovalSchema = z
  .object({ comment: text(2000).min(1), version: Version })
  .strict();

/** P1: envío registrado a mano (el correo desde el CRM llega en E10). */
export const SendProposalSchema = z
  .object({
    /** Por defecto, hoy. No puede ser futura. */
    sentOn: Day.optional(),
    /** Tarea de seguimiento para el responsable en N días (F04 paso 5). */
    followUpDays: z.number().int().min(1).max(90).nullable().default(5),
    version: Version,
  })
  .strict();

export const AcceptProposalSchema = z
  .object({
    decidedOn: Day.optional(),
    personId: Id.nullish(),
    personName: optionalText(300),
    /** Archivo ya subido a la oportunidad. */
    evidenceFileId: Id.nullish(),
    /** Cierra ganada la oportunidad en la misma transacción. */
    markWon: z.boolean(),
    /** D03: con "marcar ganada", el cliente pasa a "cliente". */
    markCustomer: z.boolean().default(true),
    openActivities: OpenActivitiesChoice.default('keep'),
    /** Las otras propuestas abiertas de la oportunidad pasan a "sustituida". */
    supersedeOthers: z.boolean().default(true),
    version: Version,
  })
  .strict();

export const DeclineProposalSchema = z
  .object({
    decidedOn: Day.optional(),
    reasonId: Id,
    comment: optionalText(2000),
    /** Marcar perdida exige un motivo de pérdida de la oportunidad. */
    opportunity: z.enum(['keep_open', 'mark_lost']).default('keep_open'),
    lostReasonId: Id.optional(),
    version: Version,
  })
  .strict()
  .refine((d) => d.opportunity === 'keep_open' || d.lostReasonId, {
    params: { code: 'required' },
    path: ['lostReasonId'],
  });

export const WithdrawProposalSchema = z
  .object({ comment: optionalText(2000), version: Version })
  .strict();

/** "Renovar validez" de una vencida: crea una versión nueva. */
export const RenewProposalSchema = z.object({ validUntil: Day, version: Version }).strict();
/** "Editar" una enviada: crea una versión nueva en borrador. */
export const NewVersionSchema = z.object({ version: Version }).strict();

// ── Listado ────────────────────────────────────────────────────
export const ProposalTab = z.enum([
  'all',
  'draft',
  'pending_approval',
  'sent',
  'expiring',
  'accepted',
  'closed',
]);
export type ProposalTab = z.infer<typeof ProposalTab>;
export const PROPOSAL_SORTS = ['number', 'total', 'validUntil', 'sentAt', 'updatedAt'] as const;

export const ProposalQuerySchema = z
  .object({
    tab: ProposalTab.default('all'),
    q: text(200).optional(),
    opportunityId: Id.optional(),
    partyId: Id.optional(),
    /** Pendientes de aprobación: sólo las que espera quien consulta. */
    mine: z.enum(['true', 'false']).optional(),
    sort: z.enum(PROPOSAL_SORTS).default('updatedAt'),
    dir: z.enum(['asc', 'desc']).default('desc'),
    cursor: z.string().max(2000).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();

/** Fuera de alcance sólo lleva el número (D25). */
export const ProposalRefSchema = z.object({
  id: Id,
  number: z.string(),
  title: z.string(),
  restricted: z.boolean(),
});

export const ProposalRowSchema = z.object({
  id: Id,
  number: z.string(),
  title: z.string(),
  party: CustomerRefSchema,
  opportunity: OpportunityRefSchema,
  versionNumber: z.number().int(),
  status: ProposalStatus,
  currency: z.string(),
  total: z.string(),
  validUntil: z.string(),
  owner: MemberRefSchema,
  sentAt: z.string().nullable(),
  updatedAt: z.string(),
  version: Version,
});
export const ProposalPageSchema = pageSchema(ProposalRowSchema);
export const ProposalCountsSchema = z.object({ pendingMine: z.number().int() });

// ── Ficha ──────────────────────────────────────────────────────
export const ProposalLineSchema = z.object({
  id: Id,
  sectionId: Id.nullable(),
  sort: z.number().int(),
  lineType: ProposalLineType,
  productId: Id.nullable(),
  parentLineId: Id.nullable(),
  name: z.string(),
  description: z.string().nullable(),
  quantity: z.string(),
  unitLabel: z.string().nullable(),
  listUnitPrice: z.string().nullable(),
  unitPrice: z.string(),
  discount: z.object({ type: DiscountKind, value: z.string() }).nullable(),
  discountRuleId: Id.nullable(),
  lineSubtotal: z.string(),
  lineTotal: z.string(),
  recurrence: ProductRecurrence.nullable(),
  /** Máximo de descuento sin aprobación de sus reglas (sólo borradores). */
  maxWithoutApprovalPct: z.string().nullable(),
});

export const ApprovalReasonSchema = z.enum([
  'lineDiscountPctAbove',
  'globalDiscountPctAbove',
  'totalBaseAbove',
  'hasCustomLines',
  'discountAboveRuleMax',
]);
export type ApprovalReason = z.infer<typeof ApprovalReasonSchema>;

export const ProposalApprovalSchema = z.object({
  id: Id,
  ruleName: z.string(),
  step: z.number().int(),
  approver: MemberRefSchema,
  status: z.enum(['pending', 'approved', 'rejected', 'cancelled']),
  requestComment: z.string().nullable(),
  comment: z.string().nullable(),
  requestedBy: MemberRefSchema.nullable(),
  requestedAt: z.string(),
  decidedAt: z.string().nullable(),
});

export const ProposalVersionSchema = z.object({
  id: Id,
  versionNumber: z.number().int(),
  status: ProposalVersionStatus,
  currency: z.string(),
  priceListId: Id.nullable(),
  fxRateToBase: z.string().nullable(),
  validUntil: z.string(),
  templateId: Id.nullable(),
  locale: z.string(),
  pricingDate: z.string(),
  intro: z.string().nullable(),
  terms: z.string().nullable(),
  notesToCustomer: z.string().nullable(),
  globalDiscount: z.object({ type: DiscountKind, value: z.string() }).nullable(),
  subtotal: z.string(),
  discountTotal: z.string(),
  total: z.string(),
  totalBase: z.string().nullable(),
  sections: z.array(z.object({ id: Id, title: z.string(), sort: z.number().int() })),
  lines: z.array(ProposalLineSchema),
  /** Reglas de aprobación que alcanzan a esta versión (calculado). */
  approvalRequired: z.array(
    z.object({ ruleId: Id, name: z.string(), reasons: z.array(ApprovalReasonSchema) }),
  ),
  approvals: z.array(ProposalApprovalSchema),
  pdf: z.enum(['none', 'pending', 'ready']),
  sentAt: z.string().nullable(),
  sentBy: MemberRefSchema.nullable(),
  lockedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const ProposalDecisionSchema = z.object({
  id: Id,
  versionNumber: z.number().int(),
  decision: z.enum(['accepted', 'declined']),
  decidedBy: CustomerRefSchema.nullable(),
  decidedByName: z.string().nullable(),
  decidedAt: z.string(),
  evidence: z.object({ id: Id, filename: z.string() }).nullable(),
  reasonId: Id.nullable(),
  comment: z.string().nullable(),
  recordedBy: MemberRefSchema.nullable(),
  recordedAt: z.string(),
});

export const ProposalSchema = ProposalRowSchema.extend({
  contactPerson: CustomerRefSchema.nullable(),
  totalBase: z.string().nullable(),
  firstSentAt: z.string().nullable(),
  decidedAt: z.string().nullable(),
  declineReasonId: Id.nullable(),
  acceptedVersionId: Id.nullable(),
  opportunityStatus: z.enum(['open', 'won', 'lost']),
  /** Valor inicial de "Marcar oportunidad como ganada" al registrar la aceptación. */
  acceptMarksWon: z.boolean(),
  current: ProposalVersionSchema,
  versions: z.array(
    z.object({
      id: Id,
      versionNumber: z.number().int(),
      status: ProposalVersionStatus,
      total: z.string(),
      sentAt: z.string().nullable(),
      createdAt: z.string(),
    }),
  ),
  decisions: z.array(ProposalDecisionSchema),
  createdAt: z.string(),
  createdBy: MemberRefSchema.nullable(),
  can: z.object({
    edit: z.boolean(),
    delete: z.boolean(),
    editPrices: z.boolean(),
    exceedDiscount: z.boolean(),
    /** Quien consulta tiene una aprobación pendiente en esta versión. */
    approve: z.boolean(),
  }),
});

export const ProposalTrashItemSchema = z.object({
  id: Id,
  number: z.string(),
  title: z.string(),
  deletedAt: z.string(),
  deletedBy: MemberRefSchema.nullable(),
  purgeAt: z.string(),
});

// ── Plantillas y configuración ─────────────────────────────────
export const TemplateBlockType = z.enum([
  'header',
  'intro',
  'lines',
  'totals',
  'terms',
  'notes',
  'signature',
  'text',
]);
export const TemplateBlockSchema = z
  .object({
    type: TemplateBlockType,
    /** Sólo bloques `text`: título y texto fijo por idioma. */
    title: z
      .object({ es: text(200), en: text(200).optional() })
      .strict()
      .optional(),
    body: z
      .object({ es: text(5000), en: text(5000).optional() })
      .strict()
      .optional(),
  })
  .strict();
const Color = z.string().regex(/^#[0-9A-Fa-f]{6}$/);
/** DP10: marca cargada en la plantilla hasta que exista el contrato de plataforma C10. */
export const BrandingSchema = z
  .object({
    /** Imagen PNG, JPEG o SVG embebida (máx. ~200 KB). */
    logoDataUrl: z
      .string()
      .max(280_000)
      .regex(/^data:image\/(png|jpeg|svg\+xml);base64,[A-Za-z0-9+/=]+$/)
      .nullish(),
    companyName: text(200).nullish(),
    primaryColor: Color.default('#3D3DF5'),
    accentColor: Color.default('#111827'),
    font: z.enum(['sans', 'serif']).default('sans'),
  })
  .strict();
const templateFields = {
  name: text(200).min(1),
  blocks: z.array(TemplateBlockSchema).min(1).max(20),
  branding: BrandingSchema,
  pageSize: z.enum(['A4', 'Letter']),
  defaultTermsTemplateId: Id.nullable(),
  isDefault: z.literal(true),
};
export const CreateProposalTemplateSchema = z
  .object(templateFields)
  .partial()
  .required({ name: true, blocks: true })
  .strict();
export const UpdateProposalTemplateSchema = z
  .object(templateFields)
  .partial()
  .extend({ archived: z.boolean().optional(), version: Version })
  .strict();
export const ProposalTemplateSchema = z.object({
  id: Id,
  name: z.string(),
  blocks: z.array(TemplateBlockSchema),
  branding: BrandingSchema,
  pageSize: z.enum(['A4', 'Letter']),
  defaultTermsTemplateId: Id.nullable(),
  isDefault: z.boolean(),
  archived: z.boolean(),
  version: Version,
});

const termsFields = {
  name: text(200).min(1),
  body: z.object({ es: text(20000), en: text(20000).optional() }).strict(),
  isDefault: z.literal(true),
};
export const CreateTermsTemplateSchema = z
  .object(termsFields)
  .partial()
  .required({ name: true, body: true })
  .strict();
export const UpdateTermsTemplateSchema = z
  .object(termsFields)
  .partial()
  .extend({ archived: z.boolean().optional(), version: Version })
  .strict();
export const TermsTemplateSchema = z.object({
  id: Id,
  name: z.string(),
  body: z.object({ es: z.string(), en: z.string().optional() }),
  isDefault: z.boolean(),
  archived: z.boolean(),
  version: Version,
});

export const ApprovalConditionsSchema = z
  .object({
    lineDiscountPctAbove: PercentSchema.nullish(),
    globalDiscountPctAbove: PercentSchema.nullish(),
    totalBaseAbove: UnitPriceSchema.nullish(),
    hasCustomLines: z.boolean().nullish(),
    discountAboveRuleMax: z.boolean().nullish(),
  })
  .strict()
  .refine((c) => Object.values(c).some((v) => v !== null && v !== undefined && v !== false), {
    params: { code: 'required' },
  });
export const ApproverType = z.enum(['member', 'role', 'team_supervisor', 'owner_supervisor']);
const approvalRuleFields = {
  name: text(200).min(1),
  conditions: ApprovalConditionsSchema,
  approverType: ApproverType,
  approverRef: Id.nullable(),
  isActive: z.boolean(),
};
export const CreateApprovalRuleSchema = z
  .object(approvalRuleFields)
  .partial()
  .required({ name: true, conditions: true, approverType: true })
  .strict();
export const UpdateApprovalRuleSchema = z
  .object(approvalRuleFields)
  .partial()
  .extend({ version: Version })
  .strict();
export const ApprovalRuleSchema = z.object({
  id: Id,
  name: z.string(),
  conditions: z.object({
    lineDiscountPctAbove: z.string().nullish(),
    globalDiscountPctAbove: z.string().nullish(),
    totalBaseAbove: z.string().nullish(),
    hasCustomLines: z.boolean().nullish(),
    discountAboveRuleMax: z.boolean().nullish(),
  }),
  approverType: ApproverType,
  approverRef: Id.nullable(),
  sort: z.number().int(),
  isActive: z.boolean(),
  version: Version,
});

/** D08: `PRO-2026-0001`; el contador vuelve a 1 cada año. */
export const ProposalSettingsSchema = z.object({
  numberPrefix: z.string(),
  validityDays: z.number().int(),
  acceptMarksWon: z.boolean(),
  /** Próximo número que se asignará. */
  nextNumber: z.string(),
  version: Version,
});
export const UpdateProposalSettingsSchema = z
  .object({
    numberPrefix: z
      .string()
      .regex(/^[A-Za-z0-9]{1,12}$/)
      .optional(),
    validityDays: z.number().int().min(1).max(365).optional(),
    acceptMarksWon: z.boolean().optional(),
    version: Version,
  })
  .strict();

export type CreateProposal = z.infer<typeof CreateProposalSchema>;
export type ProposalLineInput = z.infer<typeof ProposalLineInputSchema>;
export type SaveProposal = z.infer<typeof SaveProposalSchema>;
export type QuoteRequest = z.infer<typeof QuoteRequestSchema>;
export type Quote = z.infer<typeof QuoteSchema>;
export type SubmitProposal = z.infer<typeof SubmitProposalSchema>;
export type ApprovalDecision = z.infer<typeof ApprovalDecisionSchema>;
export type RejectApproval = z.infer<typeof RejectApprovalSchema>;
export type SendProposal = z.infer<typeof SendProposalSchema>;
export type AcceptProposal = z.infer<typeof AcceptProposalSchema>;
export type DeclineProposal = z.infer<typeof DeclineProposalSchema>;
export type WithdrawProposal = z.infer<typeof WithdrawProposalSchema>;
export type RenewProposal = z.infer<typeof RenewProposalSchema>;
export type ProposalQuery = z.infer<typeof ProposalQuerySchema>;
export type ProposalRef = z.infer<typeof ProposalRefSchema>;
export type ProposalRow = z.infer<typeof ProposalRowSchema>;
export type ProposalPage = z.infer<typeof ProposalPageSchema>;
export type ProposalCounts = z.infer<typeof ProposalCountsSchema>;
export type ProposalLineDto = z.infer<typeof ProposalLineSchema>;
export type ProposalApprovalDto = z.infer<typeof ProposalApprovalSchema>;
export type ProposalVersionDto = z.infer<typeof ProposalVersionSchema>;
export type ProposalDecisionDto = z.infer<typeof ProposalDecisionSchema>;
export type ProposalDto = z.infer<typeof ProposalSchema>;
export type ProposalTrashItem = z.infer<typeof ProposalTrashItemSchema>;
export type TemplateBlock = z.infer<typeof TemplateBlockSchema>;
export type Branding = z.infer<typeof BrandingSchema>;
export type CreateProposalTemplate = z.infer<typeof CreateProposalTemplateSchema>;
export type UpdateProposalTemplate = z.infer<typeof UpdateProposalTemplateSchema>;
export type ProposalTemplateDto = z.infer<typeof ProposalTemplateSchema>;
export type CreateTermsTemplate = z.infer<typeof CreateTermsTemplateSchema>;
export type UpdateTermsTemplate = z.infer<typeof UpdateTermsTemplateSchema>;
export type TermsTemplateDto = z.infer<typeof TermsTemplateSchema>;
export type ApprovalConditions = z.infer<typeof ApprovalConditionsSchema>;
export type CreateApprovalRule = z.infer<typeof CreateApprovalRuleSchema>;
export type UpdateApprovalRule = z.infer<typeof UpdateApprovalRuleSchema>;
export type ApprovalRuleDto = z.infer<typeof ApprovalRuleSchema>;
export type ProposalSettings = z.infer<typeof ProposalSettingsSchema>;
export type UpdateProposalSettings = z.infer<typeof UpdateProposalSettingsSchema>;
