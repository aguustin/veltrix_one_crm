import { Inject, Injectable } from '@nestjs/common';
import type {
  CustomerRef,
  EmailMessageDto,
  EmailStatus,
  EmailThreadDto,
  EmailThreadRow,
  LeadRef,
  MemberRef,
  OpportunityRef,
  RichTextNode,
} from '@crm/contracts';
import type { EmailMessage, EmailThread, Prisma } from '@crm/db';
import { ENV } from '../../core/config/config.module';
import type { Env } from '../../core/config/env';
import type { Tx } from '../../core/db/prisma.service';
import type { AccessContext } from '../access/access.service';
import { PartyAccess } from '../customers/party-access';
import { LookupsService } from '../customization/lookups.service';
import { LeadAccess } from '../leads/lead-access';
import { OpportunityAccess } from '../sales/opportunity-access';
import { EmailAccess } from './email-access';
import { MailTokens } from './mail-tokens';

const iso = (d: Date | null) => d?.toISOString() ?? null;

type Address = { address: string; name: string | null };
export const addresses = (v: Prisma.JsonValue): Address[] =>
  (Array.isArray(v) ? v : []).map((a) => {
    const o = (a ?? {}) as { address?: unknown; name?: unknown };
    return { address: String(o.address ?? ''), name: typeof o.name === 'string' ? o.name : null };
  });

/** Arma las respuestas de Comunicación. Recibe hilos ya filtrados por `EmailAccess.where`. */
@Injectable()
export class EmailReader {
  readonly tokens: MailTokens;

  constructor(
    private readonly access: EmailAccess,
    private readonly parties: PartyAccess,
    private readonly leads: LeadAccess,
    private readonly opportunities: OpportunityAccess,
    private readonly lookups: LookupsService,
    @Inject(ENV) private readonly env: Env,
  ) {
    this.tokens = new MailTokens(env.MAIL_INBOUND_DOMAIN, env.MAIL_SIGNING_SECRET);
  }

  /** Direcciones del CRM: no son participantes. */
  isOwn(address: string): boolean {
    const a = address.toLowerCase();
    return (
      a.endsWith(`@${this.env.MAIL_INBOUND_DOMAIN.toLowerCase()}`) ||
      a === this.env.MAIL_COMMERCIAL_FROM.toLowerCase()
    );
  }

