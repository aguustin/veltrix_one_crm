import { ErrorCode, type FieldError } from '@crm/contracts';

const STATUS: Record<ErrorCode, number> = {
  validation_failed: 400,
  invalid_cursor: 400,
  not_found: 404,
  conflict: 409,
  version_conflict: 409,
  rate_limited: 429,
  internal_error: 500,
  service_unavailable: 503,
  unauthenticated: 401,
  invalid_token: 401,
  forbidden: 403,
  organization_required: 403,
  product_not_enabled: 403,
  organization_suspended: 403,
  organization_unavailable: 403,
  crm_access_required: 403,
  role_required: 403,
  feature_not_available: 403,
  permission_escalation: 403,
  last_admin: 409,
  role_locked: 409,
  role_in_use: 409,
  api_scope_required: 403,
  idempotency_key_reused: 422,
  idempotency_in_progress: 409,
  webhook_url_not_allowed: 400,
  mailbox_connect_failed: 400,
  mailbox_reconnect_required: 409,
  whatsapp_window_closed: 409,
  whatsapp_consent_required: 409,
  whatsapp_opted_out: 409,
  whatsapp_number_invalid: 400,
  identity_link_conflict: 409,
  sharing_not_allowed: 403,
  handoff_exists: 409,
  ecosystem_unavailable: 503,
  invalid_signature: 401,
  platform_unavailable: 503,
};

/** Error de aplicación con código estable del catálogo (docs/arquitectura.md §10). */
export class AppError extends Error {
  readonly status: number;

  constructor(
    readonly code: ErrorCode,
    detail?: string,
    readonly fieldErrors?: FieldError[],
  ) {
    super(detail ?? code);
    this.name = 'AppError';
    this.status = STATUS[code];
  }
}

export const titles: Record<ErrorCode, string> = {
  validation_failed: 'Validation failed',
  invalid_cursor: 'Invalid cursor',
  not_found: 'Not found',
  conflict: 'Conflict',
  version_conflict: 'Version conflict',
  rate_limited: 'Too many requests',
  internal_error: 'Internal error',
  service_unavailable: 'Service unavailable',
  unauthenticated: 'Authentication required',
  invalid_token: 'Invalid token',
  forbidden: 'Forbidden',
  organization_required: 'Organization required',
  product_not_enabled: 'Product not enabled',
  organization_suspended: 'Organization suspended',
  organization_unavailable: 'Organization unavailable',
  crm_access_required: 'CRM access required',
  role_required: 'CRM role required',
  feature_not_available: 'Feature not included in the plan',
  permission_escalation: 'Cannot grant permissions you do not have',
  last_admin: 'The organization needs at least one CRM administrator',
  role_locked: 'This role cannot be changed',
  role_in_use: 'The role has assigned members',
  api_scope_required: 'The API client lacks the scope for this route',
  idempotency_key_reused: 'Idempotency-Key reused with a different request',
  idempotency_in_progress: 'A request with this Idempotency-Key is in progress',
  webhook_url_not_allowed: 'Webhook URL not allowed',
  mailbox_connect_failed: 'Mailbox connection failed',
  mailbox_reconnect_required: 'Mailbox needs to be reconnected',
  whatsapp_window_closed: 'WhatsApp 24-hour window is closed',
  whatsapp_consent_required: 'WhatsApp consent required',
  whatsapp_opted_out: 'Contact opted out of WhatsApp',
  whatsapp_number_invalid: 'WhatsApp number not recognized',
  identity_link_conflict: 'Customer or subject already linked',
  sharing_not_allowed: 'No sharing policy allows this',
  handoff_exists: 'Already created in the other product',
  ecosystem_unavailable: 'Veltrix product unavailable',
  invalid_signature: 'Invalid signature',
  platform_unavailable: 'Platform unavailable',
};

export function statusFor(code: ErrorCode): number {
  return STATUS[code];
}
