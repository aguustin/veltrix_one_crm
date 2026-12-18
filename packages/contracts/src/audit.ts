import { z } from 'zod';
import { MemberRefSchema } from './customization';
import { ActorType, AuditCategory } from './domain-events';
import { pageSchema } from './pagination';

const Id = z.string().uuid();
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/**
 * Consulta de auditoría (M17). `security` muestra los eventos de seguridad y los cambios de
 * permisos; los eventos de acceso los provee la plataforma (C07) y no están en esta tabla.
 */
export const AuditFiltersSchema = z
  .object({
    view: z.enum(['all', 'security']).default('all'),
    /** Días de la zona de la organización, ambos incluidos. */
    from: Day.optional(),
    to: Day.optional(),
    actorType: ActorType.optional(),
    actorId: Id.optional(),
    category: AuditCategory.optional(),
    entityType: z.string().max(60).optional(),
    entityId: z.string().max(200).optional(),
    /** Prefijo de la acción, p. ej. `opportunity.` o `proposal.sent`. */
    action: z.string().max(100).optional(),
  })
  .strict();
const validRange = (q: { from?: string; to?: string }) => !q.from || !q.to || q.from <= q.to;
export const AuditQuerySchema = AuditFiltersSchema.extend({
  cursor: z.string().max(2000).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
})
  .strict()
  .refine(validRange, {
    params: { code: 'invalid_range' },
    path: ['to'],
  });

export const AuditRowSchema = z.object({
  id: Id,
  occurredAt: z.string(),
  actorType: ActorType,
  /** Sólo para miembros; el resto se identifica por `actorType`. */
  actor: MemberRefSchema.nullable(),
  category: AuditCategory,
  action: z.string(),
  entityType: z.string(),
  entityId: z.string().nullable(),
  /** `{ campo: { from, to } }`; un campo sensible sin permiso llega como `{ masked: true }` (D26). */
  changes: z.record(z.unknown()),
  context: z.record(z.unknown()).nullable(),
  requestId: z.string().nullable(),
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
});
export const AuditPageSchema = pageSchema(AuditRowSchema);

export type AuditFilters = z.infer<typeof AuditFiltersSchema>;
export type AuditQuery = z.infer<typeof AuditQuerySchema>;
export type AuditRow = z.infer<typeof AuditRowSchema>;
export type AuditPage = z.infer<typeof AuditPageSchema>;
