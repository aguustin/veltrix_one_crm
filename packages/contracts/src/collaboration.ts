import { z } from 'zod';
import { ActivitySchema } from './activities';
import { MemberRefSchema } from './customization';
import { ActorType } from './domain-events';
import { pageSchema } from './pagination';
import {
  MAX_MENTIONS,
  mentionsOf,
  RichTextSchema,
  richTextToPlain,
  type RichTextNode,
} from './rich-text';

const Id = z.string().uuid();
const Version = z.number().int().positive();

const filled = (doc: RichTextNode) => richTextToPlain(doc).trim().length > 0;
const NoteBody = RichTextSchema.refine(filled, { message: 'Empty' }).refine(
  (doc) => mentionsOf(doc).length <= MAX_MENTIONS,
  { message: 'too_many' },
);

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
  /** `restricted`: lo ven quien lo subió y quien tiene `files.restricted` (E13). */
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
  /** E11: la regla o secuencia que lo hizo (actorType = automation). */
  automation: z.object({ id: Id, name: z.string() }).nullable(),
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

// ── Comentarios y menciones (E13) ──────────────────────────────
/** Registros que admiten comentarios (docs/modelo-datos.md §3.10). */
export const CommentTarget = z.enum([
  'customer',
  'lead',
  'opportunity',
  'proposal',
  'activity',
  'service',
]);
export type CommentTarget = z.infer<typeof CommentTarget>;
/** Respuestas por hilo: el hilo tiene un solo nivel. */
export const MAX_COMMENT_REPLIES = 200;

export const CommentSchema = z.object({
  id: Id,
  parentId: Id.nullable(),
  /** null: eliminado; el hilo se conserva. */
  body: z.custom<RichTextNode>().nullable(),
  author: MemberRefSchema,
  createdAt: z.string(),
  editedAt: z.string().nullable(),
  /** Sólo para el autor: mencionados que no ven el registro y por eso no recibieron aviso. */
  unnotified: z.array(MemberRefSchema),
  can: z.object({ edit: z.boolean(), delete: z.boolean() }),
});
export const CommentThreadSchema = CommentSchema.extend({ replies: z.array(CommentSchema) });
export const CommentPageSchema = pageSchema(CommentThreadSchema).extend({
  /** Puede comentar: edita el registro o lo ve con permiso de comentar (ver el registro alcanza). */
  canComment: z.boolean(),
});
export const CommentQuerySchema = z.object({
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export const CreateCommentSchema = z.object({ body: NoteBody, parentId: Id.optional() }).strict();
export const UpdateCommentSchema = z.object({ body: NoteBody }).strict();

/** Personas que se pueden mencionar en un registro, y si lo ven (si no, no reciben aviso). */
export const MentionCandidatesQuerySchema = z.object({
  target: CommentTarget,
  id: Id,
  q: z.string().trim().max(100).default(''),
});
export const MentionCandidatesSchema = z.object({
  items: z.array(MemberRefSchema.extend({ canSee: z.boolean() })),
});

// ── Documentos consolidados (E13) ──────────────────────────────
export const DocumentKind = z.enum(['file', 'proposal_pdf', 'email_attachment']);
export const DocumentSchema = z.object({
  id: Id,
  kind: DocumentKind,
  filename: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int(),
  scanStatus: FileSchema.shape.scanStatus,
  visibility: FileVisibility,
  uploadedBy: MemberRefSchema.nullable(),
  createdAt: z.string(),
  /** Registro del que viene: el propio o uno relacionado que quien mira también ve. */
  source: z.object({
    type: z.enum(['customer', 'lead', 'opportunity', 'proposal', 'email']),
    id: Id,
    name: z.string(),
  }),
  /** Cómo se descarga: cada documento conserva el acceso de su origen. */
  download: z.discriminatedUnion('via', [
    z.object({ via: z.literal('file') }),
    z.object({ via: z.literal('proposal'), proposalId: Id, versionId: Id }),
    z.object({ via: z.literal('email'), threadId: Id }),
  ]),
});
export const DocumentListSchema = z.object({
  items: z.array(DocumentSchema),
  /** Hay más de los que se muestran (500). */
  truncated: z.boolean(),
});

export type CommentDto = z.infer<typeof CommentSchema>;
export type CommentThread = z.infer<typeof CommentThreadSchema>;
export type CommentPage = z.infer<typeof CommentPageSchema>;
export type CommentQuery = z.infer<typeof CommentQuerySchema>;
export type CreateComment = z.infer<typeof CreateCommentSchema>;
export type UpdateComment = z.infer<typeof UpdateCommentSchema>;
export type MentionCandidatesQuery = z.infer<typeof MentionCandidatesQuerySchema>;
export type MentionCandidates = z.infer<typeof MentionCandidatesSchema>;
export type DocumentDto = z.infer<typeof DocumentSchema>;
export type DocumentList = z.infer<typeof DocumentListSchema>;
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
