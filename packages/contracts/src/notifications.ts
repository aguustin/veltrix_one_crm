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
  'automation_errored',
  'automation_notice',
  'mention',
  'security_alert',
  'webhook_disabled',
  'mailbox_disconnected',
  'whatsapp_received',
]);
/** `push`: Web Push en los navegadores suscritos (E13). */
export const NotificationChannel = z.enum(['in_app', 'email', 'push']);
/** E13: resumen diario o semanal por correo, a la hora local de cada usuario. */
export const NotificationFrequency = z.enum(['immediate', 'daily', 'weekly', 'off']);

export type NotificationType = z.infer<typeof NotificationType>;
export type NotificationChannel = z.infer<typeof NotificationChannel>;
export type NotificationFrequency = z.infer<typeof NotificationFrequency>;

type Defaults = Record<NotificationChannel, NotificationFrequency>;

/** Frecuencias que admite cada canal: los resúmenes son sólo por correo. */
export const CHANNEL_FREQUENCIES: Record<NotificationChannel, readonly NotificationFrequency[]> = {
  in_app: ['immediate', 'off'],
  email: ['immediate', 'daily', 'weekly', 'off'],
  push: ['immediate', 'off'],
};

/** Valores iniciales. Cada organización puede cambiarlos y cada usuario, los suyos. */
export const NOTIFICATION_DEFAULTS: Record<NotificationType, Defaults> = {
  record_assigned: { in_app: 'immediate', email: 'immediate', push: 'immediate' },
  activity_assigned: { in_app: 'immediate', email: 'immediate', push: 'immediate' },
  activity_reminder: { in_app: 'immediate', email: 'off', push: 'off' },
  activity_overdue: { in_app: 'immediate', email: 'off', push: 'off' },
  /** Sólo para supervisores: es opcional, así que empieza desactivado. */
  team_activity_overdue: { in_app: 'off', email: 'off', push: 'off' },
  /** Al responsable, cuando su oportunidad supera los días de la etapa (K12). */
  opportunity_stalled: { in_app: 'immediate', email: 'off', push: 'off' },
  /** Sólo para supervisores (F07): opcional, empieza desactivado. */
  team_opportunity_closed: { in_app: 'off', email: 'off', push: 'off' },
  /** Al aprobador (F04 paso 3). */
  proposal_approval_requested: { in_app: 'immediate', email: 'immediate', push: 'immediate' },
  /** Al responsable, cuando se aprueba o se piden cambios. */
  proposal_approval_decided: { in_app: 'immediate', email: 'off', push: 'off' },
  /** A quien la hizo, al terminar o fallar. */
  import_finished: { in_app: 'immediate', email: 'off', push: 'off' },
  /** Al responsable del servicio, N días antes del vencimiento (F09 paso 1). */
  renewal_due: { in_app: 'immediate', email: 'immediate', push: 'immediate' },
  /** Al responsable, cuando el CRM registró el período nuevo de una renovación automática. */
  renewal_auto_renewed: { in_app: 'immediate', email: 'off', push: 'off' },
  /**
   * A quien inició el hilo, cuando llega una respuesta. Las respuestas van a la dirección del CRM
   * (D29/D30), no al buzón del usuario: por eso empieza activado también por correo.
   */
  email_received: { in_app: 'immediate', email: 'immediate', push: 'immediate' },
  /** A quien lo envió, si el correo rebotó o no se pudo enviar. */
  email_failed: { in_app: 'immediate', email: 'immediate', push: 'immediate' },
  /** E11: al creador de una regla que pasó a "con errores". */
  automation_errored: { in_app: 'immediate', email: 'immediate', push: 'immediate' },
  /** E11: acción "notificar" de una regla o una secuencia, sobre el registro. */
  automation_notice: { in_app: 'immediate', email: 'off', push: 'off' },
  /** E13: a quien mencionan en una nota, un comentario o una actividad que puede ver. */
  mention: { in_app: 'immediate', email: 'immediate', push: 'immediate' },
  /** E13: a quienes ven la auditoría, ante actividad sospechosa (exportaciones, eliminaciones, denegaciones). */
  security_alert: { in_app: 'immediate', email: 'immediate', push: 'off' },
  /** E14: a quien creó un webhook que se desactivó por fallas seguidas. */
  webhook_disabled: { in_app: 'immediate', email: 'immediate', push: 'off' },
  /** E15: hay que volver a conectar el buzón; mientras tanto no se sincroniza ni se envía. */
  mailbox_disconnected: { in_app: 'immediate', email: 'immediate', push: 'off' },
  /** E16: mensaje de WhatsApp en una conversación a cargo del destinatario. */
  whatsapp_received: { in_app: 'immediate', email: 'off', push: 'immediate' },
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
      z.object({ kind: z.literal('automation'), id: Id, name: z.string() }),
      /** E13: alerta de seguridad; lleva a la auditoría de esa persona. */
      z.object({
        kind: z.literal('security'),
        member: z.object({ id: Id, name: z.string() }).nullable(),
      }),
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
  /** E13: pospuesta hasta esa hora. */
  snoozedUntil: z.string().nullable(),
  createdAt: z.string(),
});
export const NotificationPageSchema = pageSchema(NotificationSchema);

