import { Injectable } from '@nestjs/common';
import type { EmailMessage } from '@crm/db';
import MailComposer from 'nodemailer/lib/mail-composer';
import { TenantDb } from '../../../core/db/tenant-db';
import type { MailAddress } from '../../../core/mail/mail';
import { MailboxService } from './mailbox.service';
import { MailboxAuthError } from './provider';

/** Cabecera propia: reconoce el mensaje cuando vuelve desde Enviados, aunque cambie su Message-ID. */
export const CRM_MESSAGE_HEADER = 'X-Veltrix-Message-Id';

/** El buzón no está disponible para enviar: el mensaje falla y no se reintenta. */
export class MailboxUnavailable extends Error {}

export interface MailboxSend {
  from: MailAddress;
  to: MailAddress[];
  cc: MailAddress[];
  bcc: MailAddress[];
  subject: string;
  text: string;
  html: string;
  references: string[];
  attachments: { filename: string; contentType: string; content: Buffer }[];
}

/**
 * Envío desde el buzón conectado (E15). Si la conexión está rota, falla y se avisa: nunca cambia
 * de remitente sin que la persona lo sepa (decidido el 2026-12-29).
 */
@Injectable()
export class MailboxSender {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly mailbox: MailboxService,
  ) {}

  async send(
    organizationId: string,
    m: EmailMessage,
    input: MailboxSend,
  ): Promise<{ providerMessageId: string | null }> {
    const row = await this.tenantDb.run(
      (tx) => tx.mailboxConnection.findFirst({ where: { id: m.mailboxConnectionId ?? '' } }),
      { organizationId },
    );
    if (!row) throw new MailboxUnavailable('mailbox_disconnected');
    const adapter = this.mailbox.adapter(row.provider);
    if (!adapter || row.status !== 'active') {
      throw new MailboxUnavailable('mailbox_reconnect_required');
    }
    const raw = await buildMime(m, { ...input, from: { ...input.from, address: row.address } });
    try {
      const tokens = await this.mailbox.tokens(organizationId, row);
      return await adapter.send(tokens, row.address, raw);
    } catch (error) {
      if (error instanceof MailboxAuthError) {
        await this.mailbox.needsReconnect(organizationId, row.id);
        throw new MailboxUnavailable('mailbox_reconnect_required');
      }
      throw error;
    }
  }
}

const fmt = (a: MailAddress) => (a.name ? { name: a.name, address: a.address } : a.address);

/** MIME completo con `Bcc` (Gmail y Graph lo necesitan para entregar y lo quitan al enviar). */
export async function buildMime(m: EmailMessage, input: MailboxSend): Promise<Buffer> {
  const node = new MailComposer({
    from: fmt(input.from),
    to: input.to.map(fmt),
    cc: input.cc.map(fmt),
    bcc: input.bcc.map(fmt),
    subject: input.subject,
    text: input.text,
    html: input.html,
    messageId: `<${m.messageIdHeader}>`,
    ...(m.inReplyTo ? { inReplyTo: `<${m.inReplyTo}>` } : {}),
    ...(input.references.length ? { references: input.references.map((r) => `<${r}>`) } : {}),
    headers: { [CRM_MESSAGE_HEADER]: m.id },
    attachments: input.attachments,
  }).compile();
  node.keepBcc = true;
  return node.build();
}
