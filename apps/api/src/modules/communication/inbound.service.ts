import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { DomainEventType, fileType } from '@crm/contracts';
import type { EmailThread, Member } from '@crm/db';
import { newId, type Clock } from '@crm/shared';
import { simpleParser, type AddressObject, type ParsedMail } from 'mailparser';
import { CLOCK } from '../../core/clock/clock';
import { requestContext } from '../../core/context/request-context';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { SystemDb } from '../../core/db/system-db';
import { TenantDb } from '../../core/db/tenant-db';
import { Outbox } from '../../core/outbox/outbox';
import { OBJECT_STORAGE, type ObjectStorage } from '../collaboration/storage';
import { Notifier } from '../notifications/notifier';
import { sanitizeInbound } from './email-html';
import { EmailJobs } from './email-jobs';
import { EmailReader } from './email-reader';
import { EmailRecords, emptyLinks } from './email-records';
import type { InboundTarget } from './mail-tokens';

const MAX_ATTACHMENTS = 10;
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_HTML = 1_000_000;
const MAX_TEXT = 200_000;

export type InboundResult = 'recorded' | 'duplicate' | 'bounce' | 'ignored' | 'unknown_address';

type Address = { address: string; name: string | null };

const list = (v: AddressObject | AddressObject[] | undefined): Address[] =>
  (Array.isArray(v) ? v : v ? [v] : [])
    .flatMap((o) => o.value)
    .filter((a) => a.address)
    .map((a) => ({ address: (a.address as string).toLowerCase(), name: a.name || null }));

const bare = (id: string | undefined | null) =>
  id?.trim().replace(/^<|>$/g, '').slice(0, 500) || null;

const refsOf = (p: ParsedMail): string[] =>
  [...(Array.isArray(p.references) ? p.references : p.references ? [p.references] : [])]
    .map(bare)
    .filter((r): r is string => r !== null);

/**
 * Correo recibido para el CRM (D30). El proveedor (D28) lo entrega en MIME; la dirección de destino
 * dice a qué corresponde: la respuesta de un hilo, la BCC de un usuario o un rebote.
 */
@Injectable()
export class InboundService {
  private readonly logger = new Logger(InboundService.name);

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly systemDb: SystemDb,
    private readonly reader: EmailReader,
    private readonly records: EmailRecords,
    private readonly jobs: EmailJobs,
    private readonly notifier: Notifier,
    private readonly outbox: Outbox,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async receive(raw: Buffer, envelopeTo: string[]): Promise<InboundResult> {
    const parsed = await simpleParser(raw, { skipImageLinks: true, skipTextToHtml: true });
    const headerTo = ['delivered-to', 'x-original-to']
      .map((h) => parsed.headers.get(h))
      .flatMap((v) => (typeof v === 'string' ? [v] : []));
    const candidates = [
      ...envelopeTo,
      ...headerTo,
      ...list(parsed.to).map((a) => a.address),
      ...list(parsed.cc).map((a) => a.address),
      ...list(parsed.bcc).map((a) => a.address),
    ];
    let target: InboundTarget | null = null;
    for (const c of candidates) {
      target = this.reader.tokens.parse(c);
      if (target) break;
    }
    if (!target) return 'unknown_address';

    const organizationId = await this.systemDb.resolveMailOrganization(
      target.kind === 'bounce' ? { messageId: target.messageId } : { token: target.token },
    );
    if (!organizationId) return 'unknown_address';

    const found = target;
    return requestContext.run(
      { requestId: `inbound:${newId()}`, actorType: 'system', organizationId },
      () =>
        this.tenantDb.run(
          (tx) =>
            found.kind === 'bounce'
              ? this.bounce(tx, found.messageId, parsed)
              : this.record(tx, found, parsed, raw),
          { organizationId, timeoutMs: 30_000 },
        ),
    );
  }

  /** Rebote (DSN) a la dirección de rebote de un mensaje enviado. */
  private async bounce(tx: Tx, messageId: string, p: ParsedMail): Promise<InboundResult> {
    const type = p.headers.get('content-type') as { value?: string } | undefined;
    const isReport = type?.value?.toLowerCase() === 'multipart/report';
    if (!isReport) return 'ignored';
    const status = p.attachments.find((a) => a.contentType === 'message/delivery-status');
    const text = status?.content.toString('utf8') ?? p.text ?? '';
    const reason =
      /Diagnostic-Code:\s*(.+)/i.exec(text)?.[1]?.trim() ??
      /Status:\s*(.+)/i.exec(text)?.[1]?.trim() ??
      'bounced';
    const m = await tx.emailMessage.findFirst({ where: { id: messageId } });
    if (!m || m.status === 'bounced') return 'duplicate';
    await this.jobs.fail(tx, messageId, reason, 'bounced');
    return 'bounce';
  }

