import { z } from 'zod';
import { MemberRefSchema } from './customization';
import { FiltersSchema, type FilterType } from './filters';
import { pageSchema } from './pagination';

const Id = z.string().uuid();
const Version = z.number().int().positive();

/**
 * Automatizaciones comerciales (E11, docs/arquitectura.md §12, docs/ux-ui.md §7.13). Catálogo
 * cerrado de disparadores y acciones internas del CRM: lo externo o entre productos es de Flow.
 */

/** Salvaguardas (R20). Valores moderados aprobados el 2026-12-23. */
export const AUTOMATION_LIMITS = {
  /** Profundidad máxima de encadenamiento entre reglas. */
  depth: 3,
  /** Ejecuciones por registro y regla en un día (la regla puede bajarlo). */
  runsPerRecordPerDay: 10,
  /** Acciones por minuto en la organización. */
  actionsPerMinute: 500,
  /** Fallos seguidos que pasan la regla a "con errores". */
  failuresToError: 5,
  /** Registros existentes a los que se puede aplicar al activar. */
  existingRecords: 5000,
  actionsPerRule: 10,
  /** Demora máxima de una acción: 30 días. */
  delayMinutes: 30 * 24 * 60,
  sequenceSteps: 20,
  poolMembers: 50,
} as const;

export const AutomationEntity = z.enum(['lead', 'party', 'opportunity', 'service']);
export type AutomationEntity = z.infer<typeof AutomationEntity>;
export const AutomationStatus = z.enum(['draft', 'active', 'paused', 'errored']);
export type AutomationStatus = z.infer<typeof AutomationStatus>;
export const AutomationRunStatus = z.enum(['queued', 'running', 'succeeded', 'skipped', 'failed']);
export type AutomationRunStatus = z.infer<typeof AutomationRunStatus>;

/** Campos cuyo cambio dispara una regla (`field_changed`); además, `cf:<clave>`. */
export const AUTOMATION_CHANGE_FIELDS: Record<AutomationEntity, readonly string[]> = {
  lead: ['sourceId', 'tagIds', 'city', 'countryCode', 'companyName', 'jobTitle'],
  party: ['industryId', 'segmentId', 'sizeId', 'tagIds'],
  opportunity: ['amount', 'expectedCloseDate', 'sourceId', 'dealType', 'partyId', 'tagIds'],
  service: ['recurringAmount', 'renewalMode', 'renewalNoticeDays', 'productId'],
};

/** Campos de fecha para `date_relative`; además, los personalizados de tipo fecha. */
export const AUTOMATION_DATE_FIELDS: Record<AutomationEntity, readonly string[]> = {
  lead: ['createdAt', 'statusChangedAt', 'nextActivityAt'],
  party: ['createdAt', 'lastInteractionAt', 'nextActivityAt'],
  opportunity: ['expectedCloseDate', 'stageEnteredAt', 'createdAt', 'nextActivityAt'],
  service: ['endDate', 'createdAt'],
};

/** Condiciones sobre servicios (el resto de las entidades usa el catálogo de su listado). */
export const SERVICE_FILTERS = {
  status: 'select',
  productId: 'select',
  partyId: 'select',
  ownerId: 'select',
  teamId: 'select',
  renewalMode: 'select',
  recurringAmount: 'number',
  createdAt: 'date',
} as const satisfies Record<string, FilterType>;

const Field = z.string().min(1).max(80);

