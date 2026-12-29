import { z } from 'zod';
import { MemberRefSchema } from './customization';
import { DomainEventType } from './domain-events';
import { pageSchema } from './pagination';

/**
 * E14: API pública y webhooks (D24, decidido el 2026-12-28).
 * - La plataforma emite las credenciales (OAuth Client Credentials); el CRM sólo las valida.
 * - Cada cliente es una cuenta técnica de la organización con un rol del CRM y alcances por módulo.
 * - Los webhooks llevan lo mínimo (tipo, id, fecha, versión y campos cambiados) y sólo de registros
 *   que el rol del cliente puede ver.
 */

const Id = z.string().uuid();
const Version = z.number().int().positive();

// ── Alcances ───────────────────────────────────────────────────
/** Módulos que la API pública expone a los clientes. El resto de las rutas les queda cerrado. */
export const API_RESOURCES = [
  'customers',
  'leads',
  'opportunities',
  'proposals',
  'activities',
  'services',
  'catalog',
] as const;
export type ApiResource = (typeof API_RESOURCES)[number];

/** `<módulo>.read` o `<módulo>.write`. La escritura incluye la lectura. */
export const ApiScope = z.enum(
  API_RESOURCES.flatMap((r) => [`${r}.read`, `${r}.write`]) as [string, ...string[]],
);
export type ApiScope = `${ApiResource}.${'read' | 'write'}`;

/** Ráfaga por cliente (decidido el 2026-12-28). La cuota diaria sale del plan (`crm.api_requests_day`). */
export const API_BURST_PER_MINUTE = 120;

// ── Clientes de API ────────────────────────────────────────────
export const ApiClientStatus = z.enum(['active', 'revoked']);

export const ApiClientSchema = z.object({
  id: Id,
  name: z.string(),
  /** Identificador del cliente en la plataforma. */
  clientId: z.string(),
  /** Cuenta técnica con la que actúa (aparece así en la auditoría y como responsable). */
  memberId: Id,
  role: z
    .object({ id: Id, name: z.object({ es: z.string(), en: z.string().optional() }) })
    .nullable(),
  scopes: z.array(ApiScope),
  status: ApiClientStatus,
  lastUsedAt: z.string().nullable(),
  createdAt: z.string(),
  createdBy: MemberRefSchema.nullable(),
  revokedAt: z.string().nullable(),
  /** Pedidos de hoy (UTC) de toda la organización y su cuota diaria (null: sin cuota). */
  usage: z.object({ today: z.number().int(), dailyLimit: z.number().int().nullable() }),
  version: Version,
});
export type ApiClientDto = z.infer<typeof ApiClientSchema>;

const Scopes = z
  .array(ApiScope)
  .min(1)
  .max(API_RESOURCES.length * 2)
  .refine((s) => new Set(s).size === s.length, { message: 'duplicate' });

export const CreateApiClientSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    clientId: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^[\w.:@-]+$/),
    roleId: Id,
    scopes: Scopes,
  })
  .strict();
export type CreateApiClient = z.infer<typeof CreateApiClientSchema>;

export const UpdateApiClientSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    roleId: Id.optional(),
    scopes: Scopes.optional(),
    version: Version,
  })
  .strict();
export type UpdateApiClient = z.infer<typeof UpdateApiClientSchema>;

export const ApiClientListSchema = z.object({ items: z.array(ApiClientSchema) });

/** Qué permite el plan y dónde se piden los tokens. */
export const IntegrationsStatusSchema = z.object({
  api: z.boolean(),
  webhooks: z.boolean(),
  /** Endpoint de tokens de la plataforma (C11). null si no se conoce. */
  tokenUrl: z.string().nullable(),
  openapiUrl: z.string(),
  dailyLimit: z.number().int().nullable(),
  burstPerMinute: z.number().int(),
});
export type IntegrationsStatus = z.infer<typeof IntegrationsStatusSchema>;

