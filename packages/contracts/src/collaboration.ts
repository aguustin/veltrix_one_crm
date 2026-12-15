import { z } from 'zod';
import { MemberRefSchema } from './customization';
import { ActorType } from './domain-events';
import { pageSchema } from './pagination';

const Id = z.string().uuid();
const Version = z.number().int().positive();

// ── Texto enriquecido ──────────────────────────────────────────
/**
 * Subconjunto del documento de Tiptap que se admite: párrafos, listas, negrita, cursiva y enlaces.
 * Se guarda como JSON y se muestra sin HTML, así que no hay contenido ejecutable que sanear.
 */
export interface RichTextNode {
  type: string;
  attrs?: Record<string, unknown>;
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  content?: RichTextNode[];
}

const Mark = z.union([
  z.object({ type: z.enum(['bold', 'italic']) }),
  z.object({
    type: z.literal('link'),
    attrs: z.object({
      href: z
        .string()
        .max(2000)
        .regex(/^(https?:\/\/|mailto:|tel:)/i),
    }),
  }),
]);
const Node: z.ZodType<RichTextNode> = z.lazy(() =>
  z.union([
    z.object({
      type: z.literal('text'),
      text: z.string().min(1),
      marks: z.array(Mark).max(4).optional(),
    }),
    z.object({ type: z.literal('hardBreak') }),
    z.object({
      type: z.enum(['paragraph', 'bulletList', 'orderedList', 'listItem']),
      content: z.array(Node).max(2000).optional(),
    }),
  ]),
);

const MAX_NOTE_BYTES = 100_000;
const MAX_DEPTH = 24;

const depth = (value: unknown, level = 0): number =>
  level > MAX_DEPTH || typeof value !== 'object' || value === null
    ? level
    : Math.max(level, ...Object.values(value).map((v) => depth(v, level + 1)));

/** Antes del esquema recursivo se limita el tamaño y la profundidad. */
export const RichTextSchema = z
  .unknown()
  .refine((v) => JSON.stringify(v ?? null).length <= MAX_NOTE_BYTES && depth(v) <= MAX_DEPTH, {
    message: 'Too large',
  })
  .pipe(z.object({ type: z.literal('doc'), content: z.array(Node).max(2000).optional() }));

const BLOCKS = new Set(['paragraph', 'listItem', 'hardBreak']);

/** Texto plano del documento, con un salto por bloque. */
export function richTextToPlain(node: RichTextNode): string {
  const inner = (node.content ?? []).map(richTextToPlain).join('');
  return `${node.text ?? ''}${inner}${BLOCKS.has(node.type) && !inner.endsWith('\n') ? '\n' : ''}`;
}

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
    'deleted',
    'restored',
  ],
} as const;
export type TimelineType = (typeof TIMELINE_GROUPS)[keyof typeof TIMELINE_GROUPS][number];

export const TimelineQuerySchema = z.object({
  cursor: z.string().max(2000).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  group: z.enum(['notes', 'files', 'changes']).optional(),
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
