import { z } from 'zod';
import { MemberRefSchema } from './customization';
import { CustomerRefSchema } from './customers';
import { LeadRefSchema } from './leads';
import { OpportunityRefSchema } from './opportunities';
import { pageSchema } from './pagination';
import { RichTextSchema, type RichTextNode } from './rich-text';

const Id = z.string().uuid();
const Version = z.number().int().positive();

/** Comunicación (E10, docs/ux-ui.md §7.12): correos registrados en el CRM y plantillas. */

export const EmailDirection = z.enum(['outbound', 'inbound']);
export const EmailStatus = z.enum(['scheduled', 'queued', 'sent', 'bounced', 'failed', 'received']);
export const EmailSource = z.enum(['crm', 'reply_tracking', 'bcc_dropbox', 'gmail', 'outlook']);
export type EmailStatus = z.infer<typeof EmailStatus>;

/** Límites del redactor. */
export const EMAIL_LIMITS = {
  recipients: 20,
  attachments: 10,
  /** Suma de los adjuntos. */
  attachmentBytes: 20 * 1024 * 1024,
  followUpDays: 60,
  /** Hasta cuándo se puede programar. */
  scheduleDays: 90,
} as const;

const Address = z.string().trim().toLowerCase().email().max(320);

export const EmailAddressSchema = z.object({ address: z.string(), name: z.string().nullable() });

/** Registros a los que se vincula el hilo. */
export const EmailLinksInputSchema = z
  .object({
    customerIds: z.array(Id).max(20).default([]),
    leadIds: z.array(Id).max(20).default([]),
    opportunityIds: z.array(Id).max(20).default([]),
  })
  .strict();

export const ComposeEmailSchema = z
  .object({
    to: z.array(Address).min(1).max(EMAIL_LIMITS.recipients),
    cc: z.array(Address).max(EMAIL_LIMITS.recipients).default([]),
    bcc: z.array(Address).max(EMAIL_LIMITS.recipients).default([]),
    subject: z.string().trim().min(1).max(300),
    body: RichTextSchema,
    /** Responder dentro de un hilo existente. */
    threadId: Id.nullish(),
    /** Registros desde los que se escribe; se suman los que coinciden con los destinatarios. */
    links: EmailLinksInputSchema.default({}),
    /** Documentos de los registros vinculados. */
    attachmentFileIds: z.array(Id).max(EMAIL_LIMITS.attachments).default([]),
    /** Envía la propuesta: registra el envío y adjunta su PDF. No admite programar. */
    proposal: z.object({ id: Id, version: Version }).strict().nullish(),
    templateId: Id.nullish(),
    /** Seguimiento de aperturas y clics (D15): sólo si la organización lo habilitó. */
    tracking: z.boolean().default(false),
    scheduledAt: z.string().datetime({ offset: true }).nullish(),
    /** Tarea de seguimiento si nadie responde en N días. */
    followUpDays: z.number().int().min(1).max(EMAIL_LIMITS.followUpDays).nullish(),
  })
  .strict()
  .refine((v) => !(v.proposal && v.scheduledAt), {
    path: ['scheduledAt'],
    message: 'A proposal is sent right away',
  });

export const EmailAttachmentSchema = z.object({
  id: Id,
  filename: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int(),
  scanStatus: z.string(),
});

export const EmailMessageSchema = z.object({
  id: Id,
  direction: EmailDirection,
  status: EmailStatus,
  source: EmailSource,
  from: EmailAddressSchema,
  to: z.array(EmailAddressSchema),
  cc: z.array(EmailAddressSchema),
  /** Sólo para quien lo envió. */
  bcc: z.array(EmailAddressSchema),
  subject: z.string(),
  /** HTML ya saneado: se muestra dentro de un marco aislado. */
  bodyHtml: z.string().nullable(),
  bodyText: z.string(),
  /** El documento del redactor, para responder citándolo. */
  bodyDoc: z.custom<RichTextNode>().nullable(),
  errorDetail: z.string().nullable(),
  scheduledAt: z.string().nullable(),
  sentAt: z.string().nullable(),
  receivedAt: z.string().nullable(),
  /** Fecha que se muestra: envío, programación o recepción. */
  at: z.string(),
  sentBy: MemberRefSchema.nullable(),
  tracking: z
    .object({
      openCount: z.number().int(),
      firstOpenedAt: z.string().nullable(),
      clickCount: z.number().int(),
    })
    .nullable(),
  followUpAt: z.string().nullable(),
  attachments: z.array(EmailAttachmentSchema),
  can: z.object({ cancel: z.boolean() }),
});

