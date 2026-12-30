import { z } from 'zod';

/**
 * Catálogo de códigos de error estables de la API (docs/arquitectura.md §10).
 * El cliente traduce el código; `detail` es sólo informativo para desarrolladores.
 */
export const ErrorCode = {
  // Genéricos
  validationFailed: 'validation_failed',
  invalidCursor: 'invalid_cursor',
  notFound: 'not_found',
  conflict: 'conflict',
  versionConflict: 'version_conflict',
  rateLimited: 'rate_limited',
  internal: 'internal_error',
  serviceUnavailable: 'service_unavailable',
  // Autenticación y acceso
  unauthenticated: 'unauthenticated',
  invalidToken: 'invalid_token',
  forbidden: 'forbidden',
  organizationRequired: 'organization_required',
  productNotEnabled: 'product_not_enabled',
  organizationSuspended: 'organization_suspended',
  organizationUnavailable: 'organization_unavailable',
  crmAccessRequired: 'crm_access_required',
  /** Con acceso al CRM pero sin rol asignado ("Pendiente de rol"). */
  roleRequired: 'role_required',
  featureNotAvailable: 'feature_not_available',
  /** No se puede conceder más de lo que uno mismo tiene. */
  permissionEscalation: 'permission_escalation',
  lastAdmin: 'last_admin',
  roleLocked: 'role_locked',
  roleInUse: 'role_in_use',
  // API pública (E14)
  /** El cliente de API no tiene el alcance que pide la ruta, o la ruta no está abierta a clientes. */
  apiScopeRequired: 'api_scope_required',
  /** La misma `Idempotency-Key` con otro pedido. */
  idempotencyKeyReused: 'idempotency_key_reused',
  /** Hay un pedido con la misma `Idempotency-Key` en curso. */
  idempotencyInProgress: 'idempotency_in_progress',
  /** La dirección del webhook no es pública o no usa https. */
  webhookUrlNotAllowed: 'webhook_url_not_allowed',
  /** E15: el proveedor rechazó la conexión del buzón o el pedido venció. */
  mailboxConnectFailed: 'mailbox_connect_failed',
  /** E15: el buzón conectado necesita volver a conectarse antes de enviar. */
  mailboxReconnectRequired: 'mailbox_reconnect_required',
  /** E16: pasaron más de 24 h desde el último mensaje del contacto: sólo con plantilla. */
  whatsappWindowClosed: 'whatsapp_window_closed',
  /** E16: para iniciar con plantilla hace falta el consentimiento registrado. */
  whatsappConsentRequired: 'whatsapp_consent_required',
  /** E16: el contacto se dio de baja. */
  whatsappOptedOut: 'whatsapp_opted_out',
  /** E16: Meta no reconoce el número o el token. */
  whatsappNumberInvalid: 'whatsapp_number_invalid',
  /** E17: el cliente o el sujeto ya tienen un vínculo activo (resolver primero el duplicado). */
  identityLinkConflict: 'identity_link_conflict',
  /** E17: no hay política de compartición para esta operación. */
  sharingNotAllowed: 'sharing_not_allowed',
  /** E17: ya se creó en el otro producto desde esta oportunidad. */
  handoffExists: 'handoff_exists',
  /** E17: el otro producto o la identidad global no respondieron. */
  ecosystemUnavailable: 'ecosystem_unavailable',
  // Integración con plataforma
  invalidSignature: 'invalid_signature',
  platformUnavailable: 'platform_unavailable',
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export const FieldErrorSchema = z.object({
  path: z.string(),
  code: z.string(),
  message: z.string().optional(),
});

/** RFC 9457 — application/problem+json */
export const ProblemDetailsSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  code: z.string(),
  detail: z.string().optional(),
  requestId: z.string().optional(),
  fieldErrors: z.array(FieldErrorSchema).optional(),
});

export type ProblemDetails = z.infer<typeof ProblemDetailsSchema>;
export type FieldError = z.infer<typeof FieldErrorSchema>;

export function problemType(code: string): string {
  return `urn:veltrix:crm:error:${code}`;
}
