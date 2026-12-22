import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Direcciones y enlaces que salen en los correos (D30, D15). Las de respuesta y BCC llevan un token
 * aleatorio guardado en `inbound_address`; la de rebote y los enlaces de seguimiento llevan el id
 * del mensaje firmado, para que nadie pueda marcar como rebotado o abierto un mensaje ajeno.
 */

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';

/** 24 caracteres en base 32 (120 bits): sirven en la parte local de una dirección. */
export function newInboundToken(): string {
  return [...randomBytes(24)].map((b) => ALPHABET[b % 32]).join('');
}

const hex = (uuid: string) => uuid.replaceAll('-', '');
const uuidOf = (h: string) =>
  `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;

function sign(secret: string, value: string, length = 16): string {
  return createHmac('sha256', secret).update(value).digest('base64url').slice(0, length);
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export type InboundTarget =
  | { kind: 'reply' | 'bcc'; token: string }
  | { kind: 'bounce'; messageId: string };

export class MailTokens {
  constructor(
    private readonly domain: string,
    private readonly secret: string,
  ) {}

  replyAddress(token: string): string {
    return `r-${token}@${this.domain}`;
  }

  bccAddress(token: string): string {
    return `b-${token}@${this.domain}`;
  }

  bounceAddress(messageId: string): string {
    const h = hex(messageId);
    return `bounce-${h}-${sign(this.secret, `bounce:${h}`, 10).toLowerCase()}@${this.domain}`;
  }

  /** A qué corresponde una dirección de destino; null si no es del CRM o la firma no coincide. */
  parse(address: string): InboundTarget | null {
    const [local, domain] = address.trim().toLowerCase().split('@');
    if (!local || domain !== this.domain.toLowerCase()) return null;
    const plain = /^([rb])-([a-z2-7]{24})$/.exec(local);
    if (plain) return { kind: plain[1] === 'r' ? 'reply' : 'bcc', token: plain[2] as string };
    const bounce = /^bounce-([0-9a-f]{32})-([a-z0-9_-]{10})$/.exec(local);
    if (bounce) {
      const h = bounce[1] as string;
      const expected = sign(this.secret, `bounce:${h}`, 10).toLowerCase();
      return same(expected, bounce[2] as string) ? { kind: 'bounce', messageId: uuidOf(h) } : null;
    }
    return null;
  }

  /** Token de seguimiento de un mensaje: `id.firma`. */
  trackingToken(messageId: string): string {
    return `${hex(messageId)}.${sign(this.secret, `track:${messageId}`)}`;
  }

  /** Firma del destino de un clic: evita usar el enlace como redirección abierta. */
  clickSignature(messageId: string, url: string): string {
    return sign(this.secret, `click:${messageId}:${url}`);
  }

  readTrackingToken(token: string): string | null {
    const m = /^([0-9a-f]{32})\.([A-Za-z0-9_-]{16})$/.exec(token);
    if (!m) return null;
    const id = uuidOf(m[1] as string);
    return same(sign(this.secret, `track:${id}`), m[2] as string) ? id : null;
  }

  checkClick(messageId: string, url: string, signature: string): boolean {
    return same(this.clickSignature(messageId, url), signature);
  }
}