export const AutomationTriggerSchema = z
  .discriminatedUnion('type', [
    z.object({ type: z.literal('created') }).strict(),
    z.object({ type: z.literal('updated') }).strict(),
    z.object({ type: z.literal('field_changed'), field: Field }).strict(),
    z.object({ type: z.literal('owner_changed') }).strict(),
    /** Leads: estados; oportunidades: open | won | lost; clientes: estado de la relación; servicios. */
    z
      .object({
        type: z.literal('status_changed'),
        to: z.array(z.string().max(60)).max(30).default([]),
      })
      .strict(),
    /** Sólo oportunidades. Vacío: cualquier etapa. */
    z
      .object({ type: z.literal('stage_changed'), stageIds: z.array(Id).max(30).default([]) })
      .strict(),
    /** E18: sólo leads. Vacío: cualquier prioridad. */
    z
      .object({
        type: z.literal('priority_changed'),
        to: z
          .array(z.enum(['high', 'medium', 'low']))
          .max(3)
          .default([]),
      })
      .strict(),
    /** E18: sólo oportunidades. Pasó a estar en riesgo. */
    z.object({ type: z.literal('risk_flagged') }).strict(),
    /** Una actividad vinculada al registro vence (amplía los seguimientos de E3). */
    z.object({ type: z.literal('activity_overdue') }).strict(),
    /** Sólo oportunidades: eventos de sus propuestas. */
    z
      .object({
        type: z.literal('proposal_event'),
        event: z.enum(['sent', 'accepted', 'declined']),
      })
      .strict(),
    /** N días antes (negativo) o después de una fecha del registro. Se evalúa una vez por día. */
    z
      .object({
        type: z.literal('date_relative'),
        field: Field,
        offsetDays: z.number().int().min(-365).max(365),
      })
      .strict(),
    /** Programación simple, en la zona de la organización. */
    z
      .object({
        type: z.literal('schedule'),
        frequency: z.enum(['daily', 'weekly']),
        weekday: z.number().int().min(1).max(7).nullish(),
        hour: z.number().int().min(0).max(23),
      })
      .strict(),
  ])
  .superRefine((t, ctx) => {
    if (t.type === 'schedule' && t.frequency === 'weekly' && !t.weekday)
      ctx.addIssue({ code: 'custom', path: ['weekday'], params: { code: 'required' } });
  });
export type AutomationTrigger = z.infer<typeof AutomationTriggerSchema>;
export type AutomationTriggerType = AutomationTrigger['type'];

export const TRIGGERS_BY_ENTITY: Record<AutomationEntity, readonly AutomationTriggerType[]> = {
  lead: [
    'created',
    'updated',
    'field_changed',
    'owner_changed',
    'status_changed',
    'priority_changed',
    'activity_overdue',
    'date_relative',
    'schedule',
  ],
  party: [
    'created',
    'updated',
    'field_changed',
    'owner_changed',
    'status_changed',
    'activity_overdue',
    'date_relative',
    'schedule',
  ],
  opportunity: [
    'created',
    'updated',
    'field_changed',
    'owner_changed',
    'status_changed',
    'stage_changed',
    'risk_flagged',
    'activity_overdue',
    'proposal_event',
    'date_relative',
    'schedule',
  ],
  service: ['created', 'updated', 'field_changed', 'status_changed', 'date_relative', 'schedule'],
};

const Delay = z.number().int().min(0).max(AUTOMATION_LIMITS.delayMinutes).default(0);

