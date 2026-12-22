import { z } from 'zod';
import { ActivitySchema } from './activities';
import { MemberRefSchema } from './customization';
import { ActorType } from './domain-events';
import { pageSchema } from './pagination';
import { RichTextSchema, richTextToPlain, type RichTextNode } from './rich-text';

const Id = z.string().uuid();
const Version = z.number().int().positive();

const filled = (doc: RichTextNode) => richTextToPlain(doc).trim().length > 0;
const NoteBody = RichTextSchema.refine(filled, { message: 'Empty' });

// ── Notas ──────────────────────────────────────────────────────
export const NoteVisibility = z.enum(['private', 'shared']);

export const NoteSchema = z.object({
  id: Id,
  body: z.custom<RichTextNode>(),
  visibility: NoteVisibility,
  isPinned: z.boolean(),
  author: MemberRefSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  version: Version,
  can: z.object({ edit: z.boolean(), pin: z.boolean(), delete: z.boolean() }),
});
export const CreateNoteSchema = z
  .object({
    body: NoteBody,
    visibility: NoteVisibility.default('shared'),
    isPinned: z.boolean().default(false),
  })
  .strict();
export const UpdateNoteSchema = z
  .object({
    body: NoteBody.optional(),
    visibility: NoteVisibility.optional(),
    isPinned: z.boolean().optional(),
    version: Version,
  })
  .strict();

// ── Archivos ───────────────────────────────────────────────────
export const MAX_FILE_BYTES = 25 * 1024 * 1024;

/** Tipos admitidos por extensión (docs/arquitectura.md §15). Sin ejecutables, HTML ni SVG. */
export const FILE_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  txt: 'text/plain',
  csv: 'text/csv',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  zip: 'application/zip',
};
export const fileType = (filename: string): string | undefined =>
  FILE_TYPES[/\.([a-z0-9]+)$/i.exec(filename)?.[1]?.toLowerCase() ?? ''];

export const FileVisibility = z.enum(['normal', 'restricted']);

export const FileSchema = z.object({
  id: Id,
  filename: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int(),
  /** Sólo `clean` puede descargarse (D23). */
  scanStatus: z.enum(['uploading', 'pending', 'clean', 'infected', 'failed']),
  /** `restricted`: exige permiso de edición sobre el registro. */
  visibility: FileVisibility,
  uploadedBy: MemberRefSchema,
  createdAt: z.string(),
  canDelete: z.boolean(),
});
export const CreateFileSchema = z
  .object({
    filename: z
      .string()
      .trim()
      .min(1)
      .max(255)
      // eslint-disable-next-line no-control-regex -- rechaza caracteres de control y separadores
      .regex(/^[^\u0000-\u001f/\\]+$/)
      .refine((f) => fileType(f) !== undefined, { message: 'Type not allowed' }),
    sizeBytes: z.number().int().min(1).max(MAX_FILE_BYTES),
    visibility: FileVisibility.default('normal'),
  })
  .strict();
/** Subida directa al almacenamiento: PUT del contenido a `url` con esos encabezados. */
export const FileUploadSchema = z.object({
  file: FileSchema,
  upload: z.object({ url: z.string(), headers: z.record(z.string()) }),
});
export const FileDownloadSchema = z.object({ url: z.string() });

// ── Línea de tiempo ────────────────────────────────────────────
export const TIMELINE_GROUPS = {
  activities: ['activity_logged', 'activity_completed'],
  notes: ['note_added'],
  files: ['file_added'],
  changes: [
    'created',
    'updated_key_fields',
    'status_changed',
    'owner_changed',
    'relationship_added',
    'relationship_ended',
    'merged',
    'merge_reverted',
    'disqualified',
    'reopened',
    'converted',
    'created_from_lead',
    'stage_changed',
    'pipeline_changed',
    'won',
    'lost',
    'opportunity_added',
    'proposal_created',
    'proposal_sent',
    'proposal_accepted',
    'proposal_declined',
    'proposal_withdrawn',
    'proposal_expired',
    'service_added',
    'service_renewed',
    'service_not_renewed',
    'service_cancelled',
    'deleted',
    'restored',
  ],
} as const;
export type TimelineType = (typeof TIMELINE_GROUPS)[keyof typeof TIMELINE_GROUPS][number];

export const TimelineQuerySchema = z.object({
  cursor: z.string().max(2000).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  group: z.enum(['activities', 'notes', 'files', 'changes']).optional(),
  /** Incluye contactos, empresas vinculadas y sucursales que quien consulta puede ver. */
  related: z.enum(['true', 'false']).optional(),
});

export const TimelineEntrySchema = z.object({
  id: Id,
  occurredAt: z.string(),
  type: z.string(),
  actorType: ActorType,
  actor: MemberRefSchema.nullable(),
  payload: z.record(z.unknown()),
  /** Registro de origen cuando la entrada viene de uno relacionado. */
  customer: z.object({ id: Id, name: z.string() }).nullable(),
  note: NoteSchema.nullable(),
  file: FileSchema.nullable(),
  activity: ActivitySchema.nullable(),
});
export const TimelinePageSchema = pageSchema(TimelineEntrySchema);

/** Auditoría de un registro (pestaña Historial). */
export const HistoryEntrySchema = z.object({
  id: Id,
  occurredAt: z.string(),
  action: z.string(),
  actorType: ActorType,
  actor: MemberRefSchema.nullable(),
  changes: z.record(z.unknown()),
});

export type NoteDto = z.infer<typeof NoteSchema>;
export type CreateNote = z.infer<typeof CreateNoteSchema>;
export type UpdateNote = z.infer<typeof UpdateNoteSchema>;
export type FileDto = z.infer<typeof FileSchema>;
export type CreateFile = z.infer<typeof CreateFileSchema>;
export type FileUpload = z.infer<typeof FileUploadSchema>;
export type TimelineQuery = z.infer<typeof TimelineQuerySchema>;
export type TimelineEntryDto = z.infer<typeof TimelineEntrySchema>;
export type TimelinePage = z.infer<typeof TimelinePageSchema>;
export type HistoryEntry = z.infer<typeof HistoryEntrySchema>;
