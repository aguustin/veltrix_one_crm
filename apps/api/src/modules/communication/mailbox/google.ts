import {
  bareId,
  call,
  headerAddresses,
  MailboxCursorExpired,
  tokenRequest,
  type ChangePage,
  type MailboxAdapter,
  type MailboxHeaders,
  type MailboxTokens,
} from './provider';

const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = 'https://oauth2.googleapis.com/token';
const REVOKE = 'https://oauth2.googleapis.com/revoke';
const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
/** `gmail.readonly` es un alcance restringido: exige la verificación de Google (CASA). */
const SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
];
const PAGE = 50;
const SKIP_LABELS = new Set(['DRAFT', 'SPAM', 'TRASH', 'CHAT']);

type Cursor =
  | { phase: 'backfill'; pageToken: string | null; historyId: string }
  | { phase: 'history'; historyId: string; pageToken?: string };

const auth = (t: MailboxTokens) => ({ authorization: `Bearer ${t.accessToken}` });

/**
 * Gmail API. Al conectar se recorren los mensajes desde `since` (`messages.list`); después, sólo
 * lo nuevo con `history.list` desde el último `historyId`.
 */
export class GoogleMailbox implements MailboxAdapter {
  readonly provider = 'google' as const;

  constructor(
    private readonly clientId: string,
    private readonly clientSecret: string,
  ) {}

  authorizeUrl(input: {
    state: string;
    codeChallenge: string;
    redirectUri: string;
    loginHint: string;
  }): string {
    const q = new URLSearchParams({
      client_id: this.clientId,
      redirect_uri: input.redirectUri,
      response_type: 'code',
      scope: SCOPES.join(' '),
      access_type: 'offline',
      prompt: 'consent',
      state: input.state,
      code_challenge: input.codeChallenge,
      code_challenge_method: 'S256',
      login_hint: input.loginHint,
    });
    return `${AUTH}?${q.toString()}`;
  }

  async exchange(input: { code: string; codeVerifier: string; redirectUri: string }) {
    const { tokens, scope } = await tokenRequest(
      TOKEN,
      {
        grant_type: 'authorization_code',
        code: input.code,
        code_verifier: input.codeVerifier,
        redirect_uri: input.redirectUri,
        client_id: this.clientId,
        client_secret: this.clientSecret,
      },
      null,
    );
    const scopes = (scope ?? '').split(' ').filter(Boolean);
    // Si la persona destildó un permiso en la pantalla de Google, no sirve.
    const missing = SCOPES.slice(2).filter((s) => !scopes.includes(s));
    if (missing.length) throw new Error(`missing_scopes:${missing.join(',')}`);
    const profile = (await (await call(`${API}/profile`, { headers: auth(tokens) })).json()) as {
      emailAddress: string;
    };
    return { tokens, address: profile.emailAddress.toLowerCase(), scopes };
  }

  async refresh(tokens: MailboxTokens): Promise<MailboxTokens> {
    if (!tokens.refreshToken) throw new Error('sin refresh_token');
    return (
      await tokenRequest(
        TOKEN,
        {
          grant_type: 'refresh_token',
          refresh_token: tokens.refreshToken,
          client_id: this.clientId,
          client_secret: this.clientSecret,
        },
        tokens,
      )
    ).tokens;
  }