// ── Catálogo público de eventos ────────────────────────────────
/**
 * Eventos que se pueden recibir por webhook, con su nombre público. Los internos de `party.*` se
 * publican como `customer.*`, igual que la ruta `/customers`.
 */
export const WEBHOOK_EVENTS = {
  'customer.created': DomainEventType.partyCreated,
  'customer.updated': DomainEventType.partyUpdated,
  'customer.owner_changed': DomainEventType.partyOwnerChanged,
  'customer.merged': DomainEventType.partyMerged,
  'customer.deleted': DomainEventType.partyDeleted,
  'customer.restored': DomainEventType.partyRestored,
  'lead.created': DomainEventType.leadCreated,
  'lead.updated': DomainEventType.leadUpdated,
  'lead.owner_changed': DomainEventType.leadOwnerChanged,
  'lead.status_changed': DomainEventType.leadStatusChanged,
  'lead.disqualified': DomainEventType.leadDisqualified,
  'lead.reopened': DomainEventType.leadReopened,
  'lead.converted': DomainEventType.leadConverted,
  'lead.deleted': DomainEventType.leadDeleted,
  'lead.restored': DomainEventType.leadRestored,
  'opportunity.created': DomainEventType.opportunityCreated,
  'opportunity.updated': DomainEventType.opportunityUpdated,
  'opportunity.owner_changed': DomainEventType.opportunityOwnerChanged,
  'opportunity.stage_changed': DomainEventType.opportunityStageChanged,
  'opportunity.won': DomainEventType.opportunityWon,
  'opportunity.lost': DomainEventType.opportunityLost,
  'opportunity.reopened': DomainEventType.opportunityReopened,
  'opportunity.deleted': DomainEventType.opportunityDeleted,
  'opportunity.restored': DomainEventType.opportunityRestored,
  'proposal.created': DomainEventType.proposalCreated,
  'proposal.sent': DomainEventType.proposalSent,
  'proposal.accepted': DomainEventType.proposalAccepted,
  'proposal.declined': DomainEventType.proposalDeclined,
  'proposal.expired': DomainEventType.proposalExpired,
  'proposal.withdrawn': DomainEventType.proposalWithdrawn,
  'proposal.deleted': DomainEventType.proposalDeleted,
  'proposal.restored': DomainEventType.proposalRestored,
  'activity.created': DomainEventType.activityCreated,
  'activity.updated': DomainEventType.activityUpdated,
  'activity.completed': DomainEventType.activityCompleted,
  'activity.cancelled': DomainEventType.activityCancelled,
  'activity.deleted': DomainEventType.activityDeleted,
  'activity.restored': DomainEventType.activityRestored,
  'service.created': DomainEventType.serviceCreated,
  'service.updated': DomainEventType.serviceUpdated,
  'service.status_changed': DomainEventType.serviceStatusChanged,
  'service.renewed': DomainEventType.serviceRenewed,
  'service.not_renewed': DomainEventType.serviceNotRenewed,
  'service.cancelled': DomainEventType.serviceCancelled,
  'service.deleted': DomainEventType.serviceDeleted,
  'service.restored': DomainEventType.serviceRestored,
} as const satisfies Record<string, DomainEventType>;
export type WebhookEvent = keyof typeof WEBHOOK_EVENTS;
export const WebhookEventSchema = z.enum(
  Object.keys(WEBHOOK_EVENTS) as [WebhookEvent, ...WebhookEvent[]],
);

/** Objeto público de cada evento y módulo cuyo alcance de lectura se necesita para recibirlo. */
export const WEBHOOK_OBJECTS = {
  customer: 'customers',
  lead: 'leads',
  opportunity: 'opportunities',
  proposal: 'proposals',
  activity: 'activities',
  service: 'services',
} as const satisfies Record<string, ApiResource>;
export type WebhookObject = keyof typeof WEBHOOK_OBJECTS;

export const webhookObjectOf = (event: WebhookEvent): WebhookObject =>
  event.slice(0, event.indexOf('.')) as WebhookObject;

