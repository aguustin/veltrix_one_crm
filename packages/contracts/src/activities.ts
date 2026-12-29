import { z } from 'zod';
import { RichTextSchema, type RichTextNode } from './rich-text';
import { CustomerRefSchema } from './customers';
import { LeadRefSchema } from './leads';
import { OpportunityRefSchema } from './opportunities';
import { MemberRefSchema } from './customization';
import { FiltersSchema, SortSchema, type FilterType } from './filters';
import { pageSchema } from './pagination';

const Id = z.string().uuid();
const Version = z.number().int().positive();
const Instant = z.string().datetime({ offset: true });
const Day = z.string().date();

export const ActivityType = z.enum(['call', 'meeting', 'email', 'task']);
export const ActivityStatus = z.enum(['planned', 'completed', 'cancelled']);
export const ActivityPriority = z.enum(['low', 'normal', 'high']);
export const ActivityDirection = z.enum(['inbound', 'outbound']);
export type ActivityType = z.infer<typeof ActivityType>;
export type ActivityStatus = z.infer<typeof ActivityStatus>;
export type ActivityPriority = z.infer<typeof ActivityPriority>;
export type ActivityDirection = z.infer<typeof ActivityDirection>;

/** Tipos que cuentan como interacción con el cliente (indicador K30). Una tarea no lo es. */
export const INTERACTION_TYPES = ['call', 'meeting', 'email'] as const;
export const isInteraction = (type: ActivityType): boolean => type !== 'task';

/** Hora de referencia para los recordatorios de las actividades de día completo. */
export const ALL_DAY_REMINDER_HOUR = 9;
/** Las repeticiones se crean con esta anticipación. */
export const RECURRENCE_WINDOW_DAYS = 90;
export const MAX_RECURRENCE_COUNT = 365;
/** Repeticiones que puede tener una serie dentro de la ventana. */
export const MAX_CALENDAR_ITEMS = 2000;

// ── Repetición ─────────────────────────────────────────────────
/**
 * Subconjunto de RFC 5545 que ofrece la interfaz. El día del mes y el "segundo martes" se derivan
 * de la fecha de la primera ocurrencia.
 */
export const RecurrenceSchema = z
  .object({
    freq: z.enum(['daily', 'weekly', 'monthly', 'yearly']),
    interval: z.number().int().min(1).max(99).default(1),
    /** Semanal: días ISO (1 = lunes … 7 = domingo). Vacío = el de la primera ocurrencia. */
    weekdays: z
      .array(z.number().int().min(1).max(7))
      .max(7)
      .default([])
      .transform((d) => [...new Set(d)].sort((a, b) => a - b)),
    /** Mensual: mismo número de día o misma semana ("segundo martes"). */
    monthlyBy: z.enum(['day', 'weekday']).default('day'),
    until: Day.nullish(),
    count: z.number().int().min(2).max(MAX_RECURRENCE_COUNT).nullish(),
  })
  .strict()
  .refine((r) => !(r.until && r.count), { message: 'Only one end', path: ['count'] });

/** Alcance de un cambio sobre una actividad que se repite. */
export const SeriesScope = z.enum(['this', 'following', 'all']);

// ── Alta y edición ─────────────────────────────────────────────
const Description = RichTextSchema.nullish();

export const ParticipantInputSchema = z
  .object({
    memberId: Id.optional(),
    personId: Id.optional(),
    email: z.string().trim().email().max(320).optional(),
  })
  .strict()
  .refine((p) => [p.memberId, p.personId, p.email].filter(Boolean).length === 1, {
    message: 'Exactly one',
  });

const fields = {
  subject: z.string().trim().min(1).max(300),
  description: Description,
  categoryId: Id.nullish(),
  priority: ActivityPriority,
  /** Vencimiento (tarea, llamada o correo) o inicio (reunión). */
  at: Instant.nullish(),
  /** De día completo: sólo importa la fecha de `at` en `timezone`. */
  allDay: z.boolean(),
  /** IANA. Si se omite, la de quien la crea. */
  timezone: z.string().min(1).max(64),
  durationMinutes: z
    .number()
    .int()
    .min(1)
    .max(60 * 24 * 14)
    .nullish(),
  direction: ActivityDirection.nullish(),
  location: z.string().trim().max(500).nullish(),
  outcomeId: Id.nullish(),
  ownerId: Id,
  /** El primero es el principal. Sin registros es una tarea personal: sólo la ve su responsable. */
  customerIds: z
    .array(Id)
    .max(20)
    .transform((ids) => [...new Set(ids)]),
  /** Leads vinculados. Una actividad con un lead no es personal. */
  leadIds: z
    .array(Id)
    .max(20)
    .transform((ids) => [...new Set(ids)]),
  /** Oportunidades vinculadas (E5). */
  opportunityIds: z
    .array(Id)
    .max(20)
    .transform((ids) => [...new Set(ids)]),
  participants: z.array(ParticipantInputSchema).max(50),
  /** Minutos de anticipación de los avisos al responsable. */
  reminders: z
    .array(
      z
        .number()
        .int()
        .min(0)
        .max(60 * 24 * 28),
    )
    .max(5)
    .transform((m) => [...new Set(m)].sort((a, b) => a - b)),
};

