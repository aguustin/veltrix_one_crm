import { z } from 'zod';
import { CustomerRefSchema } from './customers';
import { LeadRefSchema } from './leads';
import { OpportunityRefSchema } from './opportunities';
import { ProposalRefSchema } from './proposals';
import { pageSchema } from './pagination';

const Id = z.string().uuid();

/** Tipos de aviso (docs/arquitectura.md §13). Cada etapa agrega los suyos. */
export const NotificationType = z.enum([
  'record_assigned',
  'activity_assigned',
  'activity_reminder',
  'activity_overdue',
  'team_activity_overdue',
  'opportunity_stalled',
  'team_opportunity_closed',
  'proposal_approval_requested',
  'proposal_approval_decided',
  'import_finished',
  'renewal_due',
  'renewal_auto_renewed',
  'email_received',
  'email_failed',
]);
export const NotificationChannel = z.enum(['in_app', 'email']);
/** Los resúmenes diario y semanal llegan en E13. */
export const NotificationFrequency = z.enum(['immediate', 'off']);

export type NotificationType = z.infer<typeof NotificationType>;
export type NotificationChannel = z.infer<typeof NotificationChannel>;
export type NotificationFrequency = z.infer<typeof NotificationFrequency>;

type Defaults = Record<NotificationChannel, NotificationFrequency>;

/** Valores iniciales. Cada organización puede cambiarlos y cada usuario, los suyos. */
export const NOTIFICATION_DEFAULTS: Record<NotificationType, Defaults> = {
  record_assigned: { in_app: 'immediate', email: 'immediate' },
  activity_assigned: { in_app: 'immediate', email: 'immediate' },
  activity_reminder: { in_app: 'immediate', email: 'off' },
  activity_overdue: { in_app: 'immediate', email: 'off' },
  /** Sólo para supervisores: es opcional, así que empieza desactivado. */
  team_activity_overdue: { in_app: 'off', email: 'off' },
  /** Al responsable, cuando su oportunidad supera los días de la etapa (K12). */
  opportunity_stalled: { in_app: 'immediate', email: 'off' },
  /** Sólo para supervisores (F07): opcional, empieza desactivado. */
  team_opportunity_closed: { in_app: 'off', email: 'off' },
  /** Al aprobador (F04 paso 3). */
  proposal_approval_requested: { in_app: 'immediate', email: 'immediate' },
  /** Al responsable, cuando se aprueba o se piden cambios. */
  proposal_approval_decided: { in_app: 'immediate', email: 'off' },
  /** A quien la hizo, al terminar o fallar. */
  import_finished: { in_app: 'immediate', email: 'off' },
  /** Al responsable del servicio, N días antes del vencimiento (F09 paso 1). */
  renewal_due: { in_app: 'immediate', email: 'immediate' },
  /** Al responsable, cuando el CRM registró el período nuevo de una renovación automática. */
  renewal_auto_renewed: { in_app: 'immediate', email: 'off' },
  /**
   * A quien inició el hilo, cuando llega una respuesta. Las respuestas van a la dirección del CRM
   * (D29/D30), no al buzón del usuario: por eso empieza activado también por correo.
   */
  email_received: { in_app: 'immediate', email: 'immediate' },
  /** A quien lo envió, si el correo rebotó o no se pudo enviar. */
  email_failed: { in_app: 'immediate', email: 'immediate' },
};
/** Solapa "Asignaciones" de la bandeja. */
export const ASSIGNMENT_NOTIFICATIONS: readonly NotificationType[] = [
  'record_assigned',
  'activity_assigned',
];

export const NotificationSchema = z.object({
  id: Id,
  type: NotificationType,
  /** Texto a mostrar: clave del catálogo `notifications.items`. */
  titleKey: z.string(),
  params: z.record(z.unknown()),
  /** Hechos que reúne. Con más de uno enlaza al listado. */
  count: z.number().int(),
  /** null: se eliminó o quien lee ya no tiene acceso. */
  subject: z
    .discriminatedUnion('kind', [
      z.object({ kind: z.literal('customer'), customer: CustomerRefSchema }),
      z.object({ kind: z.literal('lead'), lead: LeadRefSchema }),
      z.object({ kind: z.literal('opportunity'), opportunity: OpportunityRefSchema }),
      z.object({ kind: z.literal('proposal'), proposal: ProposalRefSchema }),
      z.object({ kind: z.literal('import'), id: Id, filename: z.string() }),
      z.object({
        kind: z.literal('service'),
        id: Id,
        name: z.string(),
        customer: CustomerRefSchema,
      }),
      z.object({ kind: z.literal('email'), id: Id, subject: z.string() }),
      z.object({
        kind: z.literal('activity'),
        id: Id,
        title: z.string(),
        at: z.string().nullable(),
        allDay: z.boolean(),
        timezone: z.string(),
        customer: CustomerRefSchema.nullable(),
        lead: LeadRefSchema.nullable(),
      }),
    ])
    .nullable(),
  readAt: z.string().nullable(),
  createdAt: z.string(),
});
export const NotificationPageSchema = pageSchema(NotificationSchema);

export const NotificationQuerySchema = z.object({
  filter: z.enum(['all', 'unread', 'assignments']).default('all'),
  cursor: z.string().max(2000).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export const MarkNotificationSchema = z.object({ read: z.boolean() }).strict();
export const UnreadCountSchema = z.object({ unread: z.number().int() });

export const NotificationPreferenceSchema = z.object({
  type: NotificationType,
  channel: NotificationChannel,
  frequency: NotificationFrequency,
});
/** Matriz completa. `isDefault`: sigue el valor de la organización. */
export const NotificationPreferencesSchema = z.object({
  items: z.array(NotificationPreferenceSchema.extend({ isDefault: z.boolean() })),
});
export const UpdateNotificationPreferencesSchema = z
  .object({
    items: z
      .array(
        NotificationPreferenceSchema.extend({
          /** null: volver al valor de la organización. */
          frequency: NotificationFrequency.nullable(),
        }).strict(),
      )
      .min(1)
      .max(50),
  })
  .strict();

/**
 * Señales de `GET /api/v1/stream`. No llevan datos: avisan qué volver a pedir, y cada lectura aplica
 * el acceso vigente.
 */
export const StreamSignal = z.enum(['notifications', 'activities']);
export type StreamSignal = z.infer<typeof StreamSignal>;

export type NotificationDto = z.infer<typeof NotificationSchema>;
export type NotificationPage = z.infer<typeof NotificationPageSchema>;
export type NotificationQuery = z.infer<typeof NotificationQuerySchema>;
export type NotificationPreferenceDto = z.infer<typeof NotificationPreferenceSchema>;
export type NotificationPreferences = z.infer<typeof NotificationPreferencesSchema>;
export type UpdateNotificationPreferences = z.infer<typeof UpdateNotificationPreferencesSchema>;