/** Cuerpo de cada entrega. Lo mínimo: el sistema externo consulta la API con su credencial. */
export const WebhookPayloadSchema = z.object({
  /** Id del evento: es el mismo en los reintentos y sirve para descartar duplicados. */
  id: Id,
  type: WebhookEventSchema,
  apiVersion: z.literal('v1'),
  occurredAt: z.string(),
  data: z.object({
    object: z.enum(Object.keys(WEBHOOK_OBJECTS) as [WebhookObject, ...WebhookObject[]]),
    id: z.string(),
    /** En `*.updated`: nombres de los campos que cambiaron, sin valores. */
    fields: z.array(z.string()).optional(),
  }),
});
export type WebhookPayload = z.infer<typeof WebhookPayloadSchema>;

/** Prueba enviada desde Configuración: no corresponde a ningún registro. */
export const WEBHOOK_PING = 'webhook.ping';

// ── Suscripciones ──────────────────────────────────────────────
export const WebhookStatus = z.enum(['active', 'paused', 'disabled']);
export type WebhookStatus = z.infer<typeof WebhookStatus>;

/** Fallas seguidas que desactivan una suscripción. */
export const WEBHOOK_MAX_FAILURES = 20;
/** Suscripciones por organización. */
export const MAX_WEBHOOKS = 25;

export const WebhookSchema = z.object({
  id: Id,
  url: z.string(),
  description: z.string().nullable(),
  events: z.array(WebhookEventSchema),
  apiClient: z.object({ id: Id, name: z.string(), status: ApiClientStatus }),
  status: WebhookStatus,
  consecutiveFailures: z.number().int(),
  lastDeliveryAt: z.string().nullable(),
  disabledAt: z.string().nullable(),
  /** Últimos caracteres del secreto. */
  secretHint: z.string(),
  createdAt: z.string(),
  version: Version,
});
export type WebhookDto = z.infer<typeof WebhookSchema>;

const WebhookUrl = z
  .string()
  .trim()
  .max(2000)
  .url()
  .refine((u) => /^https?:\/\//i.test(u), { message: 'scheme' });
const Events = z
  .array(WebhookEventSchema)
  .min(1)
  .refine((e) => new Set(e).size === e.length, { message: 'duplicate' });

export const CreateWebhookSchema = z
  .object({
    url: WebhookUrl,
    apiClientId: Id,
    events: Events,
    description: z.string().trim().max(300).nullish(),
  })
  .strict();
export type CreateWebhook = z.infer<typeof CreateWebhookSchema>;

export const UpdateWebhookSchema = z
  .object({
    url: WebhookUrl.optional(),
    events: Events.optional(),
    description: z.string().trim().max(300).nullish(),
    /** `disabled` sólo lo pone el sistema; volver a `active` reinicia el contador de fallas. */
    status: z.enum(['active', 'paused']).optional(),
    version: Version,
  })
  .strict();
export type UpdateWebhook = z.infer<typeof UpdateWebhookSchema>;

export const WebhookListSchema = z.object({ items: z.array(WebhookSchema) });
/** El secreto se muestra una sola vez: al crear y al rotar. */
export const WebhookWithSecretSchema = WebhookSchema.extend({ secret: z.string() });

export const WebhookDeliveryStatus = z.enum(['pending', 'succeeded', 'failed']);
export const WebhookDeliverySchema = z.object({
  id: Id,
  eventId: Id,
  eventType: z.string(),
  status: WebhookDeliveryStatus,
  attempts: z.number().int(),
  responseStatus: z.number().int().nullable(),
  error: z.string().nullable(),
  durationMs: z.number().int().nullable(),
  createdAt: z.string(),
  deliveredAt: z.string().nullable(),
  nextAttemptAt: z.string().nullable(),
});
export type WebhookDeliveryDto = z.infer<typeof WebhookDeliverySchema>;
export const WebhookDeliveryPageSchema = pageSchema(WebhookDeliverySchema);
export const WebhookDeliveryQuerySchema = z.object({
  cursor: z.string().max(200).optional(),
  status: WebhookDeliveryStatus.optional(),
});