export const CreateActivitySchema = z
  .object(fields)
  .partial()
  .extend({
    type: ActivityType,
    subject: fields.subject,
    /** `completed`: se registra algo que ya ocurrió en `at` (por defecto, ahora). */
    status: z.enum(['planned', 'completed']).default('planned'),
    recurrence: RecurrenceSchema.nullish(),
  })
  .strict();

export const UpdateActivitySchema = z
  .object(fields)
  .partial()
  .extend({
    version: Version,
    /** Obligatorio al cambiar una que se repite. */
    scope: SeriesScope.default('this'),
    /** Sólo con alcance `following` o `all`. null termina la serie en esta ocurrencia. */
    recurrence: RecurrenceSchema.nullish(),
  })
  .strict();

export const ActivityStatusSchema = z
  .object({
    status: ActivityStatus,
    version: Version.optional(),
    /** Sólo al completar. Por defecto, ahora. */
    completedAt: Instant.optional(),
    outcomeId: Id.nullish(),
    durationMinutes: fields.durationMinutes,
    description: Description,
  })
  .strict();

export const DeleteActivityQuerySchema = z.object({ scope: SeriesScope.default('this') });

// ── Lectura ────────────────────────────────────────────────────
export const ActivityRowSchema = z.object({
  id: Id,
  type: ActivityType,
  subject: z.string(),
  status: ActivityStatus,
  priority: ActivityPriority,
  categoryId: Id.nullable(),
  outcomeId: Id.nullable(),
  direction: ActivityDirection.nullable(),
  location: z.string().nullable(),
  /** Momento a partir del cual está vencida. */
  dueAt: z.string().nullable(),
  startAt: z.string().nullable(),
  endAt: z.string().nullable(),
  allDay: z.boolean(),
  timezone: z.string(),
  durationMinutes: z.number().int().nullable(),
  completedAt: z.string().nullable(),
  overdue: z.boolean(),
  owner: MemberRefSchema,
  /** Quien la asignó, si no fue su responsable. */
  assignedBy: MemberRefSchema.nullable(),
  /** El principal primero. */
  customers: z.array(CustomerRefSchema),
  leads: z.array(LeadRefSchema),
  opportunities: z.array(OpportunityRefSchema),
  participantCount: z.number().int(),
  recurring: z.boolean(),
  createdAt: z.string(),
  version: Version,
  can: z.object({ edit: z.boolean(), delete: z.boolean(), assign: z.boolean() }),
});

export const ActivityParticipantSchema = z.object({
  id: Id,
  member: MemberRefSchema.nullable(),
  person: CustomerRefSchema.nullable(),
  email: z.string().nullable(),
});

export const ActivitySchema = ActivityRowSchema.extend({
  description: z.custom<RichTextNode>().nullable(),
  participants: z.array(ActivityParticipantSchema),
  reminders: z.array(z.number().int()),
  recurrence: RecurrenceSchema.nullable(),
  createdBy: MemberRefSchema.nullable(),
  completedBy: MemberRefSchema.nullable(),
  updatedAt: z.string(),
  /** E10: hilo del correo registrado que originó la actividad. */
  emailThreadId: Id.nullable(),
});

/** Campos filtrables de la lista. `customerId` admite el registro vinculado. */
export const ACTIVITY_FILTERS = {
  type: 'select',
  status: 'select',
  priority: 'select',
  ownerId: 'select',
  teamId: 'select',
  categoryId: 'select',
  outcomeId: 'select',
  customerId: 'select',
  leadId: 'select',
  opportunityId: 'select',
  createdBy: 'select',
  assignedBy: 'select',
  dueAt: 'date',
  completedAt: 'date',
} as const satisfies Record<string, FilterType>;

export const ACTIVITY_SORTS = ['dueAt', 'completedAt', 'createdAt', 'subject'] as const;
export const ActivityTab = z.enum([
  'all',
  'mine',
  'assigned_by_me',
  'team',
  'overdue',
  'completed',
]);

export const ActivityQuerySchema = z
  .object({
    tab: ActivityTab.default('all'),
    q: z.string().trim().max(200).optional(),
    filters: FiltersSchema,
    sort: z.array(SortSchema).max(3).default([]),
    cursor: z.string().max(2000).optional(),
    limit: z.number().int().min(1).max(200).default(50),
  })
  .strict();