export const AutomationActionSchema = z
  .discriminatedUnion('type', [
    z
      .object({
        type: z.literal('create_task'),
        subject: z.string().trim().min(1).max(200),
        dueInDays: z.number().int().min(0).max(365).default(0),
        assignee: z.enum(['owner', 'member']).default('owner'),
        memberId: Id.nullish(),
        priority: z.enum(['low', 'normal', 'high']).default('normal'),
        delayMinutes: Delay,
      })
      .strict(),
    z
      .object({
        type: z.literal('assign_owner'),
        /** Fijo, round-robin de un grupo, o el responsable del cliente (oportunidades y servicios). */
        mode: z.enum(['member', 'pool', 'customer_owner']),
        memberId: Id.nullish(),
        poolId: Id.nullish(),
        delayMinutes: Delay,
      })
      .strict(),
    z
      .object({
        type: z.literal('set_field'),
        field: Field,
        /** null vacía el campo (si el campo lo admite). */
        value: z.union([z.string().max(300), z.number(), z.boolean(), z.null()]),
        delayMinutes: Delay,
      })
      .strict(),
    z.object({ type: z.literal('add_tag'), tagId: Id, delayMinutes: Delay }).strict(),
    z.object({ type: z.literal('remove_tag'), tagId: Id, delayMinutes: Delay }).strict(),
    z
      .object({
        type: z.literal('notify'),
        to: z.enum(['owner', 'member', 'role']),
        memberId: Id.nullish(),
        roleId: Id.nullish(),
        message: z.string().trim().min(1).max(300),
        delayMinutes: Delay,
      })
      .strict(),
    /** Sale a nombre del responsable del registro (decisión 2026-12-23), a su contacto principal. */
    z.object({ type: z.literal('send_email'), templateId: Id, delayMinutes: Delay }).strict(),
    z.object({ type: z.literal('enroll_sequence'), sequenceId: Id, delayMinutes: Delay }).strict(),
    z
      .object({ type: z.literal('unenroll_sequence'), sequenceId: Id, delayMinutes: Delay })
      .strict(),
    /** Sólo servicios: inicia la renovación con una oportunidad (E9). */
    z.object({ type: z.literal('start_renewal'), delayMinutes: Delay }).strict(),
  ])
  .superRefine((a, ctx) => {
    const need = (ok: unknown, path: string) => {
      if (!ok) ctx.addIssue({ code: 'custom', path: [path], params: { code: 'required' } });
    };
    if (a.type === 'create_task' && a.assignee === 'member') need(a.memberId, 'memberId');
    if (a.type === 'assign_owner' && a.mode === 'member') need(a.memberId, 'memberId');
    if (a.type === 'assign_owner' && a.mode === 'pool') need(a.poolId, 'poolId');
    if (a.type === 'notify' && a.to === 'member') need(a.memberId, 'memberId');
    if (a.type === 'notify' && a.to === 'role') need(a.roleId, 'roleId');
  });
export type AutomationAction = z.infer<typeof AutomationActionSchema>;
export type AutomationActionType = AutomationAction['type'];

export const ACTIONS_BY_ENTITY: Record<AutomationEntity, readonly AutomationActionType[]> = {
  lead: [
    'create_task',
    'assign_owner',
    'set_field',
    'add_tag',
    'remove_tag',
    'notify',
    'send_email',
    'enroll_sequence',
    'unenroll_sequence',
  ],
  party: [
    'create_task',
    'assign_owner',
    'set_field',
    'add_tag',
    'remove_tag',
    'notify',
    'send_email',
    'enroll_sequence',
    'unenroll_sequence',
  ],
  opportunity: [
    'create_task',
    'assign_owner',
    'set_field',
    'add_tag',
    'remove_tag',
    'notify',
    'send_email',
    'enroll_sequence',
    'unenroll_sequence',
  ],
  service: ['create_task', 'assign_owner', 'notify', 'send_email', 'start_renewal'],
};

/** Campos que puede cambiar `set_field`; además, `cf:<clave>` (no sensibles). */
export const AUTOMATION_SET_FIELDS: Record<AutomationEntity, readonly string[]> = {
  lead: ['statusId', 'sourceId'],
  party: ['industryId', 'segmentId'],
  opportunity: ['stageId', 'sourceId', 'dealType'],
  service: [],
};

export const AutomationOptionsSchema = z
  .object({
    /** Al activar, también sobre los registros que hoy cumplen las condiciones. */
    applyToExisting: z.boolean().default(false),
    maxRunsPerRecordPerDay: z
      .number()
      .int()
      .min(1)
      .max(AUTOMATION_LIMITS.runsPerRecordPerDay)
      .default(AUTOMATION_LIMITS.runsPerRecordPerDay),
  })
  .strict();

const RuleFields = {
  name: z.string().trim().min(1).max(120),
  entityType: AutomationEntity,
  trigger: AutomationTriggerSchema,
  conditions: FiltersSchema,
  actions: z.array(AutomationActionSchema).min(1).max(AUTOMATION_LIMITS.actionsPerRule),
  options: AutomationOptionsSchema.default({}),
};
export const SaveAutomationRuleSchema = z
  .object({ ...RuleFields, version: Version.optional() })
  .strict();
