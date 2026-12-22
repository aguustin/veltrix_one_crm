import { TEMPLATE_VARIABLES, type RichTextNode } from '@crm/contracts';
import sanitizeHtml from 'sanitize-html';

/**
 * HTML de los correos. Lo enviado sale del documento del redactor (sin HTML del usuario: se escapa
 * todo). Lo recibido es HTML ajeno: se sanea al guardarlo y además se muestra en un marco aislado.
 */

const escape = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

const TAGS: Record<string, string> = {
  paragraph: 'p',
  bulletList: 'ul',
  orderedList: 'ol',
  listItem: 'li',
};

export interface HtmlOptions {
  /** Reescribe cada enlace (seguimiento de clics). */
  link?: (href: string) => string;
}

function inline(node: RichTextNode, options: HtmlOptions): string {
  if (node.type === 'hardBreak') return '<br>';
  if (node.type === 'text') {
    let out = escape(node.text ?? '');
    for (const mark of node.marks ?? []) {
      if (mark.type === 'bold') out = `<strong>${out}</strong>`;
      else if (mark.type === 'italic') out = `<em>${out}</em>`;
      else if (mark.type === 'link') {
        const href = String(mark.attrs?.href ?? '');
        const target = options.link && /^https?:/i.test(href) ? options.link(href) : href;
        out = `<a href="${escape(target)}">${out}</a>`;
      }
    }
    return out;
  }
  const tag = TAGS[node.type];
  const inner = (node.content ?? []).map((c) => inline(c, options)).join('');
  if (!tag) return inner;
  const style = tag === 'p' ? ' style="margin:0 0 12px"' : '';
  return `<${tag}${style}>${inner}</${tag}>`;
}

/** Cuerpo HTML de un documento del redactor. */
export function richTextToHtml(doc: RichTextNode, options: HtmlOptions = {}): string {
  return (doc.content ?? []).map((n) => inline(n, options)).join('');
}

/** Documento completo para enviar. */
export function emailDocument(body: string, pixelUrl?: string | null): string {
  const pixel = pixelUrl
    ? `<img src="${escape(pixelUrl)}" width="1" height="1" alt="" style="display:block;border:0">`
    : '';
  return (
    '<!DOCTYPE html><html><head><meta charset="utf-8"></head>' +
    '<body style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1f2937">' +
    `${body}${pixel}</body></html>`
  );
}

/** Agrega la firma al final del documento, separada por una línea en blanco. */
export function withSignature(doc: RichTextNode, signature: RichTextNode | null): RichTextNode {
  if (!signature?.content?.length) return doc;
  return { ...doc, content: [...(doc.content ?? []), { type: 'paragraph' }, ...signature.content] };
}

// ── Variables ──────────────────────────────────────────────────
const VARIABLE = /\{\{\s*([a-z_]+\.[a-z_]+)\s*\}\}/g;
const KNOWN = new Set<string>(TEMPLATE_VARIABLES);

export interface Applied<T> {
  value: T;
  missing: Set<string>;
  unknown: Set<string>;
}

function replaceIn(
  text: string,
  values: Partial<Record<string, string | null>>,
  missing: Set<string>,
  unknown: Set<string>,
): string {
  return text.replace(VARIABLE, (whole, key: string) => {
    if (!KNOWN.has(key)) {
      unknown.add(key);
      return whole;
    }
    const v = values[key];
    if (v === undefined || v === null || v === '') {
      missing.add(key);
      return '';
    }
    return v;
  });
}

/** Reemplaza las variables en el asunto y en los textos del documento. */
export function applyVariables(
  subject: string,
  doc: RichTextNode,
  values: Partial<Record<string, string | null>>,
): Applied<{ subject: string; body: RichTextNode }> {
  const missing = new Set<string>();
  const unknown = new Set<string>();
  const walk = (node: RichTextNode): RichTextNode | null => {
    if (node.type === 'text') {
      const text = replaceIn(node.text ?? '', values, missing, unknown);
      // Un nodo de texto vacío no es válido en el documento.
      return text ? { ...node, text } : null;
    }
    if (!node.content) return node;
    return {
      ...node,
      content: node.content.map(walk).filter((n): n is RichTextNode => n !== null),
    };
  };
  return {
    value: {
      subject: replaceIn(subject, values, missing, unknown).trim().slice(0, 300),
      body: walk(doc) ?? { type: 'doc', content: [] },
    },
    missing,
    unknown,
  };
}

// ── Recibidos ─────────────────────────────────────────────────
const ALLOWED_TAGS = [
  ...sanitizeHtml.defaults.allowedTags.filter((t) => t !== 'iframe'),
  'img',
  'font',
  'center',
  'span',
];

/**
 * HTML recibido, sin scripts, formularios, marcos ni manejadores de eventos. Las imágenes quedan
 * pero el marco donde se muestra no carga recursos remotos (privacidad: evita píxeles ajenos).
 */
export function sanitizeInbound(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: {
      '*': ['style', 'align', 'valign', 'width', 'height', 'bgcolor', 'color', 'dir', 'lang'],
      a: ['href', 'name', 'title', 'target', 'rel'],
      img: ['src', 'alt', 'title', 'width', 'height'],
      td: ['colspan', 'rowspan'],
      th: ['colspan', 'rowspan'],
      font: ['face', 'size', 'color'],
    },
    allowedSchemes: ['http', 'https', 'mailto', 'tel', 'cid', 'data'],
    allowedSchemesByTag: { img: ['http', 'https', 'cid', 'data'] },
    allowedSchemesAppliedToAttributes: ['href', 'src'],
    allowProtocolRelative: false,
    parseStyleAttributes: false,
    transformTags: {
      a: (tagName, attribs) => ({
        tagName,
        attribs: { ...attribs, target: '_blank', rel: 'noopener noreferrer nofollow' },
      }),
    },
  });
}

/** Texto plano breve para listas y avisos. */
export function snippet(text: string, max = 160): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}
