import type { MailboxProvider } from '@crm/contracts';
import { simpleParser, type AddressObject } from 'mailparser';
import { createTransport, type Transporter } from 'nodemailer';
import {
  bareId,
  call,
  headerAddresses,
  type ChangePage,
  type MailboxAdapter,
  type MailboxHeaders,
  type MailboxTokens,
} from './provider';

interface Summary {
  ID: string;
  Created: string;
  From?: { Address?: string };
}

/**
 * Buzón SIMULADO para desarrollo: Mailpit hace de Gmail y de Outlook. La "cuenta" es la dirección
 * del miembro; sus recibidos son los mensajes de Mailpit dirigidos a ella y sus enviados, los que
 * salen de ella. No hay pantalla de consentimiento: el código vuelve directo al CRM.
 */
export class DevMailbox implements MailboxAdapter {
  private transport?: Transporter;

  constructor(
    readonly provider: MailboxProvider,
    private readonly mailpitUrl: string,
    private readonly smtpUrl: string,
  ) {}

  authorizeUrl(input: { state: string; redirectUri: string; loginHint: string }): string {
    const q = new URLSearchParams({
      code: `dev.${Buffer.from(input.loginHint).toString('base64url')}`,
      state: input.state,
    });
    return `${input.redirectUri}?${q.toString()}`;
  }

  exchange(input: { code: string }) {
    const address = Buffer.from(input.code.replace(/^dev\./, ''), 'base64url')
      .toString('utf8')
      .toLowerCase();
    if (!address.includes('@')) throw new Error('código de desarrollo inválido');
    return Promise.resolve({
      tokens: { accessToken: 'dev', refreshToken: 'dev', expiresAt: Date.now() + 3600_000 },
      address,
      scopes: ['dev'],
    });
  }

  refresh(tokens: MailboxTokens): Promise<MailboxTokens> {
    return Promise.resolve({ ...tokens, expiresAt: Date.now() + 3600_000 });
  }

  async changes(
    _tokens: MailboxTokens,
    address: string,
    raw: unknown,
    since: Date,
  ): Promise<ChangePage> {
    const after = new Date((raw as { after?: string } | null)?.after ?? since.toISOString());
    const found = new Map<string, Summary>();
    for (const query of [`addressed:${address}`, `from:${address}`]) {
      const q = new URLSearchParams({ query, limit: '200' });
      const res = (await (await call(`${this.mailpitUrl}/api/v1/search?${q}`)).json()) as {
        messages?: Summary[];
      };
      for (const m of res.messages ?? []) {
        if (new Date(m.Created) > after) found.set(m.ID, m);
      }
    }
    const list = [...found.values()].sort((a, b) => a.Created.localeCompare(b.Created));
    const messages: MailboxHeaders[] = [];
    for (const m of list) {
      const h = (await (
        await call(`${this.mailpitUrl}/api/v1/message/${m.ID}/headers`)
      ).json()) as Record<string, string[] | undefined>;
      const get = (name: string) => h[name]?.join(', ') ?? null;
      messages.push({
        id: m.ID,
        outbound: m.From?.Address?.toLowerCase() === address,
        from: headerAddresses(get('From'))[0] ?? null,
        to: headerAddresses(get('To')),
        cc: headerAddresses(get('Cc')),
        messageId: bareId(get('Message-Id') ?? get('Message-ID')),
        inReplyTo: bareId(get('In-Reply-To')),
        references: (get('References') ?? '')
          .split(/[\s,]+/)
          .map(bareId)
          .filter((r): r is string => !!r),
      });
    }
    const last = list.at(-1)?.Created;
    return { messages, cursor: { after: last ?? after.toISOString() }, more: false };
  }

  async raw(_tokens: MailboxTokens, id: string): Promise<Buffer> {
    const res = await call(`${this.mailpitUrl}/api/v1/message/${id}/raw`);
    return Buffer.from(await res.arrayBuffer());
  }

  async send(_tokens: MailboxTokens, address: string, raw: Buffer) {
    const p = await simpleParser(raw);
    const list = (v: AddressObject | AddressObject[] | undefined) =>
      (Array.isArray(v) ? v : v ? [v] : []).flatMap((o) => o.value.map((a) => a.address ?? ''));
    const to = [...list(p.to), ...list(p.cc), ...list(p.bcc)].filter(Boolean);
    // El MIME trae `Bcc` (Gmail y Graph lo necesitan y lo quitan); por SMTP no debe viajar.
    const text = raw.toString('utf8');
    const split = text.indexOf('\r\n\r\n') + 2;
    const head = text.slice(0, split).replace(/^Bcc:.*(\r\n[ \t].*)*\r\n/gim, '');
    this.transport ??= createTransport({ url: this.smtpUrl });
    await this.transport.sendMail({
      envelope: { from: address, to },
      raw: head + text.slice(split),
    });
    return { providerMessageId: null };
  }

  revoke(): Promise<void> {
    return Promise.resolve();
  }
}
