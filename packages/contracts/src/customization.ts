import { z } from 'zod';
import { FiltersSchema, SortSchema } from './filters';
import {
  CategoryColor,
  LeadStatusSchema,
  ListKeySchema,
  ListValueSchema,
  PipelineSchema,
} from './settings';

const Id = z.string().uuid();
const Version = z.number().int().positive();
const Label = z.object({
  es: z.string().trim().min(1).max(120),
  en: z.string().trim().min(1).max(120).optional(),
});

// ── Campos personalizados ──────────────────────────────────────
/** Entidades con campos personalizados. Cada etapa agrega las suyas. */
export const FieldEntity = z.enum(['company', 'person', 'lead', 'opportunity']);
/** Las que viven en `party`. */
export const PARTY_FIELD_ENTITIES = ['company', 'person'] as const;

export const FieldType = z.enum([
  'text',
  'long_text',
  'number',
  'currency',
  'percent',
  'date',
  'datetime',
  'boolean',
  'select',
  'multiselect',
  'member',
  'url',
  'email',
  'phone',
  'record_ref',
]);

const FieldOption = z
  .object({ id: z.string().min(1).max(40), label: Label, isActive: z.boolean().default(true) })
  .strict();

export const CustomFieldSchema = z.object({
  id: Id,
  entityType: FieldEntity,
  key: z.string(),
  label: Label,
  help: Label.nullable(),
  fieldType: FieldType,
  options: z.array(FieldOption),
  defaultValue: z.unknown(),
  isRequired: z.boolean(),
  isSensitive: z.boolean(),
  isSearchable: z.boolean(),
  isFilterable: z.boolean(),
  showInQuickCreate: z.boolean(),
  sort: z.number().int(),
  archived: z.boolean(),
  version: Version,
});

const fieldShape = {
  label: Label,
  help: Label.nullable(),
  options: z
    .array(FieldOption)
    .max(200)
    .refine((o) => new Set(o.map((x) => x.id)).size === o.length, { message: 'Duplicated option' }),
  defaultValue: z.unknown(),
  isRequired: z.boolean(),
  isSensitive: z.boolean(),
  isSearchable: z.boolean(),
  isFilterable: z.boolean(),
  showInQuickCreate: z.boolean(),
};

export const CreateCustomFieldSchema = z
  .object(fieldShape)
  .partial()
  .extend({
    label: Label,
    /** Inmutable. Si se omite, se deriva del nombre. */
    key: z
      .string()
      .regex(/^[a-z][a-z0-9_]{0,58}$/)
      .optional(),
    fieldType: FieldType,
  })
  .strict();

export const UpdateCustomFieldSchema = z
  .object(fieldShape)
  .partial()
  .extend({
    /** Sólo entre tipos compatibles (COMPATIBLE_FIELD_TYPES). */
    fieldType: FieldType.optional(),
    archived: z.boolean().optional(),
    version: Version,
  })
  .strict();

/** Cambios de tipo que conservan los valores ya cargados. */
export const COMPATIBLE_FIELD_TYPES: Partial<Record<FieldType, readonly FieldType[]>> = {
  text: ['long_text'],
  long_text: ['text'],
  url: ['text', 'long_text'],
  email: ['text', 'long_text'],
  phone: ['text', 'long_text'],
  number: ['currency', 'percent'],
  currency: ['number', 'percent'],
  percent: ['number', 'currency'],
  select: [],
};

// ── Etiquetas ──────────────────────────────────────────────────
export const TagSchema = z.object({
  id: Id,
  name: z.string(),
  color: CategoryColor,
  version: Version,
});
/** Con la cantidad de registros que la usan (Configuración). */
export const TagUsageSchema = TagSchema.extend({ usage: z.number().int() });
export const CreateTagSchema = z
  .object({ name: z.string().trim().min(1).max(60), color: CategoryColor.default('gray') })
  .strict();
export const UpdateTagSchema = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    color: CategoryColor.optional(),
    version: Version,
  })
  .strict();

// ── Vistas guardadas ───────────────────────────────────────────
export const ViewEntity = z.enum(['customers', 'leads', 'activities', 'opportunities']);
export const ViewVisibility = z.enum(['private', 'team', 'org']);

export const SavedViewConfigSchema = z
  .object({
    tab: z.string().max(40).optional(),
    q: z.string().max(200).optional(),
    filters: FiltersSchema,
    sort: z.array(SortSchema).max(3).default([]),
    /** Columnas visibles, en orden. */
    columns: z
      .array(
        z.object({ id: z.string().max(80), width: z.number().int().min(60).max(900).optional() }),
      )
      .max(60)
      .optional(),
    /** Agrupación de la tabla (GROUP_FIELDS). */
    groupBy: z.string().max(40).optional(),
    /** Tablero, tabla o pipeline, en los listados que tienen más de una forma de verse. */
    layout: z.enum(['table', 'board', 'pipeline', 'calendar']).optional(),
  })
  .strict();