export const EmailThreadRowSchema = z.object({
  id: Id,
  subject: z.string(),
  owner: MemberRefSchema,
  /** Direcciones de los contactos externos que participan. */
  participants: z.array(z.string()),
  customers: z.array(CustomerRefSchema),
  leads: z.array(LeadRefSchema),
  opportunities: z.array(OpportunityRefSchema),
  lastMessageAt: z.string(),
  messageCount: z.number().int(),
  hasOutbound: z.boolean(),
  hasInbound: z.boolean(),
  /** Estado del último mensaje enviado: rebotes, fallos y programados se ven en la lista. */
  lastStatus: EmailStatus,
  openCount: z.number().int().nullable(),
  clickCount: z.number().int().nullable(),
});

export const EmailThreadSchema = EmailThreadRowSchema.extend({
  messages: z.array(EmailMessageSchema),
  /** Dirección de respuesta del hilo (D30). */
  replyAddress: z.string().nullable(),
  can: z.object({ send: z.boolean(), link: z.boolean() }),
});

export const EmailThreadFilter = z.enum(['all', 'mine', 'sent', 'received', 'unlinked']);
export const EmailThreadQuerySchema = z
  .object({
    filter: EmailThreadFilter.default('all'),
    q: z.string().trim().max(200).optional(),
    customerId: Id.optional(),
    leadId: Id.optional(),
    opportunityId: Id.optional(),
    cursor: z.string().max(2000).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(30),
  })
  .strict();

export const UpdateEmailLinksSchema = z
  .object({ add: EmailLinksInputSchema.default({}), remove: EmailLinksInputSchema.default({}) })
  .strict();

// ── Plantillas ─────────────────────────────────────────────────
/**
 * Variables admitidas, en el idioma de la documentación (`{{persona.nombre}}`). Catálogo cerrado:
 * una variable desconocida queda como texto y la vista previa la informa.
 */
export const TEMPLATE_VARIABLES = [
  'persona.nombre',
  'persona.apellido',
  'persona.nombre_completo',
  'persona.cargo',
  'empresa.nombre',
  'oportunidad.nombre',
  'oportunidad.importe',
  'propuesta.numero',
  'propuesta.total',
  'propuesta.vencimiento',
  'usuario.nombre',
  'usuario.correo',
  'organizacion.nombre',
] as const;
export type TemplateVariable = (typeof TEMPLATE_VARIABLES)[number];

export const TemplateVisibility = z.enum(['private', 'team', 'org']);

export const EmailTemplateSchema = z.object({
  id: Id,
  name: z.string(),
  category: z.string().nullable(),
  locale: z.string(),
  subject: z.string(),
  body: z.custom<RichTextNode>(),
  /** E13: versión en el otro idioma. Se elige según el idioma del cliente. */
  variants: z.record(z.object({ subject: z.string(), body: z.custom<RichTextNode>() })),
  visibility: TemplateVisibility,
  team: z.object({ id: Id, name: z.string() }).nullable(),
  owner: MemberRefSchema,
  updatedAt: z.string(),
  version: Version,
  can: z.object({ edit: z.boolean(), delete: z.boolean() }),
});

const TemplateFields = {
  name: z.string().trim().min(1).max(120),
  category: z.string().trim().max(60).nullish(),
  locale: z.enum(['es', 'en']),
  subject: z.string().trim().min(1).max(300),
  body: RichTextSchema,
  visibility: TemplateVisibility,
  teamId: Id.nullish(),
  /** E13: el otro idioma (no el de `locale`). */
  variants: z
    .object({
      es: z.object({ subject: z.string().trim().min(1).max(300), body: RichTextSchema }).strict(),
      en: z.object({ subject: z.string().trim().min(1).max(300), body: RichTextSchema }).strict(),
    })
    .partial()
    .strict()
    .optional(),
};
export const CreateEmailTemplateSchema = z
  .object(TemplateFields)
  .strict()
  .refine((t) => (t.visibility === 'team') === Boolean(t.teamId), { path: ['teamId'] });
export const UpdateEmailTemplateSchema = z
  .object({
    name: TemplateFields.name.optional(),
    category: TemplateFields.category,
    locale: TemplateFields.locale.optional(),
    subject: TemplateFields.subject.optional(),
    body: TemplateFields.body.optional(),
    visibility: TemplateFields.visibility.optional(),
    teamId: TemplateFields.teamId,
    variants: TemplateFields.variants,
    version: Version,
  })
  .strict();

export const EmailTemplateQuerySchema = z
  .object({
    q: z.string().trim().max(200).optional(),
    visibility: TemplateVisibility.optional(),
    locale: z.string().max(20).optional(),
  })
  .strict();

/** Registro del que salen los valores: el de la ficha o uno elegido para la vista previa. */
export const TemplateContextSchema = z
  .object({
    personId: Id.nullish(),
    customerId: Id.nullish(),
    leadId: Id.nullish(),
    opportunityId: Id.nullish(),
    proposalId: Id.nullish(),
  })
  .strict();

