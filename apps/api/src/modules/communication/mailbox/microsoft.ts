import {
  bareId,
  call,
  MailboxCursorExpired,
  tokenRequest,
  type ChangePage,
  type MailboxAdapter,
  type MailboxHeaders,
  type MailboxTokens,
} from './provider';

const GRAPH = 'https://graph.microsoft.com/v1.0/me';
const SCOPES = ['offline_access', 'openid', 'email', 'User.Read', 'Mail.Read', 'Mail.Send'];
const FOLDERS = { inbox: false, sentitems: true } as const;
type Folder = keyof typeof FOLDERS;
/** Por carpeta: la próxima página (`nextLink`) o el punto incremental (`deltaLink`). */
type Cursor = Partial<Record<Folder, string>>;

interface GraphMessage {
  id: string;
  isDraft?: boolean;
  internetMessageId?: string;
  from?: { emailAddress?: { address?: string } };
  toRecipients?: { emailAddress?: { address?: string } }[];
  ccRecipients?: { emailAddress?: { address?: string } }[];
  '@removed'?: unknown;
}

const auth = (t: MailboxTokens) => ({ authorization: `Bearer ${t.accessToken}` });
const addr = (r: { emailAddress?: { address?: string } }[] | undefined) =>
  (r ?? []).flatMap((x) => (x.emailAddress?.address ? [x.emailAddress.address.toLowerCase()] : []));

/**
 * Microsoft Graph (Outlook y Microsoft 365). Consulta incremental (`delta`) por carpeta: Recibidos
 * y Enviados. Graph no da `In-Reply-To` ni `References` en esa consulta: los hilos del CRM se
 * reconocen por las direcciones o, al bajar el mensaje, por sus cabeceras.
 */
export class MicrosoftMailbox implements MailboxAdapter {
  readonly provider = 'microsoft' as const;
  private readonly base: string;

  constructor(
    private readonly clientId: string,
    private readonly clientSecret: string,
    tenant: string,
  ) {
    this.base = `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0`;
  }

  authorizeUrl(input: {
    state: string;
    codeChallenge: string;
    redirectUri: string;
    loginHint: string;
  }): string {
    const q = new URLSearchParams({
      client_id: this.clientId,
      response_type: 'code',
      redirect_uri: input.redirectUri,
      response_mode: 'query',
      scope: SCOPES.join(' '),
      state: input.state,
      code_challenge: input.codeChallenge,
      code_challenge_method: 'S256',
      login_hint: input.loginHint,
      prompt: 'select_account',
    });
    return `${this.base}/authorize?${q.toString()}`;
  }

  private form(extra: Record<string, string>) {
    return {
      client_id: this.clientId,
      client_secret: this.clientSecret,
      scope: SCOPES.join(' '),
      ...extra,
    };
  }

  async exchange(input: { code: string; codeVerifier: string; redirectUri: string }) {
    const { tokens, scope } = await tokenRequest(
      `${this.base}/token`,
      this.form({
        grant_type: 'authorization_code',
        code: input.code,
        code_verifier: input.codeVerifier,
        redirect_uri: input.redirectUri,
      }),
      null,
    );
    const scopes = (scope ?? '').split(' ').filter(Boolean);
    const has = (s: string) => scopes.some((x) => x.toLowerCase().endsWith(s.toLowerCase()));
    const missing = ['Mail.Read', 'Mail.Send'].filter((s) => !has(s));
    if (missing.length) throw new Error(`missing_scopes:${missing.join(',')}`);
    const me = (await (
      await call(`${GRAPH}?$select=mail,userPrincipalName`, { headers: auth(tokens) })
    ).json()) as { mail?: string | null; userPrincipalName?: string };
    const address = (me.mail ?? me.userPrincipalName ?? '').toLowerCase();
    if (!address.includes('@')) throw new Error('sin dirección de correo');
    return { tokens, address, scopes };
  }

  async refresh(tokens: MailboxTokens): Promise<MailboxTokens> {
    if (!tokens.refreshToken) throw new Error('sin refresh_token');
    return (
      await tokenRequest(
        `${this.base}/token`,
        this.form({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken }),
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
    const cursor: Cursor = { ...((raw as Cursor | null) ?? {}) };
    const messages: MailboxHeaders[] = [];
    let more = false;
    for (const folder of Object.keys(FOLDERS) as Folder[]) {
      const url =
        cursor[folder] ??
        `${GRAPH}/mailFolders/${folder}/messages/delta?` +
          new URLSearchParams({
            $select: 'from,toRecipients,ccRecipients,internetMessageId,isDraft',
            $filter: `receivedDateTime ge ${since.toISOString()}`,
          }).toString();
      const res = await call(url, {
        headers: { ...auth(tokens), prefer: 'odata.maxpagesize=50' },
      });
      if (res.status === 410 || res.status === 404) throw new MailboxCursorExpired(folder);
      const body = (await res.json()) as {
        value?: GraphMessage[];
        '@odata.nextLink'?: string;
        '@odata.deltaLink'?: string;
      };
      for (const m of body.value ?? []) {
        if (m['@removed'] || m.isDraft) continue;
        messages.push({
          id: m.id,
          outbound: FOLDERS[folder],
          from: m.from?.emailAddress?.address?.toLowerCase() ?? null,
          to: addr(m.toRecipients),
          cc: addr(m.ccRecipients),
          messageId: bareId(m.internetMessageId),
          inReplyTo: null,
          references: [],
        });
      }
      const next = body['@odata.nextLink'] ?? body['@odata.deltaLink'];
      if (next) cursor[folder] = next;
      if (body['@odata.nextLink']) more = true;
    }
    return { messages, cursor, more };
  }

  async raw(tokens: MailboxTokens, id: string): Promise<Buffer> {
    const res = await call(`${GRAPH}/messages/${encodeURIComponent(id)}/$value`, {
      headers: auth(tokens),
    });
    return Buffer.from(await res.arrayBuffer());
  }

  /** `sendMail` acepta el MIME completo en base64 y lo guarda en Enviados. */
  async send(tokens: MailboxTokens, _address: string, raw: Buffer) {
    await call(`${GRAPH}/sendMail`, {
      method: 'POST',
      headers: { ...auth(tokens), 'content-type': 'text/plain' },
      body: raw.toString('base64'),
      timeoutMs: 60_000,
    });
    return { providerMessageId: null };
  }

  /** Microsoft no ofrece revocar un refresh token desde la app: se descarta y vence solo. */
  async revoke(): Promise<void> {}
}