export const SavedViewSchema = z.object({
  id: Id,
  entityType: ViewEntity,
  name: z.string(),
  visibility: ViewVisibility,
  team: z.object({ id: Id, name: z.string() }).nullable(),
  owner: z.object({ id: Id, name: z.string() }),
  config: SavedViewConfigSchema,
  pinned: z.boolean(),
  /** Puede cambiarla o eliminarla. */
  canEdit: z.boolean(),
  version: Version,
});

export const SavedViewListSchema = z.object({
  items: z.array(SavedViewSchema),
  /** La vista con la que abre el listado para el rol de quien consulta. */
  defaultViewId: Id.nullable(),
  /** Equipos para los que puede publicar vistas (los que supervisa, o todos con el permiso). */
  publishTeams: z.array(z.object({ id: Id, name: z.string() })),
  canPublishOrg: z.boolean(),
});

const shared = {
  visibility: ViewVisibility.default('private'),
  /** Obligatorio con visibilidad `team`. */
  teamId: Id.nullish(),
};

export const CreateSavedViewSchema = z
  .object({
    entityType: ViewEntity,
    name: z.string().trim().min(1).max(80),
    config: SavedViewConfigSchema,
    ...shared,
  })
  .strict();
export const UpdateSavedViewSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    config: SavedViewConfigSchema.optional(),
    visibility: ViewVisibility.optional(),
    teamId: Id.nullish(),
    version: Version,
  })
  .strict();

/** Vistas fijadas de quien consulta, para la navegación lateral. */
export const PinnedViewSchema = z.object({
  id: Id,
  entityType: ViewEntity,
  name: z.string(),
});

export const ViewRoleDefaultSchema = z.object({
  roleId: Id,
  entityType: ViewEntity,
  viewId: Id,
});
export const SetViewRoleDefaultSchema = z
  .object({ roleId: Id, entityType: ViewEntity, viewId: Id.nullable() })
  .strict();

// ── Datos de referencia para formularios y listados ────────────
export const MemberRefSchema = z.object({
  id: Id,
  name: z.string(),
  avatarUrl: z.string().nullable(),
  isActive: z.boolean(),
});

export const LookupsSchema = z.object({
  lists: z.record(ListKeySchema, z.array(ListValueSchema)),
  teams: z.array(z.object({ id: Id, name: z.string(), isActive: z.boolean() })),
  tags: z.array(TagSchema),
  /** Sin los archivados ni, para quien no puede verlos, los sensibles. */
  customFields: z.array(CustomFieldSchema),
  /** Moneda base y habilitadas. */
  currencies: z.array(z.string()),
  /** Para el formulario de actividades. */
  defaultReminderMinutes: z.number().int().nullable(),
  /** Ciclo de vida de los leads, en orden; incluye los archivados. */
  leadStatuses: z.array(LeadStatusSchema),
  /** Pipelines en orden, con sus etapas; incluye los archivados. */
  pipelines: z.array(PipelineSchema),
});

export type FieldEntity = z.infer<typeof FieldEntity>;
export type FieldType = z.infer<typeof FieldType>;
export type CustomFieldDto = z.infer<typeof CustomFieldSchema>;
export type CreateCustomField = z.infer<typeof CreateCustomFieldSchema>;
export type UpdateCustomField = z.infer<typeof UpdateCustomFieldSchema>;
export type TagDto = z.infer<typeof TagSchema>;
export type TagUsageDto = z.infer<typeof TagUsageSchema>;
export type CreateTag = z.infer<typeof CreateTagSchema>;
export type UpdateTag = z.infer<typeof UpdateTagSchema>;
export type ViewEntity = z.infer<typeof ViewEntity>;
export type SavedViewConfig = z.infer<typeof SavedViewConfigSchema>;
export type SavedViewDto = z.infer<typeof SavedViewSchema>;
export type CreateSavedView = z.infer<typeof CreateSavedViewSchema>;
export type UpdateSavedView = z.infer<typeof UpdateSavedViewSchema>;
export type ViewVisibility = z.infer<typeof ViewVisibility>;
export type SavedViewList = z.infer<typeof SavedViewListSchema>;
export type PinnedView = z.infer<typeof PinnedViewSchema>;
export type ViewRoleDefault = z.infer<typeof ViewRoleDefaultSchema>;
export type SetViewRoleDefault = z.infer<typeof SetViewRoleDefaultSchema>;
export type MemberRef = z.infer<typeof MemberRefSchema>;
export type Lookups = z.infer<typeof LookupsSchema>;