export const NotificationQuerySchema = z.object({
  filter: z.enum(['all', 'unread', 'assignments', 'snoozed']).default('all'),
  cursor: z.string().max(2000).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export const MarkNotificationSchema = z.object({ read: z.boolean() }).strict();
/** E13: posponer hasta una hora (como máximo 30 días); null la vuelve a mostrar. */
export const MAX_SNOOZE_DAYS = 30;
export const SnoozeNotificationSchema = z
  .object({ until: z.string().datetime({ offset: true }).nullable() })
  .strict();

/** E13: horario de resúmenes y silencio. Las horas son locales ("HH:MM"). */
const Clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const NotificationScheduleSchema = z.object({
  digestHour: z.number().int().min(0).max(23),
  /** ISO-8601: 1 = lunes … 7 = domingo. */
  digestWeekday: z.number().int().min(1).max(7),
  quietStart: Clock.nullable(),
  quietEnd: Clock.nullable(),
});
export const UpdateNotificationScheduleSchema = NotificationScheduleSchema.strict().refine(
  (s) =>
    (s.quietStart === null) === (s.quietEnd === null) &&
    (s.quietStart === null || s.quietStart !== s.quietEnd),
  { path: ['quietEnd'], message: 'invalid' },
);
/** E13: Web Push. `publicKey` null: el entorno no tiene claves VAPID y el canal no está disponible. */
export const PushConfigSchema = z.object({ publicKey: z.string().nullable() });
export const PushSubscribeSchema = z
  .object({
    endpoint: z.string().url().max(1000).startsWith('https://'),
    keys: z
      .object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) })
      .strict(),
  })
  .strict();
export const PushUnsubscribeSchema = z.object({ endpoint: z.string().max(1000) }).strict();
export const UnreadCountSchema = z.object({ unread: z.number().int() });

export const NotificationPreferenceSchema = z.object({
  type: NotificationType,
  channel: NotificationChannel,
  frequency: NotificationFrequency,
});
/** Matriz completa. `isDefault`: sigue el valor de la organización. */
export const NotificationPreferencesSchema = z.object({
  items: z.array(NotificationPreferenceSchema.extend({ isDefault: z.boolean() })),
  /** E13: sólo en las preferencias propias. */
  schedule: NotificationScheduleSchema.nullable(),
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
export type SnoozeNotification = z.infer<typeof SnoozeNotificationSchema>;
export type NotificationSchedule = z.infer<typeof NotificationScheduleSchema>;
export type UpdateNotificationSchedule = z.infer<typeof UpdateNotificationScheduleSchema>;
export type PushConfig = z.infer<typeof PushConfigSchema>;
export type PushSubscribe = z.infer<typeof PushSubscribeSchema>;
export type PushUnsubscribe = z.infer<typeof PushUnsubscribeSchema>;