  async changes(
    tokens: MailboxTokens,
    _address: string,
    raw: unknown,
    since: Date,
  ): Promise<ChangePage> {
    let cursor = raw as Cursor | null;
    if (!cursor) {
      const profile = (await (await call(`${API}/profile`, { headers: auth(tokens) })).json()) as {
        historyId: string;
      };
      cursor = { phase: 'backfill', pageToken: null, historyId: profile.historyId };
    }
    if (cursor.phase === 'backfill') {
      const q = new URLSearchParams({
        q: `after:${Math.floor(since.getTime() / 1000)} -in:chats -in:drafts`,
        maxResults: String(PAGE),
      });
      if (cursor.pageToken) q.set('pageToken', cursor.pageToken);
      const res = (await (
        await call(`${API}/messages?${q}`, { headers: auth(tokens) })
      ).json()) as {
        messages?: { id: string }[];
        nextPageToken?: string;
      };
      const messages = await this.headers(
        tokens,
        (res.messages ?? []).map((m) => m.id),
      );
      return res.nextPageToken
        ? {
            messages,
            cursor: { ...cursor, pageToken: res.nextPageToken },
            more: true,
          }
        : { messages, cursor: { phase: 'history', historyId: cursor.historyId }, more: false };
    }

    const q = new URLSearchParams({
      startHistoryId: cursor.historyId,
      historyTypes: 'messageAdded',
      maxResults: String(PAGE),
    });
    if (cursor.pageToken) q.set('pageToken', cursor.pageToken);
    const res = await call(`${API}/history?${q}`, { headers: auth(tokens) });
    if (res.status === 404) throw new MailboxCursorExpired('historyId');
    const body = (await res.json()) as {
      history?: { messagesAdded?: { message: { id: string } }[] }[];
      historyId: string;
      nextPageToken?: string;
    };
    const ids = [
      ...new Set(
        (body.history ?? []).flatMap((h) => (h.messagesAdded ?? []).map((m) => m.message.id)),
      ),
    ];
    const messages = await this.headers(tokens, ids);
    return body.nextPageToken
      ? {
          messages,
          cursor: { phase: 'history', historyId: cursor.historyId, pageToken: body.nextPageToken },
          more: true,
        }
      : { messages, cursor: { phase: 'history', historyId: body.historyId }, more: false };
  }

  private async headers(tokens: MailboxTokens, ids: string[]): Promise<MailboxHeaders[]> {
    const out: MailboxHeaders[] = [];
    for (const id of ids) {
      const q = new URLSearchParams({ format: 'metadata' });
      for (const h of ['From', 'To', 'Cc', 'Message-ID', 'In-Reply-To', 'References']) {
        q.append('metadataHeaders', h);
      }
      const res = await call(`${API}/messages/${id}?${q}`, { headers: auth(tokens) });
      if (res.status === 404) continue;
      const m = (await res.json()) as {
        labelIds?: string[];
        payload?: { headers?: { name: string; value: string }[] };
      };
      const labels = m.labelIds ?? [];
      if (labels.some((l) => SKIP_LABELS.has(l))) continue;
      const h = (name: string) =>
        m.payload?.headers?.find((x) => x.name.toLowerCase() === name.toLowerCase())?.value ?? null;
      out.push({
        id,
        outbound: labels.includes('SENT'),
        from: headerAddresses(h('From'))[0] ?? null,
        to: headerAddresses(h('To')),
        cc: headerAddresses(h('Cc')),
        messageId: bareId(h('Message-ID')),
        inReplyTo: bareId(h('In-Reply-To')),
        references: (h('References') ?? '')
          .split(/\s+/)
          .map(bareId)
          .filter((r): r is string => !!r),
      });
    }
    return out;
  }

  async raw(tokens: MailboxTokens, id: string): Promise<Buffer> {
    const m = (await (
      await call(`${API}/messages/${id}?format=raw`, { headers: auth(tokens) })
    ).json()) as {
      raw: string;
    };
    return Buffer.from(m.raw, 'base64url');
  }

  async send(tokens: MailboxTokens, _address: string, raw: Buffer) {
    const res = (await (
      await call(`${API}/messages/send`, {
        method: 'POST',
        headers: { ...auth(tokens), 'content-type': 'application/json' },
        body: JSON.stringify({ raw: raw.toString('base64url') }),
        timeoutMs: 60_000,
      })
    ).json()) as { id?: string };
    return { providerMessageId: res.id ?? null };
  }

  async revoke(tokens: MailboxTokens): Promise<void> {
    const token = tokens.refreshToken ?? tokens.accessToken;
    await fetch(`${REVOKE}?token=${encodeURIComponent(token)}`, {
      method: 'POST',
      signal: AbortSignal.timeout(10_000),
    }).catch(() => undefined);
  }
}