  private async record(
    tx: Tx,
    target: { kind: 'reply' | 'bcc'; token: string },
    p: ParsedMail,
    raw: Buffer,
  ): Promise<InboundResult> {
    const address = await tx.inboundAddress.findFirst({ where: { token: target.token } });
    if (!address) return 'unknown_address';
    const headerId =
      bare(p.messageId) ?? `generated-${createHash('sha256').update(raw).digest('hex')}`;
    const exists = await tx.emailMessage.findFirst({ where: { messageIdHeader: headerId } });
    if (exists) return 'duplicate';

    const from = list(p.from)[0] ?? { address: 'unknown@invalid', name: null };
    const inReplyTo = bare(p.inReplyTo);
    const references = refsOf(p);

    // El hilo: el de la dirección de respuesta; con BCC, el del mensaje al que responde (si es del
    // CRM) o uno nuevo del usuario.
    let thread: EmailThread | null = null;
    let member: Member | null = null;
    if (address.purpose === 'reply_tracking' && address.threadId) {
      thread = await tx.emailThread.findFirst({ where: { id: address.threadId } });
    } else if (address.memberId) {
      member = await tx.member.findFirst({ where: { id: address.memberId } });
      if (!member || member.status !== 'active') return 'ignored';
      const known = [inReplyTo, ...references].filter((r): r is string => r !== null);
      if (known.length) {
        const parent = await tx.emailMessage.findFirst({
          where: { messageIdHeader: { in: known } },
          orderBy: { createdAt: 'desc' },
          select: { threadId: true },
        });
        if (parent) thread = await tx.emailThread.findFirst({ where: { id: parent.threadId } });
      }
    }
    if (address.purpose === 'reply_tracking' && !thread) return 'unknown_address';

    const ownerId = thread?.ownerId ?? (member as Member).id;
    const owner = member ?? (await tx.member.findFirstOrThrow({ where: { id: ownerId } }));
    // Con BCC, lo que manda el propio usuario es un envío; lo demás, recibido.
    const outbound =
      address.purpose === 'bcc_dropbox' && from.address === owner.email.toLowerCase();
    return this.persist(tx, p, {
      headerId,
      thread,
      owner,
      outbound,
      own: [owner.email.toLowerCase()],
      source: address.purpose === 'reply_tracking' ? 'reply_tracking' : 'bcc_dropbox',
      notify: !outbound,
    });
  }

  /**
   * E15: un mensaje del buzón conectado de `memberId`, ya filtrado por la sincronización (contactos
   * conocidos, exclusiones). Sigue el hilo del CRM al que responde, si lo hay.
   */
  async recordMailbox(
    tx: Tx,
    input: {
      memberId: string;
      mailboxAddress: string;
      outbound: boolean;
      source: 'gmail' | 'outlook';
    },
    p: ParsedMail,
    raw: Buffer,
  ): Promise<InboundResult> {
    const headerId =
      bare(p.messageId) ?? `generated-${createHash('sha256').update(raw).digest('hex')}`;
    if (await tx.emailMessage.findFirst({ where: { messageIdHeader: headerId } })) {
      return 'duplicate';
    }
    const owner = await tx.member.findFirst({ where: { id: input.memberId } });
    if (!owner || owner.status !== 'active') return 'ignored';
    const known = [bare(p.inReplyTo), ...refsOf(p)].filter((r): r is string => r !== null);
    let thread: EmailThread | null = null;
    if (known.length) {
      const parent = await tx.emailMessage.findFirst({
        where: { messageIdHeader: { in: known } },
        orderBy: { createdAt: 'desc' },
        select: { threadId: true },
      });
      if (parent) thread = await tx.emailThread.findFirst({ where: { id: parent.threadId } });
    }
    return this.persist(tx, p, {
      headerId,
      thread,
      owner,
      outbound: input.outbound,
      own: [owner.email.toLowerCase(), input.mailboxAddress.toLowerCase()],
      source: input.source,
      // Llegó a su propio buzón: no hace falta avisarle.
      notify: false,
    });
  }

