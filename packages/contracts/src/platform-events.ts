import { z } from 'zod';

/**
 * Eventos de la plataforma Veltrix hacia el CRM (contrato C08, docs/integracion-plataforma.md).
 *
 * ⚠ FORMA CONCEPTUAL: expresa lo que el CRM necesita. Debe validarse con el equipo de plataforma.
 * El CRM no confía en el contenido de `data` para el estado: ante cada evento vuelve a consultar
 * el estado actual en el directorio, lo que lo hace tolerante a eventos desordenados.
 */
export const PlatformEventType = z.enum([
  'product.enabled',
  'product.disabled',
  'organization.updated',
  'organization.suspended',
  'organization.reactivated',
  'organization.deleted',
  'membership.added',
  'membership.updated',
  'membership.removed',
  'user.updated',
  'user.deactivated',
  'product_access.granted',
  'product_access.revoked',
  'entitlements.changed',
  // E17: identidad global, políticas y eventos entre productos (mismo sobre, §5.9).
  'subject.merged',
  'sharing_policy.changed',
  'desk.support_summary.changed',
]);
export type PlatformEventType = z.infer<typeof PlatformEventType>;

export const PlatformEventEnvelopeSchema = z.object({
  /** Identificador único del evento (deduplicación). */
  id: z.string().min(1).max(200),
  type: z.string().min(1).max(100),
  /** Versión del esquema del evento. */
  specVersion: z.string().default('1'),
  occurredAt: z.string().datetime(),
  /** Id global de la organización (opaco). */
  organizationId: z.string().min(1).max(200),
  /** Producto afectado, cuando aplica. */
  product: z.string().optional(),
  /** Id global del usuario afectado, cuando aplica. */
  userId: z.string().min(1).max(200).optional(),
  data: z.record(z.unknown()).default({}),
});

export type PlatformEventEnvelope = z.infer<typeof PlatformEventEnvelopeSchema>;

/** Encabezado de firma conceptual: `t=<unix>,v1=<hex hmac-sha256("t.body")>`. */
export const PLATFORM_SIGNATURE_HEADER = 'x-veltrix-signature';
/** Tolerancia de reloj para la firma. */
export const PLATFORM_SIGNATURE_TOLERANCE_SECONDS = 300;
