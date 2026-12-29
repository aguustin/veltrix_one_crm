import { z } from 'zod';
import { UpdateEmailLinksSchema } from './communication';
import { CustomerRefSchema } from './customers';
import { LeadRefSchema } from './leads';
import { OpportunityRefSchema } from './opportunities';
import { pageSchema } from './pagination';

const Id = z.string().uuid();
const Version = z.number().int().positive();

/**
 * E16: WhatsApp Business (D35, decidido el 2026-12-29).
 * - Cloud API de Meta; los números son de la organización y los configura un administrador.
 * - Cada conversación queda a cargo del responsable del contacto o de quien la inició. Las de
 *   números desconocidos quedan "Sin vincular" (sólo alcance de organización).
 * - Sin plantilla sólo se escribe dentro de las 24 h desde el último mensaje del contacto. Para
 *   iniciar con plantilla hace falta el consentimiento registrado; la baja lo impide.
 */
export const WHATSAPP_FEATURE = 'crm.integrations.whatsapp';
export const WHATSAPP_WINDOW_HOURS = 24;
export const WHATSAPP_MAX_NUMBERS = 10;
export const WHATSAPP_TEXT_MAX = 4096;
/** Palabras que dan de baja (sin distinguir mayúsculas ni acentos). */
export const WHATSAPP_OPT_OUT_WORDS = ['baja', 'stop', 'unsubscribe', 'cancelar suscripcion'];

/** E.164: `+` y entre 8 y 15 dígitos. */
export const E164 = z
  .string()
  .trim()
  .transform((v) => `+${v.replace(/\D/g, '')}`)
  .pipe(z.string().regex(/^\+[1-9]\d{7,14}$/));

// ── Números ───────────────────────────────────────────────────
export const WhatsAppNumberSchema = z.object({
  id: Id,
  name: z.string(),
  displayPhone: z.string(),
  phoneNumberId: z.string(),
  wabaId: z.string(),
  status: z.enum(['active', 'disabled']),
  templatesSyncedAt: z.string().nullable(),
  templateCount: z.number().int(),
  version: Version,
});
export const CreateWhatsAppNumberSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    phoneNumberId: z.string().trim().regex(/^\w{1,64}$/),
    wabaId: z.string().trim().regex(/^\w{1,64}$/),
    /** Token del usuario del sistema de Meta. Se guarda cifrado y no se vuelve a mostrar. */
    accessToken: z.string().trim().min(10).max(1000),
  })
  .strict();
export const UpdateWhatsAppNumberSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    status: z.enum(['active', 'disabled']).optional(),
    accessToken: z.string().trim().min(10).max(1000).optional(),
    version: Version,
  })
  .strict();
export const WhatsAppSettingsSchema = z.object({
  /** Dirección que hay que configurar como webhook en la app de Meta. */
  webhookUrl: z.string(),
  numbers: z.array(WhatsAppNumberSchema),
});

export const WhatsAppTemplateSchema = z.object({
  id: Id,
  numberId: Id,
  name: z.string(),
  language: z.string(),
  category: z.string(),
  status: z.string(),
  bodyText: z.string(),
  paramCount: z.number().int(),
});

// ── Conversaciones ────────────────────────────────────────────
export const WhatsAppMessageSchema = z.object({
  id: Id,
  direction: z.enum(['outbound', 'inbound']),
  type: z.string(),
  body: z.string(),
  templateName: z.string().nullable(),
  status: z.enum(['queued', 'sent', 'delivered', 'read', 'failed', 'received']),
  errorDetail: z.string().nullable(),
  file: z
    .object({ id: Id, filename: z.string(), mimeType: z.string(), scanStatus: z.string() })
    .nullable(),
  sentBy: z.object({ id: Id, name: z.string() }).nullable(),
  at: z.string(),
});