export type SaveAutomationRule = z.infer<typeof SaveAutomationRuleSchema>;

export const AutomationRuleRowSchema = z.object({
  id: Id,
  name: z.string(),
  entityType: AutomationEntity,
  status: AutomationStatus,
  triggerType: z.string(),
  owner: MemberRefSchema,
  runs7d: z.number().int(),
  errors7d: z.number().int(),
  lastRunAt: z.string().nullable(),
  pausedReason: z.string().nullable(),
  updatedAt: z.string(),
});
export type AutomationRuleRow = z.infer<typeof AutomationRuleRowSchema>;

export const AutomationRuleSchema = AutomationRuleRowSchema.extend({
  trigger: AutomationTriggerSchema,
  conditions: FiltersSchema,
  actions: z.array(AutomationActionSchema),
  options: AutomationOptionsSchema,
  /** Número de la versión vigente. */
  versionNumber: z.number().int(),
  consecutiveFailures: z.number().int(),
  version: Version,
  can: z.object({ edit: z.boolean() }),
});
export type AutomationRuleDto = z.infer<typeof AutomationRuleSchema>;

export const AutomationRuleQuerySchema = z
  .object({
    status: AutomationStatus.optional(),
    entityType: AutomationEntity.optional(),
    q: z.string().trim().max(200).optional(),
  })
  .strict();

export const ActivateRuleSchema = z.object({ version: Version }).strict();
/** Cuántos registros cumplen hoy las condiciones (aviso de alcance al activar). */
export const RuleImpactSchema = z.object({
  matching: z.number().int(),
  /** Hay más que el límite: no se puede aplicar a existentes. */
  overLimit: z.boolean(),
  applyToExisting: z.boolean(),
});
export type RuleImpact = z.infer<typeof RuleImpactSchema>;

/** Probar: simula contra un registro sin ejecutar nada. */
export const TestRuleSchema = z
  .object({ rule: z.object(RuleFields).strict(), recordId: Id })
  .strict();
export const TestRuleResultSchema = z.object({
  record: z.object({ id: Id, name: z.string() }),
  /** Cumple el disparador si es de campo, fecha o estado y puede evaluarse sobre el registro. */
  conditionsMet: z.boolean(),
  conditions: z.array(z.object({ index: z.number().int(), met: z.boolean() })),
  actions: z.array(
    z.object({
      index: z.number().int(),
      type: z.string(),
      /** Qué haría, con los nombres ya resueltos. */
      effect: z.string(),
      params: z.record(z.string()),
      /** Por qué no podría ejecutarse (permiso, sin correo, etc.). */
      problem: z.string().nullable(),
    }),
  ),
});
export type TestRuleResult = z.infer<typeof TestRuleResultSchema>;

// ── Ejecuciones ────────────────────────────────────────────────
export const AutomationRunRowSchema = z.object({
  id: Id,
  rule: z.object({ id: Id, name: z.string() }),
  versionNumber: z.number().int(),
  entityType: AutomationEntity,
  record: z.object({ id: Id, name: z.string(), restricted: z.boolean() }),
  status: AutomationRunStatus,
  skipReason: z.string().nullable(),
  depth: z.number().int(),
  triggerKind: z.string(),
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
});
export type AutomationRunRow = z.infer<typeof AutomationRunRowSchema>;

export const AutomationRunSchema = AutomationRunRowSchema.extend({
  error: z.string().nullable(),
  steps: z.array(
    z.object({
      index: z.number().int(),
      actionType: z.string(),
      status: z.enum(['pending', 'succeeded', 'skipped', 'failed']),
      dueAt: z.string(),
      attempts: z.number().int(),
      result: z.record(z.unknown()).nullable(),
      error: z.string().nullable(),
      finishedAt: z.string().nullable(),
    }),
  ),
  can: z.object({ retry: z.boolean() }),
});
export type AutomationRunDto = z.infer<typeof AutomationRunSchema>;

