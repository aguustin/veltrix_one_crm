import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { DomainEventType, fileType, WHATSAPP_OPT_OUT_WORDS } from '@crm/contracts';
import type { WhatsAppConversation, WhatsAppNumber } from '@crm/db';
import { newId, type Clock } from '@crm/shared';
import { UnrecoverableError, type Job } from 'bullmq';
import { CLOCK } from '../../../core/clock/clock';
import { requestContext } from '../../../core/context/request-context';
import { currentOrganizationId, onCommit, type Tx } from '../../../core/db/prisma.service';
import { SystemDb } from '../../../core/db/system-db';
import { TenantDb } from '../../../core/db/tenant-db';
import { Outbox } from '../../../core/outbox/outbox';
import { JobRegistry } from '../../../core/queue/job-registry';
import { QueueService } from '../../../core/queue/queue.service';
import { jobId, QueueName } from '../../../core/queue/queues';
import { AuditService } from '../../audit/audit.service';
import { OBJECT_STORAGE, type ObjectStorage } from '../../collaboration/storage';
import { Notifier } from '../../notifications/notifier';
import { EmailRecords } from '../email-records';
import { WhatsAppApiError } from './cloud-api';
import { SEND_JOB, WhatsAppService } from './whatsapp.service';

const INBOUND_JOB = 'whatsapp.inbound';
const MEDIA_JOB = 'whatsapp.media';
const MAX_MEDIA_BYTES = 16 * 1024 * 1024;
const STATUS_RANK: Record<string, number> = { queued: 0, sent: 1, delivered: 2, read: 3 };
const MEDIA_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
};

// ── Forma de los webhooks de Meta (sólo lo que se usa) ───────────
interface MetaMedia {
  id?: string;
  mime_type?: string;
  filename?: string;
  caption?: string;
}
interface MetaMessage {
  from: string;
  id: string;
  timestamp?: string;
  type: string;
  text?: { body?: string };
  button?: { text?: string };
  interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } };
  location?: { latitude?: number; longitude?: number; name?: string; address?: string };
  image?: MetaMedia;
  document?: MetaMedia;
  audio?: MetaMedia;
  video?: MetaMedia;
  sticker?: MetaMedia;
}
interface MetaStatus {
  id: string;
  status: string;
  timestamp?: string;
  errors?: { code?: number; title?: string; message?: string; error_data?: { details?: string } }[];
}
interface MetaValue {
  metadata?: { phone_number_id?: string };
  contacts?: { wa_id?: string; profile?: { name?: string } }[];
  messages?: MetaMessage[];
  statuses?: MetaStatus[];
}
interface MetaWebhook {
  object?: string;
  entry?: { changes?: { field?: string; value?: MetaValue }[] }[];
}

/** Texto sin mayúsculas, acentos ni signos, para reconocer las palabras de baja. */
const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const OPT_OUT = new Set(WHATSAPP_OPT_OUT_WORDS.map(plain));

const at = (ts: string | undefined, fallback: Date) => {
  const n = Number(ts);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000) : fallback;
};

/**
 * Lo que llega de Meta (D35): mensajes y estados. El webhook sólo verifica la firma y encola; acá se
 * resuelve la organización por el `phone_number_id` y todo lo demás ocurre dentro de ella (RLS).
 */