export const WhatsAppConsentStatus = z.enum(['granted', 'revoked', 'none']);
export const WhatsAppConversationRowSchema = z.object({
  id: Id,
  number: z.object({ id: Id, name: z.string(), displayPhone: z.string() }),
  contactPhone: z.string(),
  contactName: z.string().nullable(),
  owner: z.object({ id: Id, name: z.string() }).nullable(),
  lastMessageAt: z.string(),
  lastMessagePreview: z.string(),
  unreadCount: z.number().int(),
  linked: z.boolean(),
});
export const WhatsAppConversationSchema = WhatsAppConversationRowSchema.extend({
  links: z.object({
    customers: z.array(CustomerRefSchema),
    leads: z.array(LeadRefSchema),
    opportunities: z.array(OpportunityRefSchema),
  }),
  /** Hasta cuándo se puede escribir sin plantilla. Null: ventana cerrada. */
  windowEndsAt: z.string().nullable(),
  consent: z.object({
    status: WhatsAppConsentStatus,
    source: z.string().nullable(),
    at: z.string().nullable(),
    version: z.number().int().nullable(),
  }),
  messages: z.array(WhatsAppMessageSchema),
  canSend: z.boolean(),
});

export const WhatsAppConversationQuerySchema = z
  .object({
    filter: z.enum(['all', 'mine', 'unlinked']).default('all'),
    q: z.string().trim().max(100).optional(),
    /** Conversaciones vinculadas a un registro (la pestaña de la ficha). */
    customerId: Id.optional(),
    leadId: Id.optional(),
    opportunityId: Id.optional(),
    cursor: z.string().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(30),
  })
  .strict();

/** Números desde los que puede escribir quien tiene `communication.send`. */
export const WhatsAppSenderSchema = z.object({
  numbers: z.array(z.object({ id: Id, name: z.string(), displayPhone: z.string() })),
});

/** Para iniciar desde una ficha: con el número de la organización y el teléfono del contacto. */
export const StartWhatsAppSchema = z
  .object({
    numberId: Id,
    phone: E164,
    customerId: Id.optional(),
    leadId: Id.optional(),
    opportunityId: Id.optional(),
  })
  .strict();

export const SendWhatsAppSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string().trim().min(1).max(WHATSAPP_TEXT_MAX) }).strict(),
  z
    .object({
      type: z.literal('template'),
      templateId: Id,
      params: z.array(z.string().trim().min(1).max(1000)).max(20),
    })
    .strict(),
]);

/** Los mismos vínculos que los correos (clientes, leads y oportunidades). */
export const UpdateWhatsAppLinksSchema = UpdateEmailLinksSchema;

export const WhatsAppConsentSource = z.enum(['form', 'verbal', 'written', 'other']);
export const UpdateWhatsAppConsentSchema = z.discriminatedUnion('status', [
  z
    .object({
      status: z.literal('granted'),
      source: WhatsAppConsentSource,
      note: z.string().trim().max(300).optional(),
      version: z.number().int().nullable(),
    })
    .strict(),
  z.object({ status: z.literal('revoked'), version: z.number().int().nullable() }).strict(),
]);

export const WhatsAppConversationPageSchema = pageSchema(WhatsAppConversationRowSchema);

export type WhatsAppNumberDto = z.infer<typeof WhatsAppNumberSchema>;
export type CreateWhatsAppNumber = z.infer<typeof CreateWhatsAppNumberSchema>;
export type UpdateWhatsAppNumber = z.infer<typeof UpdateWhatsAppNumberSchema>;
export type WhatsAppSettings = z.infer<typeof WhatsAppSettingsSchema>;
export type WhatsAppTemplateDto = z.infer<typeof WhatsAppTemplateSchema>;
export type WhatsAppMessageDto = z.infer<typeof WhatsAppMessageSchema>;
export type WhatsAppConversationRow = z.infer<typeof WhatsAppConversationRowSchema>;
export type WhatsAppConversationDto = z.infer<typeof WhatsAppConversationSchema>;
export type WhatsAppConversationQuery = z.infer<typeof WhatsAppConversationQuerySchema>;
export type WhatsAppSender = z.infer<typeof WhatsAppSenderSchema>;
export type StartWhatsApp = z.infer<typeof StartWhatsAppSchema>;
export type SendWhatsApp = z.infer<typeof SendWhatsAppSchema>;
export type UpdateWhatsAppLinks = z.infer<typeof UpdateWhatsAppLinksSchema>;
export type UpdateWhatsAppConsent = z.infer<typeof UpdateWhatsAppConsentSchema>;
