import { z } from 'zod';
import { MemberRefSchema } from './customization';
import { pageSchema } from './pagination';

const Id = z.string().uuid();

/** Filas de datos por archivo (criterio de E7). */
export const IMPORT_MAX_ROWS = 50_000;
export const IMPORT_MAX_BYTES = 25 * 1024 * 1024;
export const IMPORT_MAX_COLUMNS = 200;
/** D21: plazo para deshacer. */
export const IMPORT_UNDO_DAYS = 7;
/** Las filas del archivo se borran pasado este plazo; el registro de la importación se conserva. */
export const IMPORT_ROWS_DAYS = 30;

export const ImportEntity = z.enum(['companies', 'people', 'leads', 'opportunities', 'activities']);
export const ImportStatus = z.enum([
  'uploading',
  'analyzing',
  'mapping',
  'validating',
  'ready',
  'running',
  'completed',
  'failed',
  'cancelled',
  'reverting',
  'reverted',
]);
export const ImportRowStatus = z.enum([
  'pending',
  'create',
  'update',
  'invalid',
  'skipped',
  'created',
  'updated',
  'failed',
  /** Eliminado al deshacer. */
  'reverted',
]);
/** Dato que identifica un registro ya cargado. */
export const ImportMatchKey = z.enum(['email', 'domain', 'taxId', 'externalId', 'id']);
export const ImportStrategy = z.enum(['create', 'update', 'both']);

export const IMPORT_MATCH_KEYS: Record<
  z.infer<typeof ImportEntity>,
  readonly z.infer<typeof ImportMatchKey>[]
> = {
  companies: ['taxId', 'domain', 'email', 'externalId', 'id'],
  people: ['email', 'externalId', 'id'],
  leads: ['email', 'externalId', 'id'],
  opportunities: ['externalId', 'id'],
  activities: ['externalId', 'id'],
};

export const CreateImportSchema = z
  .object({
    entity: ImportEntity,
    filename: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/\.(csv|xlsx)$/i),
    sizeBytes: z.number().int().positive().max(IMPORT_MAX_BYTES),
  })
  .strict();

const Header = z.string().min(1).max(200);
export const ImportMappingSchema = z
  .object({
    /** Campo del CRM → columna del archivo y, en listas, equivalencias de valores. */
    fields: z.record(
      z.string().max(100),
      z
        .object({
          header: Header,
          values: z.record(z.string().max(500), z.string().max(100)).optional(),
        })
        .strict(),
    ),
    dateFormat: z.enum(['dmy', 'mdy', 'ymd']).default('dmy'),
    decimal: z.enum([',', '.']).default(','),
  })
  .strict();

export const ConfigureImportSchema = z
  .object({
    mapping: ImportMappingSchema,
    /** null: no se buscan coincidencias. */
    matchBy: ImportMatchKey.nullable(),
    strategy: ImportStrategy,
    /** Al actualizar, una celda vacía no borra el dato. */
    skipEmpty: z.boolean().default(true),
  })
  .strict()
  .refine((c) => c.strategy === 'create' || c.matchBy !== null, {
    path: ['matchBy'],
    message: 'Required',
  });

export const RunImportSchema = z
  .object({
    /** Para las filas que se crean sin responsable propio. */
    ownerId: Id.optional(),
    teamId: Id.nullish(),
    /** Se asigna a todos los registros de la importación; se crea si no existe. */
    tag: z.string().trim().min(1).max(60).nullish(),
  })
  .strict();

export const FixImportRowSchema = z
  .object({ values: z.record(Header, z.string().max(5000)) })
  .strict();
export const SelectSheetSchema = z.object({ sheet: z.number().int().min(0).max(200) }).strict();