@Injectable()
export class WhatsAppInbound implements OnModuleInit {
  private readonly logger = new Logger(WhatsAppInbound.name);

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly systemDb: SystemDb,
    private readonly jobs: JobRegistry,
    private readonly queues: QueueService,
    private readonly service: WhatsAppService,
    private readonly records: EmailRecords,
    private readonly notifier: Notifier,
    private readonly outbox: Outbox,
    private readonly audit: AuditService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    this.jobs.register(QueueName.whatsapp, INBOUND_JOB, (job: Job) => this.inbound(job));
    this.jobs.register(QueueName.whatsapp, SEND_JOB, (job: Job) => this.send(job));
    this.jobs.register(QueueName.whatsapp, MEDIA_JOB, (job: Job) => this.media(job));
  }

  /** Webhook ya verificado: se encola una vez por cuerpo (Meta reintenta si no respondemos 200). */
  async accept(raw: Buffer): Promise<void> {
    let body: MetaWebhook;
    try {
      body = JSON.parse(raw.toString('utf8')) as MetaWebhook;
    } catch {
      return;
    }
    if (body.object !== 'whatsapp_business_account') return;
    await this.queues.get(QueueName.whatsapp).add(INBOUND_JOB, body, {
      jobId: jobId('wa-in', createHash('sha256').update(raw).digest('hex')),
      attempts: 5,
      backoff: { type: 'exponential', delay: 5_000 },
      removeOnComplete: { age: 24 * 3600 },
      removeOnFail: 500,
    });
  }

  // ── Recepción ────────────────────────────────────────────────
  private async inbound(job: Job): Promise<unknown> {
    const body = job.data as MetaWebhook;
    let handled = 0;
    for (const entry of body.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const value = change.value;
        const phoneNumberId = value?.metadata?.phone_number_id;
        if (change.field !== 'messages' || !value || !phoneNumberId) continue;
        const organizationId = await this.systemDb.resolveWhatsAppOrganization(phoneNumberId);
        if (!organizationId) {
          this.logger.warn({ phoneNumberId }, 'WhatsApp para un número desconocido');
          continue;
        }
        await requestContext.run(
          { requestId: `whatsapp:${job.id}`, actorType: 'system', organizationId },
          () =>
            this.tenantDb.run(
              async (tx) => {
                const number = await tx.whatsAppNumber.findFirst({ where: { phoneNumberId } });
                if (!number) return;
                for (const m of value.messages ?? []) {
                  const name = value.contacts?.find((c) => c.wa_id === m.from)?.profile?.name;
                  handled += await this.message(tx, number, m, name ?? null);
                }
                for (const s of value.statuses ?? []) handled += await this.status(tx, s);
              },
              { organizationId, timeoutMs: 30_000 },
            ),
        );
      }
    }
    return { handled };
  }

  private async message(
    tx: Tx,
    number: WhatsAppNumber,
    m: MetaMessage,
    profileName: string | null,
  ): Promise<number> {
    if (!m.id || !/^\d{8,15}$/.test(m.from ?? '')) return 0;
    if (await tx.whatsAppMessage.findFirst({ where: { providerMessageId: m.id } })) return 0;
    const now = this.clock.now();
    const receivedAt = at(m.timestamp, now);
    const phone = `+${m.from}`;
    const c = await this.conversation(tx, number, phone);

    const media = m.image ?? m.document ?? m.audio ?? m.video ?? m.sticker;
    const kind = ['text', 'image', 'document', 'audio', 'video', 'sticker', 'location'].includes(
      m.type,
    )
      ? m.type
      : m.type === 'button' || m.type === 'interactive'
        ? 'text'
        : 'other';
    const body = (
      m.text?.body ??
      m.button?.text ??
      m.interactive?.button_reply?.title ??
      m.interactive?.list_reply?.title ??
      media?.caption ??
      (m.location
        ? [m.location.name, m.location.address, `${m.location.latitude},${m.location.longitude}`]
            .filter(Boolean)
            .join(' · ')
        : '')
    ).slice(0, 10_000);

    const message = await tx.whatsAppMessage.create({
      data: {
        id: newId(),
        organizationId: currentOrganizationId(),
        conversationId: c.id,
        direction: 'inbound',
        providerMessageId: m.id,
        type: kind,
        body,
        status: 'received',
        receivedAt,
      },
    });
    await tx.whatsAppConversation.update({
      where: { id: c.id },
      data: {
        lastMessageAt: receivedAt > c.lastMessageAt ? receivedAt : c.lastMessageAt,
        ...(!c.lastInboundAt || receivedAt > c.lastInboundAt ? { lastInboundAt: receivedAt } : {}),
        lastMessagePreview: (body || `[${kind}]`).slice(0, 200),
        unreadCount: { increment: 1 },
        ...(profileName ? { contactName: profileName.slice(0, 200) } : {}),
      },
    });

    // Imágenes y documentos se guardan como archivos (pasan por el antivirus, D23).
    if (media?.id && (kind === 'image' || kind === 'document' || kind === 'sticker')) {
      const organizationId = currentOrganizationId();
      const data = {
        organizationId,
        messageId: message.id,
        mediaId: media.id,
        filename: media.filename ?? null,
      };
      onCommit(() => {
        void this.queues
          .get(QueueName.whatsapp)
          .add(MEDIA_JOB, data, {
            jobId: jobId('wa-media', message.id),
            attempts: 4,
            backoff: { type: 'exponential', delay: 10_000 },
            removeOnComplete: true,
            removeOnFail: 100,
          })
          .catch(() => undefined);
      });
    }

    if (kind === 'text' && OPT_OUT.has(plain(body))) await this.optOut(tx, phone, receivedAt);

    // "Sin vincular" no avisa a nadie: lo ve quien tiene alcance de organización en la bandeja.
    if (c.ownerId) {
      await this.notifier.notify(tx, {
        type: 'whatsapp_received',
        titleKey: 'whatsapp_received',
        recipientId: c.ownerId,
        params: { conversationId: c.id, from: profileName ?? c.contactName ?? phone },
        dedupeKey: `whatsapp_received:${message.id}`,
        groupKey: `whatsapp_received:${c.id}`,
      });
    }
    return 1;
  }

  /** La conversación del par número–teléfono; si es nueva, se vincula por coincidencia exacta. */
  private async conversation(
    tx: Tx,
    number: WhatsAppNumber,
    phone: string,
  ): Promise<WhatsAppConversation> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`wa:${number.id}:${phone}`}))`;
    const existing = await tx.whatsAppConversation.findFirst({
      where: { numberId: number.id, contactPhone: phone },
    });
    if (existing) return existing;
    const matched = await this.service.matchPhone(tx, phone);
    const links = await this.records.expand(tx, matched);
    const c = await tx.whatsAppConversation.create({
      data: {
        id: newId(),
        organizationId: currentOrganizationId(),
        numberId: number.id,
        contactPhone: phone,
        ownerId: await this.service.ownerOf(tx, links),
        teamId: await this.records.teamOf(tx, links),
        lastMessageAt: this.clock.now(),
      },
    });
    await this.service.link(tx, c, links);
    return tx.whatsAppConversation.findUniqueOrThrow({ where: { id: c.id } });
  }

  /** "BAJA" y equivalentes: se registra la baja, que impide iniciar con plantilla. */
  private async optOut(tx: Tx, phone: string, receivedAt: Date): Promise<void> {
    const now = this.clock.now();
    const revokedAt = now > receivedAt ? now : new Date(receivedAt.getTime() + 1);
    const before = await tx.whatsAppConsent.findFirst({ where: { phone } });
    if (before?.status === 'revoked') return;
    const data = { status: 'revoked', revokedAt, revokedBy: null, revokeReason: 'keyword' };
    const row = before
      ? await tx.whatsAppConsent.update({
          where: { id: before.id },
          data: { ...data, version: { increment: 1 } },
        })
      : await tx.whatsAppConsent.create({
          data: { id: newId(), organizationId: currentOrganizationId(), phone, ...data },
        });
    await this.audit.record(tx, {
      category: 'data',
      action: 'whatsapp_consent.revoked',
      entityType: 'whatsapp_consent',
      entityId: row.id,
      changes: { status: { from: before?.status ?? null, to: 'revoked' } },
      context: { reason: 'keyword' },
    });
  }

  /** Estados de lo enviado: sólo avanzan (enviado → entregado → leído); el error se guarda. */
  private async status(tx: Tx, s: MetaStatus): Promise<number> {
    const m = await tx.whatsAppMessage.findFirst({
      where: { providerMessageId: s.id, direction: 'outbound' },
    });
    if (!m) return 0;
    const when = at(s.timestamp, this.clock.now());
    if (s.status === 'failed') {
      if ((STATUS_RANK[m.status] ?? 9) > STATUS_RANK.sent!) return 0;
      const e = s.errors?.[0];
      await tx.whatsAppMessage.update({
        where: { id: m.id },
        data: {
          status: 'failed',
          errorDetail: [e?.code, e?.title ?? e?.message, e?.error_data?.details]
            .filter(Boolean)
            .join(' · ')
            .slice(0, 500),
        },
      });
      return 1;
    }
    const rank = STATUS_RANK[s.status];
    const current = STATUS_RANK[m.status];
    if (rank === undefined || current === undefined || rank <= current) return 0;
    await tx.whatsAppMessage.update({
      where: { id: m.id },
      data: {
        status: s.status,
        ...(m.sentAt ? {} : { sentAt: when }),
        ...(rank >= 2 && !m.deliveredAt ? { deliveredAt: when } : {}),
        ...(rank >= 3 ? { readAt: when } : {}),
      },
    });
    return 1;
  }

  // ── Envío ────────────────────────────────────────────────────
  private send(job: Job): Promise<unknown> {
    const { organizationId, messageId } = job.data as { organizationId: string; messageId: string };
    return requestContext.run(
      { requestId: `job:${job.id}`, actorType: 'system', organizationId },
      async () => {
        const run = <T>(fn: (tx: Tx) => Promise<T>) =>
          this.tenantDb.run(fn, { organizationId, timeoutMs: 20_000 });
        const prepared = await run(async (tx) => {
          const m = await tx.whatsAppMessage.findFirst({ where: { id: messageId } });
          if (!m || m.status !== 'queued' || m.providerMessageId) return null;
          const c = await tx.whatsAppConversation.findUniqueOrThrow({
            where: { id: m.conversationId },
          });
          const n = await tx.whatsAppNumber.findUniqueOrThrow({ where: { id: c.numberId } });
          return { m, c, n };
        });
        if (!prepared) return { skipped: true };
        const { m, c, n } = prepared;
        const fail = (detail: string) =>
          run((tx) =>
            tx.whatsAppMessage.update({
              where: { id: m.id },
              data: { status: 'failed', errorDetail: detail.slice(0, 500) },
            }),
          );
        if (n.status !== 'active') {
          await fail('number_disabled');
          return { failed: 'number_disabled' };
        }
        try {
          const token = this.service.box.open(n.tokenCiphertext);
          const sent =
            m.type === 'template'
              ? await this.service.api.sendTemplate(token, n.phoneNumberId, c.contactPhone, {
                  name: m.templateName ?? '',
                  language: m.templateLanguage ?? '',
                  params: (m.templateParams as string[] | null) ?? [],
                })
              : await this.service.api.sendText(token, n.phoneNumberId, c.contactPhone, m.body);
          await run((tx) =>
            tx.whatsAppMessage.update({
              where: { id: m.id },
              data: {
                providerMessageId: sent.providerMessageId,
                status: 'sent',
                sentAt: this.clock.now(),
              },
            }),
          );
          return { sent: true };
        } catch (error) {
          // Los rechazos de Meta (4xx) no mejoran con reintentos; los cortes y 5xx, sí.
          const final =
            error instanceof WhatsAppApiError && error.status >= 400 && error.status < 500;
          if (!final && job.attemptsMade + 1 < (job.opts.attempts ?? 1)) throw error;
          const detail =
            error instanceof WhatsAppApiError
              ? `${error.code ?? error.status} · ${error.message}`
              : 'provider_unreachable';
          await fail(detail);
          if (final) throw new UnrecoverableError(detail);
          throw error;
        }
      },
    );
  }

  // ── Archivos recibidos ───────────────────────────────────────
  private media(job: Job): Promise<unknown> {
    const data = job.data as {
      organizationId: string;
      messageId: string;
      mediaId: string;
      filename: string | null;
    };
    const { organizationId } = data;
    return requestContext.run(
      { requestId: `job:${job.id}`, actorType: 'system', organizationId },
      async () => {
        const run = <T>(fn: (tx: Tx) => Promise<T>) =>
          this.tenantDb.run(fn, { organizationId, timeoutMs: 20_000 });
        const ctx = await run(async (tx) => {
          const m = await tx.whatsAppMessage.findFirst({ where: { id: data.messageId } });
          if (!m || m.fileId) return null;
          const c = await tx.whatsAppConversation.findUniqueOrThrow({
            where: { id: m.conversationId },
          });
          const n = await tx.whatsAppNumber.findUniqueOrThrow({ where: { id: c.numberId } });
          return { m, c, n };
        });
        if (!ctx) return { skipped: true };
        const note = (detail: string) =>
          run((tx) =>
            tx.whatsAppMessage.update({
              where: { id: data.messageId },
              data: { errorDetail: detail },
            }),
          );
        let got;
        try {
          got = await this.service.api.media(
            this.service.box.open(ctx.n.tokenCiphertext),
            data.mediaId,
            MAX_MEDIA_BYTES,
          );
        } catch (error) {
          if (error instanceof WhatsAppApiError && error.status === 404) {
            await note('media_unavailable');
            return { skipped: 'unavailable' };
          }
          throw error;
        }
        if (!got || got.content.length === 0) {
          await note('media_too_large');
          return { skipped: 'too_large' };
        }
        const ext = MEDIA_EXT[got.mimeType.split(';')[0]!.trim()];
        const filename = (
          data.filename && fileType(data.filename)
            ? data.filename
            : ext
              ? `whatsapp-${data.messageId.slice(0, 8)}.${ext}`
              : ''
        )
          .replace(/[\\/\r\n]/g, '_')
          .slice(0, 255);
        const mimeType = filename ? fileType(filename) : undefined;
        if (!mimeType) {
          await note('media_unsupported');
          return { skipped: 'unsupported' };
        }
        const id = newId();
        const storageKey = `${organizationId}/${id}`;
        await this.storage.put(storageKey, got.content, { filename, mimeType });
        await run(async (tx) => {
          await tx.file.create({
            data: {
              id,
              organizationId,
              storageKey,
              filename,
              mimeType,
              sizeBytes: got.content.length,
              scanStatus: 'pending',
              // Sin responsable ("Sin vincular"), figura quien configuró el número.
              uploadedBy: ctx.c.ownerId ?? ctx.n.createdBy,
            },
          });
          await tx.whatsAppMessage.update({ where: { id: data.messageId }, data: { fileId: id } });
          await this.outbox.record(tx, {
            eventType: DomainEventType.fileUploaded,
            entityType: 'file',
            entityId: id,
          });
        });
        return { stored: id };
      },
    );
  }
}
