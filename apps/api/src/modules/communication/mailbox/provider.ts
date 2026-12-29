import type { MailboxProvider } from '@crm/contracts';

/** Tokens OAuth de un buzón. Se guardan cifrados en `MailboxConnection.tokensCiphertext`. */
export interface MailboxTokens {
  accessToken: string;
  refreshToken: string | null;
  /** Milisegundos epoch. */
  expiresAt: number;
}

/** Cabeceras de un mensaje del buzón: alcanzan para decidir si se registra sin bajar el cuerpo. */
export interface MailboxHeaders {
  /** Id del mensaje en el proveedor. */
  id: string;
  /** Está en Enviados. */
  outbound: boolean;
  from: string | null;
  to: string[];
  cc: string[];
  /** `Message-ID` sin `<>`. */
  messageId: string | null;
  inReplyTo: string | null;
  /** Graph no las da en la consulta incremental: vacío. */
  references: string[];
}

export interface ChangePage {
  messages: MailboxHeaders[];
  /** Posición desde la que sigue la próxima vuelta. */
  cursor: unknown;
  /** Quedan páginas: la próxima vuelta sigue enseguida. */
  more: boolean;
}

/** El proveedor rechazó los tokens (revocados, vencidos, contraseña cambiada): hay que reconectar. */
export class MailboxAuthError extends Error {}
/** La posición incremental venció: se vuelve a recorrer desde la última sincronización. */
export class MailboxCursorExpired extends Error {}

/**
 * Proveedor de buzón (E15). Gmail API y Microsoft Graph en `live`; Mailpit en `dev`.
 * El CRM tiene sus propias apps OAuth (decidido el 2026-12-29); la verificación de Google (CASA)
 * y de Microsoft es una dependencia externa.
 */
export interface MailboxAdapter {
  readonly provider: MailboxProvider;
  authorizeUrl(input: {
    state: string;
    codeChallenge: string;
    redirectUri: string;
    loginHint: string;
  }): string;
  exchange(input: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
  }): Promise<{ tokens: MailboxTokens; address: string; scopes: string[] }>;
  refresh(tokens: MailboxTokens): Promise<MailboxTokens>;
  changes(
    tokens: MailboxTokens,
    address: string,
    cursor: unknown,
    since: Date,
  ): Promise<ChangePage>;
  raw(tokens: MailboxTokens, id: string): Promise<Buffer>;
  send(
    tokens: MailboxTokens,
    address: string,
    raw: Buffer,
  ): Promise<{ providerMessageId: string | null }>;
  revoke(tokens: MailboxTokens): Promise<void>;
}

export const MAILBOX_ADAPTERS = Symbol('MAILBOX_ADAPTERS');
export type MailboxAdapters = Partial<Record<MailboxProvider, MailboxAdapter>>;

/** Pedido HTTP con tiempo límite. Un 401 es un token rechazado. */
export async function call(
  url: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<Response> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(init.timeoutMs ?? 20_000) });
  if (res.status === 401) throw new MailboxAuthError(`401 ${new URL(url).host}`);
  if (!res.ok && res.status !== 404 && res.status !== 410) {
    const text = (await res.text().catch(() => '')).slice(0, 300);
    throw new Error(`${res.status} ${new URL(url).host}${new URL(url).pathname}: ${text}`);
  }
  return res;
}

/** Token OAuth 2.0 (RFC 6749 §5). `invalid_grant` significa que hay que reconectar. */
export async function tokenRequest(
  url: string,
  form: Record<string, string>,
  previous: MailboxTokens | null,
): Promise<{ tokens: MailboxTokens; scope: string | null; idToken: string | null }> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form),
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const error = typeof body.error === 'string' ? body.error : String(res.status);
    if (error === 'invalid_grant' || res.status === 401) throw new MailboxAuthError(error);
    throw new Error(`token ${error}`);
  }
  const accessToken = String(body.access_token ?? '');
  if (!accessToken) throw new Error('token sin access_token');
  return {
    tokens: {
      accessToken,
      // Google no siempre devuelve uno nuevo al renovar; Microsoft lo rota.
      refreshToken:
        typeof body.refresh_token === 'string'
          ? body.refresh_token
          : (previous?.refreshToken ?? null),
      expiresAt: Date.now() + Number(body.expires_in ?? 3600) * 1000,
    },
    scope: typeof body.scope === 'string' ? body.scope : null,
    idToken: typeof body.id_token === 'string' ? body.id_token : null,
  };
}

export const bareId = (v: string | null | undefined): string | null =>
  v?.trim().replace(/^<|>$/g, '').slice(0, 500) || null;

/** Direcciones de una cabecera `To`/`Cc` ("Ana <ana@x.com>, b@y.com"). */
export const headerAddresses = (v: string | null | undefined): string[] =>
  [...(v ?? '').matchAll(/[^\s<>,;"]+@[^\s<>,;"]+/g)].map((m) => m[0].toLowerCase());
