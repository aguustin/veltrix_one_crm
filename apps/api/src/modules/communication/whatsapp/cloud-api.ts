import { createHmac, timingSafeEqual } from 'node:crypto';

/** Error de Meta (`{ error: { code, message } }`). */
export class WhatsAppApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: number | null,
    message: string,
  ) {
    super(message);
  }

  /** Token vencido o revocado (OAuthException 190) o sin permisos sobre el número. */
  get unauthorized(): boolean {
    return this.status === 401 || this.code === 190 || this.code === 200 || this.code === 10;
  }
}

export interface TemplateInfo {
  name: string;
  language: string;
  category: string;
  status: string;
  bodyText: string;
  paramCount: number;
}

/**
 * Cliente de la Cloud API de WhatsApp (D35). La misma forma sirve para Meta
 * (`https://graph.facebook.com/v21.0`) y para el simulador de dev-platform: sólo cambia la base.
 */
export class WhatsAppCloudApi {
  constructor(private readonly baseUrl: string) {}

  private async call<T>(
    token: string,
    path: string,
    init: { method?: string; body?: unknown; timeoutMs?: number } = {},
  ): Promise<T> {
    const res = await fetch(`${this.baseUrl.replace(/\/$/, '')}/${path}`, {
      method: init.method ?? 'GET',
      headers: {
        authorization: `Bearer ${token}`,
        ...(init.body ? { 'content-type': 'application/json' } : {}),
      },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
      signal: AbortSignal.timeout(init.timeoutMs ?? 20_000),
    });
    const body = (await res.json().catch(() => ({}))) as {
      error?: { code?: number; message?: string };
    };
    if (!res.ok || body.error) {
      throw new WhatsAppApiError(
        res.status,
        body.error?.code ?? null,
        (body.error?.message ?? `HTTP ${res.status}`).slice(0, 400),
      );
    }
    return body as T;
  }

  number(token: string, phoneNumberId: string) {
    return this.call<{ id: string; display_phone_number?: string; verified_name?: string }>(
      token,
      `${encodeURIComponent(phoneNumberId)}?fields=display_phone_number,verified_name`,
    );
  }

  async sendText(token: string, phoneNumberId: string, to: string, text: string) {
    return this.send(token, phoneNumberId, {
      to: to.replace(/^\+/, ''),
      type: 'text',
      text: { body: text, preview_url: false },
    });
  }

  async sendTemplate(
    token: string,
    phoneNumberId: string,
    to: string,
    template: { name: string; language: string; params: string[] },
  ) {
    return this.send(token, phoneNumberId, {
      to: to.replace(/^\+/, ''),
      type: 'template',
      template: {
        name: template.name,
        language: { code: template.language },
        ...(template.params.length
          ? {
              components: [
                {
                  type: 'body',
                  parameters: template.params.map((text) => ({ type: 'text', text })),
                },
              ],
            }
          : {}),
      },
    });
  }

  private async send(token: string, phoneNumberId: string, payload: Record<string, unknown>) {
    const res = await this.call<{ messages?: { id: string }[] }>(
      token,
      `${encodeURIComponent(phoneNumberId)}/messages`,
      { method: 'POST', body: { messaging_product: 'whatsapp', ...payload }, timeoutMs: 30_000 },
    );
    const id = res.messages?.[0]?.id;
    if (!id) throw new WhatsAppApiError(502, null, 'sin id de mensaje');
    return { providerMessageId: id };
  }

  async templates(token: string, wabaId: string): Promise<TemplateInfo[]> {
    const out: TemplateInfo[] = [];
    let path: string | null =
      `${encodeURIComponent(wabaId)}/message_templates?fields=name,language,status,category,components&limit=100`;
    for (let page = 0; path && page < 20; page++) {
      const res: {
        data?: {
          name: string;
          language: string;
          status: string;
          category: string;
          components?: { type: string; text?: string }[];
        }[];
        paging?: { next?: string; cursors?: { after?: string } };
      } = await this.call(token, path);
      for (const t of res.data ?? []) {
        const bodyText = t.components?.find((c) => c.type === 'BODY')?.text ?? '';
        const params = new Set([...bodyText.matchAll(/\{\{(\d+)\}\}/g)].map((m) => m[1]));
        out.push({
          name: t.name,
          language: t.language,
          category: t.category,
          status: t.status,
          bodyText,
          paramCount: params.size,
        });
      }
      const after = res.paging?.next ? res.paging.cursors?.after : undefined;
      path = after
        ? `${encodeURIComponent(wabaId)}/message_templates?fields=name,language,status,category,components&limit=100&after=${encodeURIComponent(after)}`
        : null;
    }
    return out;
  }

  /** Archivo recibido: primero la URL (vence en minutos), después el contenido con el mismo token. */
  async media(
    token: string,
    mediaId: string,
    maxBytes: number,
  ): Promise<{ content: Buffer; mimeType: string } | null> {
    const info = await this.call<{ url: string; mime_type: string; file_size?: number }>(
      token,
      encodeURIComponent(mediaId),
    );
    if ((info.file_size ?? 0) > maxBytes) return null;
    const res = await fetch(info.url, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new WhatsAppApiError(res.status, null, 'no se pudo bajar el archivo');
    const content = Buffer.from(await res.arrayBuffer());
    if (content.length > maxBytes) return null;
    return { content, mimeType: info.mime_type };
  }
}

/** Firma de los webhooks de Meta: `X-Hub-Signature-256: sha256=<hex>` del cuerpo crudo. */
export function verifyMetaSignature(raw: Buffer, header: string | undefined, secret: string) {
  if (!header?.startsWith('sha256=')) return false;
  const expected = Buffer.from(createHmac('sha256', secret).update(raw).digest('hex'));
  const given = Buffer.from(header.slice(7));
  return given.length === expected.length && timingSafeEqual(given, expected);
}