export const AutomationRunQuerySchema = z
  .object({
    ruleId: Id.optional(),
    status: AutomationRunStatus.optional(),
    entityId: Id.optional(),
    cursor: z.string().max(2000).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();
export const AutomationRunPageSchema = pageSchema(AutomationRunRowSchema);
export type AutomationRunPage = z.infer<typeof AutomationRunPageSchema>;

// ── Secuencias ─────────────────────────────────────────────────
export const SequenceEntity = z.enum(['lead', 'person', 'opportunity']);
export type SequenceEntity = z.infer<typeof SequenceEntity>;
export const SequenceStatus = z.enum(['draft', 'active', 'paused']);
export const SequenceExit = z.enum(['replied', 'stage_changed', 'converted']);
export type SequenceExit = z.infer<typeof SequenceExit>;
export const EnrollmentStatus = z.enum(['active', 'paused', 'completed', 'exited']);

const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const SendWindowSchema = z
  .object({
    days: z.array(z.number().int().min(1).max(7)).min(1).max(7),
    from: Time,
    to: Time,
  })
  .strict()
  .refine((w) => w.from < w.to, { path: ['to'] });
export type SendWindow = z.infer<typeof SendWindowSchema>;
export const DEFAULT_SEND_WINDOW: SendWindow = {
  days: [1, 2, 3, 4, 5],
  from: '09:00',
  to: '18:00',
};

export const SequenceStepSchema = z.discriminatedUnion('actionType', [
  z
    .object({
      actionType: z.literal('create_task'),
      waitDays: z.number().int().min(0).max(365),
      businessDays: z.boolean().default(true),
      subject: z.string().trim().min(1).max(200),
      priority: z.enum(['low', 'normal', 'high']).default('normal'),
    })
    .strict(),
  z
    .object({
      actionType: z.literal('send_email'),
      waitDays: z.number().int().min(0).max(365),
      businessDays: z.boolean().default(true),
      templateId: Id,
    })
    .strict(),
  z
    .object({
      actionType: z.literal('notify'),
      waitDays: z.number().int().min(0).max(365),
      businessDays: z.boolean().default(true),
      message: z.string().trim().min(1).max(300),
    })
    .strict(),
]);
export type SequenceStepInput = z.infer<typeof SequenceStepSchema>;

export const SaveSequenceSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    entityType: SequenceEntity,
    steps: z.array(SequenceStepSchema).min(1).max(AUTOMATION_LIMITS.sequenceSteps),
    exitConditions: z.array(SequenceExit).max(3).default(['replied']),
    sendWindow: SendWindowSchema.default(DEFAULT_SEND_WINDOW),
    version: Version.optional(),
  })
  .strict();
export type SaveSequence = z.infer<typeof SaveSequenceSchema>;

export const SequenceRowSchema = z.object({
  id: Id,
  name: z.string(),
  entityType: SequenceEntity,
  status: SequenceStatus,
  stepCount: z.number().int(),
  active: z.number().int(),
  completed: z.number().int(),
  exited: z.number().int(),
  /** Salidas por respuesta o conversión (ux-ui §7.13). */
  exitedByReply: z.number().int(),
  exitedByConversion: z.number().int(),
  owner: MemberRefSchema,
  updatedAt: z.string(),
});
export type SequenceRow = z.infer<typeof SequenceRowSchema>;

export const SequenceSchema = SequenceRowSchema.extend({
  steps: z.array(SequenceStepSchema),
  exitConditions: z.array(SequenceExit),
  sendWindow: SendWindowSchema,
  version: Version,
  can: z.object({ edit: z.boolean() }),
});
export type SequenceDto = z.infer<typeof SequenceSchema>;

export const SequenceStatusInputSchema = z
  .object({ status: SequenceStatus.exclude(['draft']), version: Version })
  .strict();

export const EnrollSchema = z.object({ sequenceId: Id, recordId: Id }).strict();
export const EnrollmentQuerySchema = z
  .object({
    sequenceId: Id.optional(),
    recordId: Id.optional(),
    status: EnrollmentStatus.optional(),
  })
  .strict()
  .refine((q) => q.sequenceId || q.recordId, { path: ['sequenceId'] });