export const ActivityPageSchema = pageSchema(ActivityRowSchema).extend({
  total: z.number().int().nullable(),
  totalCapped: z.boolean(),
});

/** Secciones de Mi día. Cada una trae hasta 100 actividades; `counts`, el total. */
export const MyDaySchema = z.object({
  overdue: z.array(ActivityRowSchema),
  today: z.array(ActivityRowSchema),
  upcoming: z.array(ActivityRowSchema),
  undated: z.array(ActivityRowSchema),
  counts: z.object({
    overdue: z.number().int(),
    today: z.number().int(),
    upcoming: z.number().int(),
    undated: z.number().int(),
    /** Indicador K28: completadas hoy. */
    completedToday: z.number().int(),
  }),
});
export const ActivityCountsSchema = z.object({
  overdue: z.number().int(),
  today: z.number().int(),
});

const MAX_CALENDAR_DAYS = 62;
export const CalendarQuerySchema = z
  .object({
    from: Instant,
    to: Instant,
    /** Vacío: sólo las propias. */
    ownerIds: z.array(Id).max(50).default([]),
  })
  .strict()
  .refine(
    (q) => {
      const span = Date.parse(q.to) - Date.parse(q.from);
      return span > 0 && span <= MAX_CALENDAR_DAYS * 86_400_000;
    },
    { message: 'Invalid range', path: ['to'] },
  );
export const CalendarSchema = z.object({
  items: z.array(ActivityRowSchema),
  /** Hay más de MAX_CALENDAR_ITEMS en el período. */
  capped: z.boolean(),
});
/** Usuarios cuyo calendario puede superponer quien consulta. */
export const CalendarMembersSchema = z.object({ items: z.array(MemberRefSchema) });

// ── Plantillas ─────────────────────────────────────────────────
const templateFields = {
  name: z.string().trim().min(1).max(120),
  type: ActivityType,
  categoryId: Id.nullish(),
  subject: fields.subject,
  description: Description,
  durationMinutes: fields.durationMinutes,
  priority: ActivityPriority,
  /** Vencimiento sugerido, en días desde hoy. */
  defaultDueOffsetDays: z.number().int().min(0).max(365).nullish(),
  /** E13: nombre y asunto en el otro idioma. Se muestran según el idioma de quien usa el CRM. */
  translations: z
    .record(
      z.enum(['es', 'en']),
      z
        .object({
          name: z.string().trim().min(1).max(120),
          subject: fields.subject,
        })
        .strict(),
    )
    .optional(),
};
export const ActivityTemplateSchema = z.object({
  id: Id,
  name: z.string(),
  type: ActivityType,
  categoryId: Id.nullable(),
  subject: z.string(),
  description: z.custom<RichTextNode>().nullable(),
  durationMinutes: z.number().int().nullable(),
  priority: ActivityPriority,
  defaultDueOffsetDays: z.number().int().nullable(),
  translations: z.record(z.object({ name: z.string(), subject: z.string() })),
  version: Version,
});
export const CreateActivityTemplateSchema = z
  .object(templateFields)
  .partial()
  .extend({ name: templateFields.name, type: ActivityType, subject: fields.subject })
  .strict();
export const UpdateActivityTemplateSchema = z
  .object(templateFields)
  .partial()
  .extend({ version: Version })
  .strict();

export type Recurrence = z.infer<typeof RecurrenceSchema>;
export type SeriesScope = z.infer<typeof SeriesScope>;
export type ParticipantInput = z.infer<typeof ParticipantInputSchema>;
export type CreateActivity = z.infer<typeof CreateActivitySchema>;
export type UpdateActivity = z.infer<typeof UpdateActivitySchema>;
export type SetActivityStatus = z.infer<typeof ActivityStatusSchema>;
export type ActivityRow = z.infer<typeof ActivityRowSchema>;
export type ActivityDto = z.infer<typeof ActivitySchema>;
export type ActivityParticipantDto = z.infer<typeof ActivityParticipantSchema>;
export type ActivityQuery = z.infer<typeof ActivityQuerySchema>;
export type ActivityPage = z.infer<typeof ActivityPageSchema>;
export type ActivityTab = z.infer<typeof ActivityTab>;
export type MyDay = z.infer<typeof MyDaySchema>;
export type ActivityCounts = z.infer<typeof ActivityCountsSchema>;
export type CalendarQuery = z.infer<typeof CalendarQuerySchema>;
export type CalendarDto = z.infer<typeof CalendarSchema>;
export type ActivityTemplateDto = z.infer<typeof ActivityTemplateSchema>;
export type CreateActivityTemplate = z.infer<typeof CreateActivityTemplateSchema>;
export type UpdateActivityTemplate = z.infer<typeof UpdateActivityTemplateSchema>;