  private async persist(
    tx: Tx,
    p: ParsedMail,
    input: {
      headerId: string;
      thread: EmailThread | null;
      owner: Member;
      outbound: boolean;
      own: string[];
      source: 'reply_tracking' | 'bcc_dropbox' | 'gmail' | 'outlook';
      notify: boolean;
    },
  ): Promise<InboundResult> {
    const { headerId, owner, outbound } = input;
    let thread = input.thread;
    const ownerId = thread?.ownerId ?? owner.id;
    const from = list(p.from)[0] ?? { address: 'unknown@invalid', name: null };
    const to = list(p.to);
    const cc = list(p.cc);
    const inReplyTo = bare(p.inReplyTo);
    const at = p.date && !Number.isNaN(p.date.getTime()) ? p.date : this.clock.now();
    const subject = (p.subject ?? '').trim().slice(0, 300) || '—';

    const organizationId = currentOrganizationId();
    const participants = (outbound ? [...to, ...cc] : [from, ...cc])
      .map((a) => a.address)
      .filter((a) => !this.reader.isOwn(a) && !input.own.includes(a));
    const matched = await this.records.expand(
      tx,
      await this.records.matchAddresses(tx, participants),
    );

    if (!thread) {
      thread = await tx.emailThread.create({
        data: {
          id: newId(),
          organizationId,
          subject,
          ownerId,
          teamId: await this.records.teamOf(tx, matched),
          lastMessageAt: at,
        },
      });
    }

    const id = newId();
    const message = await tx.emailMessage.create({
      data: {
        id,
        organizationId,
        threadId: thread.id,
        direction: outbound ? 'outbound' : 'inbound',
        messageIdHeader: headerId,
        inReplyTo,
        fromAddress: from.address,
        fromName: from.name?.slice(0, 300) ?? null,
        to,
        cc,
        subject,
        bodyHtml: p.html ? sanitizeInbound(p.html.slice(0, MAX_HTML)) : null,
        bodyText: (p.text ?? '').slice(0, MAX_TEXT),
        status: outbound ? 'sent' : 'received',
        sentAt: outbound ? at : null,
        receivedAt: outbound ? null : at,
        sentBy: outbound ? owner.id : null,
        source: input.source,
      },
    });
    await this.attachments(tx, message.id, owner.id, p);
    await tx.emailThread.update({
      where: { id: thread.id },
      data: {
        messageCount: { increment: 1 },
        ...(outbound ? { hasOutbound: true } : { hasInbound: true }),
        lastMessageAt: at > thread.lastMessageAt ? at : thread.lastMessageAt,
      },
    });
    // Asociación automática por direcciones (además de los vínculos que ya tenía el hilo).
    await this.records.updateLinks(tx, thread, matched, emptyLinks());

    await this.outbox.record(tx, {
      eventType: outbound ? DomainEventType.emailSent : DomainEventType.emailReceived,
      entityType: 'email_message',
      entityId: message.id,
      payload: { threadId: thread.id, source: message.source },
    });
    if (input.notify) {
      // La respuesta llega a la dirección del CRM, no al buzón del usuario: se le avisa.
      await this.notifier.notify(tx, {
        type: 'email_received',
        titleKey: 'email_received',
        recipientId: thread.ownerId,
        emailThreadId: thread.id,
        params: { from: from.name ?? from.address },
        dedupeKey: `email_received:${message.id}`,
        groupKey: `email_received:${thread.id}`,
      });
    }
    return 'recorded';
  }

  /** Adjuntos recibidos: se guardan y pasan por el antivirus antes de poder bajarse (D23). */
  private async attachments(tx: Tx, messageId: string, uploadedBy: string, p: ParsedMail) {
    const organizationId = currentOrganizationId();
    const files = p.attachments
      .filter((a) => !a.related && a.contentDisposition !== 'inline')
      .slice(0, MAX_ATTACHMENTS);
    for (const a of files) {
      const filename = (a.filename ?? 'adjunto').replace(/[\\/\r\n]/g, '_').slice(0, 255);
      const mimeType = fileType(filename);
      if (!mimeType || a.size > MAX_ATTACHMENT_BYTES || a.size === 0) {
        this.logger.debug({ filename, size: a.size }, 'Adjunto recibido omitido');
        continue;
      }
      const id = newId();
      const storageKey = `${organizationId}/${id}`;
      await this.storage.put(storageKey, a.content, { filename, mimeType });
      await tx.file.create({
        data: {
          id,
          organizationId,
          storageKey,
          filename,
          mimeType,
          sizeBytes: a.size,
          scanStatus: 'pending',
          uploadedBy,
        },
      });
      await tx.emailAttachment.create({
        data: { id: newId(), organizationId, messageId, fileId: id },
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.fileUploaded,
        entityType: 'file',
        entityId: id,
      });
    }
  }
}