  async rows(tx: Tx, ctx: AccessContext, threads: EmailThread[]): Promise<EmailThreadRow[]> {
    if (threads.length === 0) return [];
    const ids = threads.map((t) => t.id);
    const links = await tx.emailThreadLink.findMany({ where: { threadId: { in: ids } } });
    const messages = await tx.emailMessage.findMany({
      where: { threadId: { in: ids } },
      select: {
        threadId: true,
        direction: true,
        status: true,
        fromAddress: true,
        to: true,
        cc: true,
        openCount: true,
        clickCount: true,
        trackingEnabled: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const members = await this.lookups.memberRefs(
      tx,
      threads.map((t) => t.ownerId),
    );
    const memberEmails = new Set(
      (
        await tx.member.findMany({
          where: { id: { in: threads.map((t) => t.ownerId) } },
          select: { email: true },
        })
      ).map((m) => m.email.toLowerCase()),
    );
    const customers = await this.parties.refs(
      tx,
      ctx,
      links.map((l) => l.partyId),
    );
    const leads = await this.leads.refs(
      tx,
      ctx,
      links.map((l) => l.leadId),
    );
    const opportunities = await this.opportunities.refs(
      tx,
      ctx,
      links.map((l) => l.opportunityId),
    );
    return threads.map((t) => {
      const own = links.filter((l) => l.threadId === t.id);
      const msgs = messages.filter((m) => m.threadId === t.id);
      const participants = new Set<string>();
      for (const m of msgs) {
        const all =
          m.direction === 'inbound'
            ? [m.fromAddress]
            : [...addresses(m.to), ...addresses(m.cc)].map((a) => a.address);
        for (const a of all) {
          const lower = a.toLowerCase();
          if (!this.isOwn(lower) && !memberEmails.has(lower)) participants.add(lower);
        }
      }
      const outbound = msgs.filter((m) => m.direction === 'outbound');
      const tracked = outbound.filter((m) => m.trackingEnabled);
      const last = msgs.at(-1);
      return {
        id: t.id,
        subject: t.subject,
        owner: members.get(t.ownerId) as MemberRef,
        participants: [...participants].slice(0, 10),
        customers: own
          .map((l) => customers.get(l.partyId ?? ''))
          .filter((c): c is CustomerRef => c !== undefined),
        leads: own
          .map((l) => leads.get(l.leadId ?? ''))
          .filter((c): c is LeadRef => c !== undefined),
        opportunities: own
          .map((l) => opportunities.get(l.opportunityId ?? ''))
          .filter((c): c is OpportunityRef => c !== undefined),
        lastMessageAt: t.lastMessageAt.toISOString(),
        messageCount: t.messageCount,
        hasOutbound: t.hasOutbound,
        hasInbound: t.hasInbound,
        lastStatus: (last?.status ?? 'sent') as EmailStatus,
        openCount: tracked.length ? tracked.reduce((n, m) => n + m.openCount, 0) : null,
        clickCount: tracked.length ? tracked.reduce((n, m) => n + m.clickCount, 0) : null,
      };
    });
  }

  async detail(tx: Tx, ctx: AccessContext, thread: EmailThread): Promise<EmailThreadDto> {
    const [row] = await this.rows(tx, ctx, [thread]);
    const messages = await tx.emailMessage.findMany({
      where: { threadId: thread.id },
      include: { attachments: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const fileIds = messages.flatMap((m) => m.attachments.map((a) => a.fileId));
    const files = new Map(
      fileIds.length
        ? (
            await tx.file.findMany({
              where: { id: { in: fileIds }, deletedAt: null },
              select: {
                id: true,
                filename: true,
                mimeType: true,
                sizeBytes: true,
                scanStatus: true,
              },
            })
          ).map((f) => [f.id, f])
        : [],
    );
    const senders = await this.lookups.memberRefs(
      tx,
      messages.map((m) => m.sentBy),
    );
    const reply = await tx.inboundAddress.findFirst({ where: { threadId: thread.id } });
    const send = this.access.has(ctx, 'communication.send');
    return {
      ...(row as EmailThreadRow),
      messages: messages.map((m) => this.message(ctx, m, files, senders)),
      replyAddress: reply ? this.tokens.replyAddress(reply.token) : null,
      can: { send, link: send },
    };
  }

  private message(
    ctx: AccessContext,
    m: EmailMessage & { attachments: { fileId: string }[] },
    files: Map<
      string,
      { id: string; filename: string; mimeType: string; sizeBytes: number; scanStatus: string }
    >,
    senders: Map<string, MemberRef>,
  ): EmailMessageDto {
    const mine = m.sentBy === ctx.memberId;
    return {
      id: m.id,
      direction: m.direction,
      status: m.status,
      source: m.source,
      from: { address: m.fromAddress, name: m.fromName },
      to: addresses(m.to),
      cc: addresses(m.cc),
      bcc: mine ? addresses(m.bcc) : [],
      subject: m.subject,
      bodyHtml: m.bodyHtml,
      bodyText: m.bodyText,
      bodyDoc: (m.bodyDoc as RichTextNode | null) ?? null,
      errorDetail: m.errorDetail,
      scheduledAt: iso(m.scheduledAt),
      sentAt: iso(m.sentAt),
      receivedAt: iso(m.receivedAt),
      at: (m.sentAt ?? m.receivedAt ?? m.scheduledAt ?? m.createdAt).toISOString(),
      sentBy: m.sentBy ? (senders.get(m.sentBy) ?? null) : null,
      tracking: m.trackingEnabled
        ? {
            openCount: m.openCount,
            firstOpenedAt: iso(m.firstOpenedAt),
            clickCount: m.clickCount,
          }
        : null,
      followUpAt: iso(m.followUpAt),
      attachments: m.attachments.flatMap((a) => {
        const f = files.get(a.fileId);
        return f ? [f] : [];
      }),
      can: { cancel: mine && m.status === 'scheduled' },
    };
  }
}