export const RenderTemplateSchema = z
  .object({
    /** Una plantilla guardada, o el contenido que se está editando. */
    templateId: Id.nullish(),
    subject: z.string().max(300).nullish(),
    body: RichTextSchema.nullish(),
    context: TemplateContextSchema.default({}),
  })
  .strict()
  .refine((v) => v.templateId || (v.subject !== undefined && v.body), { path: ['templateId'] });

export const RenderedTemplateSchema = z.object({
  subject: z.string(),
  body: z.custom<RichTextNode>(),
  /** Variables sin valor para ese registro (quedan vacías). */
  missing: z.array(z.string()),
  /** Variables que no existen en el catálogo (quedan como texto). */
  unknown: z.array(z.string()),
  /** E13: idioma usado (el del cliente si la plantilla lo tiene; si no, el de la plantilla). */
  locale: z.string(),
});

// ── Redactor: sugerencias ─────────────────────────────────────
export const ComposeContextQuerySchema = z
  .object({
    customerId: Id.optional(),
    leadId: Id.optional(),
    opportunityId: Id.optional(),
    proposalId: Id.optional(),
  })
  .strict();

/** Lo que el redactor propone al abrirse desde una ficha. */
export const ComposeContextSchema = z.object({
  /** Contactos del registro con su correo principal. */
  suggestions: z.array(
    z.object({
      address: z.string(),
      name: z.string(),
      personId: Id.nullable(),
      primary: z.boolean(),
    }),
  ),
  /** Documentos de los registros, ya analizados. */
  files: z.array(EmailAttachmentSchema),
  links: z.object({
    customers: z.array(CustomerRefSchema),
    leads: z.array(LeadRefSchema),
    opportunities: z.array(OpportunityRefSchema),
  }),
  proposal: z
    .object({ id: Id, number: z.string(), version: Version, versionNumber: z.number().int() })
    .nullable(),
  signature: z.custom<RichTextNode>().nullable(),
  trackingAvailable: z.boolean(),
  sender: EmailAddressSchema,
  /** E15: `crm` (remitente del CRM, D29) o el buzón conectado desde el que sale. */
  senderVia: z.enum(['crm', 'google', 'microsoft']),
  /** El buzón conectado necesita volver a conectarse: no se puede enviar hasta hacerlo. */
  mailboxReconnect: z.boolean(),
});

// ── Configuración ─────────────────────────────────────────────
export const CommunicationSettingsSchema = z.object({
  trackingEnabled: z.boolean(),
  /** Remitente de los correos (D29), de sólo lectura. */
  senderAddress: z.string(),
  version: Version,
});
export const UpdateCommunicationSettingsSchema = z
  .object({ trackingEnabled: z.boolean(), version: Version })
  .strict();

export const MyMailSettingsSchema = z.object({
  signature: z.custom<RichTextNode>().nullable(),
  /** Dirección para registrar en el CRM los correos que se envían desde otro programa (D30). */
  bccAddress: z.string(),
});
export const UpdateMyMailSettingsSchema = z
  .object({ signature: RichTextSchema.nullable() })
  .strict();

export type ComposeEmail = z.infer<typeof ComposeEmailSchema>;
export type EmailLinksInput = z.infer<typeof EmailLinksInputSchema>;
export type EmailMessageDto = z.infer<typeof EmailMessageSchema>;
export type EmailThreadRow = z.infer<typeof EmailThreadRowSchema>;
export type EmailThreadDto = z.infer<typeof EmailThreadSchema>;
export type EmailThreadQuery = z.infer<typeof EmailThreadQuerySchema>;
export type UpdateEmailLinks = z.infer<typeof UpdateEmailLinksSchema>;
export type EmailTemplateDto = z.infer<typeof EmailTemplateSchema>;
export type CreateEmailTemplate = z.infer<typeof CreateEmailTemplateSchema>;
export type UpdateEmailTemplate = z.infer<typeof UpdateEmailTemplateSchema>;
export type EmailTemplateQuery = z.infer<typeof EmailTemplateQuerySchema>;
export type TemplateContext = z.infer<typeof TemplateContextSchema>;
export type RenderTemplate = z.infer<typeof RenderTemplateSchema>;
export type RenderedTemplate = z.infer<typeof RenderedTemplateSchema>;
export type ComposeContextQuery = z.infer<typeof ComposeContextQuerySchema>;
export type ComposeContext = z.infer<typeof ComposeContextSchema>;
export type CommunicationSettings = z.infer<typeof CommunicationSettingsSchema>;
export type MyMailSettings = z.infer<typeof MyMailSettingsSchema>;

export const EmailThreadPageSchema = pageSchema(EmailThreadRowSchema);