export const EnrollmentSchema = z.object({
  id: Id,
  sequence: z.object({ id: Id, name: z.string(), stepCount: z.number().int() }),
  record: z.object({ id: Id, name: z.string(), kind: SequenceEntity, restricted: z.boolean() }),
  status: EnrollmentStatus,
  currentStep: z.number().int(),
  nextRunAt: z.string().nullable(),
  exitReason: z.string().nullable(),
  lastError: z.string().nullable(),
  enrolledBy: MemberRefSchema.nullable(),
  enrolledAt: z.string(),
  finishedAt: z.string().nullable(),
  can: z.object({ exit: z.boolean() }),
});
export type EnrollmentDto = z.infer<typeof EnrollmentSchema>;

// ── Asignación de leads ───────────────────────────────────────
export const AssignmentStrategy = z.enum(['round_robin', 'weighted']);
export const PoolMemberSchema = z
  .object({
    memberId: Id,
    weight: z.number().int().min(1).max(100).default(1),
    /** D20: quien no está activo no recibe leads (vacaciones, licencias). */
    active: z.boolean().default(true),
  })
  .strict();
export const SavePoolSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    strategy: AssignmentStrategy,
    members: z.array(PoolMemberSchema).min(1).max(AUTOMATION_LIMITS.poolMembers),
    version: Version.optional(),
  })
  .strict()
  .refine((p) => new Set(p.members.map((m) => m.memberId)).size === p.members.length, {
    path: ['members'],
    params: { code: 'duplicate' },
  });
export type SavePool = z.infer<typeof SavePoolSchema>;

export const PoolSchema = z.object({
  id: Id,
  name: z.string(),
  strategy: AssignmentStrategy,
  members: z.array(
    z.object({
      member: MemberRefSchema,
      weight: z.number().int(),
      active: z.boolean(),
      assigned: z.number().int(),
    }),
  ),
  /** Reglas activas que la usan. */
  usedBy: z.array(z.object({ id: Id, name: z.string() })),
  version: Version,
  updatedAt: z.string(),
});
export type PoolDto = z.infer<typeof PoolSchema>;

// ── Plantillas de reglas ──────────────────────────────────────
/**
 * Puntos de partida del editor (F11). Los textos los pone la interfaz en el idioma de quien edita;
 * las referencias a grupos o plantillas se completan al usarlas.
 */
export const RULE_TEMPLATES = [
  {
    key: 'follow_up_after_proposal',
    entityType: 'opportunity',
    trigger: { type: 'proposal_event', event: 'sent' },
    actions: [
      {
        type: 'create_task',
        subject: '',
        dueInDays: 3,
        assignee: 'owner',
        priority: 'normal',
        delayMinutes: 0,
      },
    ],
  },
  {
    key: 'assign_new_leads',
    entityType: 'lead',
    trigger: { type: 'created' },
    actions: [{ type: 'assign_owner', mode: 'pool', delayMinutes: 0 }],
  },
  {
    key: 'overdue_activity_alert',
    entityType: 'opportunity',
    trigger: { type: 'activity_overdue' },
    actions: [{ type: 'notify', to: 'owner', message: '', delayMinutes: 0 }],
  },
  {
    key: 'close_date_reminder',
    entityType: 'opportunity',
    trigger: { type: 'date_relative', field: 'expectedCloseDate', offsetDays: -7 },
    actions: [
      {
        type: 'create_task',
        subject: '',
        dueInDays: 0,
        assignee: 'owner',
        priority: 'high',
        delayMinutes: 0,
      },
    ],
  },
  {
    key: 'renewal_start',
    entityType: 'service',
    trigger: { type: 'date_relative', field: 'endDate', offsetDays: -45 },
    actions: [{ type: 'start_renewal', delayMinutes: 0 }],
  },
] as const;
export type RuleTemplateKey = (typeof RULE_TEMPLATES)[number]['key'];