export const ImportRowQuerySchema = z
  .object({
    status: ImportRowStatus.optional(),
    /** Última fila recibida. */
    after: z.coerce.number().int().min(0).default(0),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();

const FieldKind = z.enum([
  'text',
  'email',
  'phone',
  'number',
  'date',
  'datetime',
  'boolean',
  'option',
  'options',
  'member',
  'country',
  'reference',
]);
export const ImportFieldSchema = z.object({
  key: z.string(),
  label: z.string(),
  kind: FieldKind,
  required: z.boolean(),
  /** Nombres de columna que lo sugieren, normalizados. */
  aliases: z.array(z.string()),
  example: z.string(),
  options: z.array(z.object({ value: z.string(), label: z.string() })),
});

export const ImportErrorSchema = z.object({
  /** Columna del archivo; null si afecta a toda la fila. */
  header: z.string().nullable(),
  code: z.string(),
});
const Cell = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export const ImportRowSchema = z.object({
  id: Id,
  rowNumber: z.number().int(),
  status: ImportRowStatus,
  values: z.array(Cell),
  errors: z.array(ImportErrorSchema),
  targetId: Id.nullable(),
});
export const ImportRowPageSchema = z.object({
  items: z.array(ImportRowSchema),
  /** `after` de la página siguiente. */
  next: z.number().int().nullable(),
});

export const ImportSchema = z.object({
  id: Id,
  entity: ImportEntity,
  filename: z.string(),
  status: ImportStatus,
  createdBy: MemberRefSchema,
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  revertedAt: z.string().nullable(),
  sheets: z.array(z.object({ name: z.string(), rows: z.number().int() })),
  sheet: z.number().int(),
  headers: z.array(z.string()),
  sample: z.array(z.array(Cell)),
  mapping: ImportMappingSchema.nullable(),
  matchBy: ImportMatchKey.nullable(),
  strategy: ImportStrategy,
  skipEmpty: z.boolean(),
  tag: z.string().nullable(),
  tagId: Id.nullable(),
  /** Filas por resultado; las pendientes miden el avance. */
  counts: z.object({
    total: z.number().int(),
    pending: z.number().int(),
    create: z.number().int(),
    update: z.number().int(),
    invalid: z.number().int(),
    skipped: z.number().int(),
    created: z.number().int(),
    updated: z.number().int(),
    failed: z.number().int(),
    reverted: z.number().int(),
  }),
  error: z.string().nullable(),
  canUndo: z.boolean(),
  undoUntil: z.string().nullable(),
  /** Las filas siguen disponibles (30 días). */
  hasRows: z.boolean(),
});
export const ImportPageSchema = pageSchema(ImportSchema);

export const SaveImportTemplateSchema = z
  .object({
    entity: ImportEntity,
    name: z.string().trim().min(1).max(80),
    mapping: ImportMappingSchema,
  })
  .strict();
export const ImportTemplateSchema = z.object({
  id: Id,
  entity: ImportEntity,
  name: z.string(),
  mapping: ImportMappingSchema,
});

export type ImportEntity = z.infer<typeof ImportEntity>;
export type ImportStatus = z.infer<typeof ImportStatus>;
export type ImportRowStatus = z.infer<typeof ImportRowStatus>;
export type ImportMatchKey = z.infer<typeof ImportMatchKey>;
export type ImportStrategy = z.infer<typeof ImportStrategy>;
export type CreateImport = z.infer<typeof CreateImportSchema>;
export type ImportMapping = z.infer<typeof ImportMappingSchema>;
export type ConfigureImport = z.infer<typeof ConfigureImportSchema>;
export type RunImport = z.infer<typeof RunImportSchema>;
export type ImportRowQuery = z.infer<typeof ImportRowQuerySchema>;
export type ImportFieldKind = z.infer<typeof FieldKind>;
export type ImportField = z.infer<typeof ImportFieldSchema>;
export type ImportError = z.infer<typeof ImportErrorSchema>;
export type ImportCell = z.infer<typeof Cell>;
export type ImportRowDto = z.infer<typeof ImportRowSchema>;
export type ImportRowPage = z.infer<typeof ImportRowPageSchema>;
export type ImportDto = z.infer<typeof ImportSchema>;
export type ImportPage = z.infer<typeof ImportPageSchema>;
export type SaveImportTemplate = z.infer<typeof SaveImportTemplateSchema>;
export type ImportTemplateDto = z.infer<typeof ImportTemplateSchema>;
