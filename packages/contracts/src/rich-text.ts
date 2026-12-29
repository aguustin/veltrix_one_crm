import { z } from 'zod';

/**
 * Subconjunto del documento de Tiptap que se admite: párrafos, listas, negrita, cursiva, enlaces y
 * menciones (E13).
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
    /** E13: mención de un miembro. `label` es el nombre al escribirla; se muestra el vigente. */
    z.object({
      type: z.literal('mention'),
      attrs: z.object({ id: z.string().uuid(), label: z.string().max(200).nullish() }),
    }),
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

/** Hasta cuántas personas se pueden mencionar en un texto. */
export const MAX_MENTIONS = 20;

/** Miembros mencionados en el documento, sin repetir y en orden de aparición. */
export function mentionsOf(node: RichTextNode): string[] {
  const out: string[] = [];
  const walk = (n: RichTextNode) => {
    const id = n.type === 'mention' ? n.attrs?.id : undefined;
    if (typeof id === 'string' && !out.includes(id)) out.push(id);
    n.content?.forEach(walk);
  };
  walk(node);
  return out;
}

/** Texto plano del documento, con un salto por bloque. */
export function richTextToPlain(node: RichTextNode): string {
  if (node.type === 'mention') return `@${String(node.attrs?.label ?? '')}`;
  const inner = (node.content ?? []).map(richTextToPlain).join('');
  return `${node.text ?? ''}${inner}${BLOCKS.has(node.type) && !inner.endsWith('\n') ? '\n' : ''}`;
}
