import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { DomainEventType, type RichTextNode } from '@crm/contracts';
import type { EmailMessage, File } from '@crm/db';
import { translate } from '@crm/i18n';
import { localDate, newId, startOfDay, type Clock } from '@crm/shared';
import type { Job } from 'bullmq';
import { CLOCK } from '../../core/clock/clock';
import { ENV } from '../../core/config/config.module';
import type { Env } from '../../core/config/env';
import { requestContext } from '../../core/context/request-context';
import { onCommit, type Tx } from '../../core/db/prisma.service';
import { SystemDb } from '../../core/db/system-db';
import { TenantDb } from '../../core/db/tenant-db';
import { COMMERCIAL_MAIL, type CommercialMailProvider } from '../../core/mail/mail';
import { Outbox } from '../../core/outbox/outbox';
import { JobRegistry } from '../../core/queue/job-registry';
import { QueueName } from '../../core/queue/queues';
import { Scheduler } from '../../core/queue/scheduler';
import { plannedTimes } from '../activities/activity-times';
import { ActivityWriter } from '../activities/activity-writer';
import { OBJECT_STORAGE, type ObjectStorage } from '../collaboration/storage';
import { Notifier } from '../notifications/notifier';
import { PreferencesService } from '../settings/preferences.service';
import { EmailAccess } from './email-access';
import { emailDocument, richTextToHtml } from './email-html';
import { EmailQueue, FOLLOW_UP_JOB, SEND_JOB, type MessageJob } from './email-queue';
import { addresses, EmailReader } from './email-reader';
import { EmailRecords } from './email-records';
import { EmailsService } from './emails.service';
import { MailboxSender, MailboxUnavailable } from './mailbox/mailbox-sender';

const SWEEP_JOB = 'communication.sweep';
/** Espera de adjuntos (PDF de la propuesta, análisis antivirus) antes de dar el envío por fallido. */
const MAX_WAIT_MS = 15 * 60 * 1000;
const WAIT_STEP_MS = 10_000;
/** Lo que puede tardar un envío (lectura de adjuntos y SMTP) antes de que otro trabajo lo retome. */
const LEASE_MS = 5 * 60 * 1000;

type Prepared =
  | { kind: 'skip' }
  | { kind: 'wait' }
  | { kind: 'fail'; reason: string }
  | {
      kind: 'send';
      message: EmailMessage;
      files: File[];
      replyToken: string;
      references: string[];
      tracking: boolean;
    };

/**
 * Trabajos de Comunicación: el envío (el redactor sólo lo deja en cola), las tareas de seguimiento
 * sin respuesta y un rescate por minuto de lo que la cola haya perdido.
 */
@Injectable()
export class EmailJobs implements OnModuleInit {
  private readonly logger = new Logger(EmailJobs.name);

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly systemDb: SystemDb,
    private readonly jobs: JobRegistry,
    private readonly scheduler: Scheduler,
    private readonly queue: EmailQueue,
    private readonly access: EmailAccess,
    private readonly reader: EmailReader,
    private readonly records: EmailRecords,
    private readonly emails: EmailsService,
    private readonly writer: ActivityWriter,
    private readonly preferences: PreferencesService,
    private readonly notifier: Notifier,
    private readonly outbox: Outbox,
    private readonly mailbox: MailboxSender,
    @Inject(COMMERCIAL_MAIL) private readonly mail: CommercialMailProvider,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(ENV) private readonly env: Env,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    this.notifier.registerEmails(async (tx, ctx, ids) => {
      if (!this.access.has(ctx, 'communication.view')) return new Map();
      const rows = await tx.emailThread.findMany({
        where: { AND: [this.access.where(ctx), { id: { in: ids } }] },
        select: { id: true, subject: true },
      });
      return new Map(rows.map((r) => [r.id, { kind: 'email' as const, ...r }]));
    });
    this.jobs.register(QueueName.email, SEND_JOB, (job: Job) => this.send(job));
    this.jobs.register(QueueName.scheduled, FOLLOW_UP_JOB, (job: Job) => this.followUp(job));
    this.scheduler.register({
      id: 'communication-sweep',
      queue: QueueName.scheduled,
      jobName: SWEEP_JOB,
      everyMs: 60_000,
    });
    this.jobs.register(QueueName.scheduled, SWEEP_JOB, () => this.sweep());
  }

  // ── Envío ────────────────────────────────────────────────────
  private send(job: Job): Promise<unknown> {
    const data = job.data as MessageJob;
    const { organizationId, messageId } = data;
    return requestContext.run(
      { requestId: `job:${job.id}`, actorType: 'system', organizationId },
      async () => {
        const run = <T>(fn: (tx: Tx) => Promise<T>) =>
          this.tenantDb.run(fn, { organizationId, timeoutMs: 20_000 });
        const prepared = await run((tx) => this.prepare(tx, messageId));
        if (prepared.kind === 'skip') return { skipped: true };
        if (prepared.kind === 'wait') {
          await this.queue.send(data, WAIT_STEP_MS, `w${this.clock.now().getTime()}`);
          return { waiting: true };
        }
        if (prepared.kind === 'fail') {
          await run((tx) => this.fail(tx, messageId, prepared.reason));
          return { failed: prepared.reason };
        }

        const { message: m } = prepared;
        let providerMessageId: string | null = null;
        try {
          const attachments = await Promise.all(
            prepared.files.map(async (f) => ({
              filename: f.filename,
              contentType: f.mimeType,
              content: await this.buffer(f.storageKey),
            })),
          );
          const content = {
            from: { address: m.fromAddress, name: m.fromName },
            to: addresses(m.to),
            cc: addresses(m.cc),
            bcc: addresses(m.bcc),
            subject: m.subject,
            text: m.bodyText,
            html: this.html(m, prepared.tracking),
            references: prepared.references,
            attachments,
          };
          // E15: desde el buzón conectado; las respuestas llegan a ese buzón y se sincronizan.
          ({ providerMessageId } = m.mailboxConnectionId
            ? await this.mailbox.send(organizationId, m, content)
            : await this.mail.send({
                ...content,
                replyTo: this.reader.tokens.replyAddress(prepared.replyToken),
                envelopeFrom: this.reader.tokens.bounceAddress(m.id),
                messageId: m.messageIdHeader,
                inReplyTo: m.inReplyTo,
              }));
        } catch (error) {
          // Sin buzón disponible no tiene sentido reintentar: falla y se avisa para reconectar.
          // Si no, se reintenta con espera creciente; agotados los intentos, falla y se avisa.
          if (
            !(error instanceof MailboxUnavailable) &&
            job.attemptsMade + 1 < (job.opts.attempts ?? 1)
          ) {
            await run((tx) =>
              tx.emailMessage.update({ where: { id: messageId }, data: { sendLeaseUntil: null } }),
            );
            throw error;
          }
          const reason = error instanceof Error ? error.message : String(error);
          this.logger.warn({ messageId, err: error }, 'No se pudo enviar el correo');
          await run((tx) => this.fail(tx, messageId, reason));
          return { failed: true };
        }
        await run((tx) => this.sent(tx, m, providerMessageId));
        return { sent: true };
      },
    );
  }

  private async prepare(tx: Tx, messageId: string): Promise<Prepared> {
    const now = this.clock.now();
    await tx.$queryRaw`SELECT id FROM email_message WHERE id = ${messageId}::uuid FOR UPDATE`;
    const m = await tx.emailMessage.findFirst({
      where: { id: messageId },
      include: { attachments: true },
    });
    if (!m || (m.status !== 'queued' && m.status !== 'scheduled')) return { kind: 'skip' };
    // Un rescate temprano no adelanta lo programado: el trabajo con demora lo enviará.
    if (m.status === 'scheduled' && (m.scheduledAt as Date).getTime() > now.getTime() + 5_000) {
      return { kind: 'skip' };
    }
    // Otro trabajo lo está enviando (un rescate no debe duplicarlo).
    if (m.sendLeaseUntil && m.sendLeaseUntil > now) return { kind: 'skip' };
    const since = (m.scheduledAt ?? m.createdAt).getTime();
    const waited = now.getTime() - since;
    // La espera también toma el mensaje (hasta el próximo intento) para que el rescate no la duplique.
    const wait = async (): Promise<Prepared> => {
      if (waited > MAX_WAIT_MS) return { kind: 'fail', reason: 'attachment' };
      await tx.emailMessage.update({
        where: { id: m.id },
        data: { sendLeaseUntil: new Date(now.getTime() + WAIT_STEP_MS - 1_000) },
      });
      return { kind: 'wait' };
    };

    const fileIds = m.attachments.map((a) => a.fileId);
    if (m.proposalVersionId) {
      const v = await tx.proposalVersion.findFirst({
        where: { id: m.proposalVersionId },
        select: { pdfFileId: true },
      });
      if (!v?.pdfFileId) {
        return waited > MAX_WAIT_MS ? { kind: 'fail', reason: 'proposal_pdf' } : wait();
      }
      if (!fileIds.includes(v.pdfFileId)) {
        await tx.emailAttachment.create({
          data: {
            id: newId(),
            organizationId: m.organizationId,
            messageId: m.id,
            fileId: v.pdfFileId,
          },
        });
        fileIds.push(v.pdfFileId);
      }
    }
    const files = fileIds.length ? await tx.file.findMany({ where: { id: { in: fileIds } } }) : [];
    if (
      files.length !== fileIds.length ||
      files.some((f) => f.deletedAt || f.scanStatus === 'infected' || f.scanStatus === 'failed')
    ) {
      return { kind: 'fail', reason: 'attachment' };
    }
    if (files.some((f) => f.scanStatus !== 'clean')) return wait();
    await tx.emailMessage.update({
      where: { id: m.id },
      data: { status: 'queued', sendLeaseUntil: new Date(now.getTime() + LEASE_MS) },
    });
    const settings = await tx.orgSettings.findFirstOrThrow({
      select: { emailTrackingEnabled: true },
    });
    const previous = await tx.emailMessage.findMany({
      where: { threadId: m.threadId, id: { not: m.id }, createdAt: { lte: m.createdAt } },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      select: { messageIdHeader: true },
      take: 20,
    });
    return {
      kind: 'send',
      message: m,
      files,
      replyToken: await this.emails.replyToken(tx, m.threadId),
      references: previous.map((p) => p.messageIdHeader).reverse(),
      // Si la organización lo apagó después de redactar, no se agrega.
      tracking: m.trackingEnabled && settings.emailTrackingEnabled,
    };
  }

  /** HTML final: con enlaces y píxel de seguimiento si corresponde (D15). */
  private html(m: EmailMessage, tracking: boolean): string {
    const doc = m.bodyDoc as RichTextNode | null;
    if (!doc) return emailDocument(m.bodyHtml ?? '');
    if (!tracking) return emailDocument(richTextToHtml(doc));
    const base = this.env.WEB_BASE_URL.replace(/\/$/, '');
    const token = this.reader.tokens.trackingToken(m.id);
    const link = (url: string) =>
      `${base}/t/c/${token}?u=${encodeURIComponent(url)}&s=${this.reader.tokens.clickSignature(m.id, url)}`;
    return emailDocument(richTextToHtml(doc, { link }), `${base}/t/o/${token}`);
  }

  private async buffer(key: string): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of await this.storage.read(key)) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks);
  }

  private async sent(tx: Tx, m: EmailMessage, providerMessageId: string | null): Promise<void> {
    const now = this.clock.now();
    const updated = await tx.emailMessage.update({
      where: { id: m.id },
      data: {
        status: 'sent',
        sentAt: now,
        providerMessageId,
        errorDetail: null,
        sendLeaseUntil: null,
      },
    });
    const thread = await tx.emailThread.update({
      where: { id: m.threadId },
      data: { lastMessageAt: now },
    });
    await this.records.syncActivity(tx, thread, updated);
    await this.outbox.record(tx, {
      eventType: DomainEventType.emailSent,
      entityType: 'email_message',
      entityId: m.id,
      payload: { threadId: m.threadId, templateId: m.templateId, proposalId: m.proposalId },
    });
    if (updated.followUpAt) {
      const job = { organizationId: m.organizationId, messageId: m.id };
      const at = updated.followUpAt;
      onCommit(() => {
        this.queue.followUp(job, at, now).catch(() => undefined);
      });
    }
  }

  /** Fallido o rebotado: queda visible en el hilo y se avisa a quien lo envió. */
  async fail(
    tx: Tx,
    messageId: string,
    reason: string,
    status: 'failed' | 'bounced' = 'failed',
  ): Promise<void> {
    const m = await tx.emailMessage.findFirst({ where: { id: messageId } });
    if (!m || m.direction !== 'outbound') return;
    const updated = await tx.emailMessage.update({
      where: { id: m.id },
      data: {
        status,
        errorDetail: reason.slice(0, 1000),
        followUpAt: null,
        sendLeaseUntil: null,
      },
    });
    const thread = await tx.emailThread.findUniqueOrThrow({ where: { id: m.threadId } });
    // Un rebote deja de contar como interacción.
    await this.records.syncActivity(tx, thread, updated);
    await this.outbox.record(tx, {
      eventType: DomainEventType.emailFailed,
      entityType: 'email_message',
      entityId: m.id,
      payload: { threadId: m.threadId, status },
    });
    if (m.sentBy) {
      await this.notifier.notify(tx, {
        type: 'email_failed',
        titleKey: status === 'bounced' ? 'email_bounced' : 'email_failed',
        recipientId: m.sentBy,
        emailThreadId: m.threadId,
        params: { subject: m.subject },
        dedupeKey: `email_failed:${m.id}:${status}`,
      });
    }
  }

  // ── Seguimiento sin respuesta ────────────────────────────────
  private followUp(job: Job): Promise<unknown> {
    const { organizationId, messageId } = job.data as MessageJob;
    return requestContext.run(
      { requestId: `job:${job.id}`, actorType: 'system', organizationId },
      () =>
        this.tenantDb.run((tx) => this.createFollowUp(tx, messageId), {
          organizationId,
          timeoutMs: 20_000,
        }),
    );
  }

  private async createFollowUp(tx: Tx, messageId: string): Promise<{ created: boolean }> {
    const now = this.clock.now();
    await tx.$queryRaw`SELECT id FROM email_message WHERE id = ${messageId}::uuid FOR UPDATE`;
    const m = await tx.emailMessage.findFirst({ where: { id: messageId } });
    if (!m?.followUpAt || m.followUpAt.getTime() > now.getTime() + 5_000) {
      return { created: false };
    }
    await tx.emailMessage.update({ where: { id: m.id }, data: { followUpAt: null } });
    if (m.status !== 'sent' || !m.sentBy || !m.sentAt) return { created: false };
    const replied = await tx.emailMessage.count({
      where: { threadId: m.threadId, direction: 'inbound', receivedAt: { gte: m.sentAt } },
    });
    if (replied > 0) return { created: false };
    const owner = await tx.member.findFirst({ where: { id: m.sentBy, status: 'active' } });
    if (!owner) return { created: false };

    const thread = await tx.emailThread.findUniqueOrThrow({ where: { id: m.threadId } });
    const links = await this.records.linksOf(tx, thread.id);
    const { locale, timezone } = await this.preferences.effective(tx, owner.id);
    const spec = {
      type: 'task' as const,
      subject: translate(locale, 'activities.emailFollowUpSubject', { subject: m.subject }).slice(
        0,
        200,
      ),
      description: null,
      categoryId: null,
      priority: 'normal' as const,
      direction: null,
      location: null,
      ownerId: owner.id,
      assignedBy: null,
      teamId: thread.teamId,
      allDay: true,
      timezone,
      durationMinutes: null,
      customerIds: links.partyIds,
      leadIds: links.leadIds,
      opportunityIds: links.opportunityIds,
      participants: [],
      reminders: [],
    };
    const at = startOfDay(localDate(now, timezone), timezone);
    const activity = await this.writer.insert(tx, spec, plannedTimes({ ...spec, at }), {
      createdBy: null,
      source: 'system',
    });
    await this.writer.sync(tx, activity);
    await this.outbox.record(tx, {
      eventType: DomainEventType.activityCreated,
      entityType: 'activity',
      entityId: activity.id,
      payload: { type: 'task', status: 'planned', participants: [] },
    });
    return { created: true };
  }

  // ── Rescate ──────────────────────────────────────────────────
  private async sweep(): Promise<Record<string, number>> {
    const now = this.clock.now();
    const stamp = `s${Math.floor(now.getTime() / 60_000)}`;
    const result = { sends: 0, followUps: 0 };
    for (const organizationId of await this.systemDb.organizationsWithEmailWork('sends', now)) {
      const due = await this.tenantDb.run(
        (tx) =>
          tx.emailMessage.findMany({
            where: {
              OR: [
                { status: 'queued', createdAt: { lt: new Date(now.getTime() - 120_000) } },
                { status: 'scheduled', scheduledAt: { lte: now } },
              ],
              // Sin trabajo que lo tenga: el lease venció hace más de un minuto.
              AND: [
                {
                  OR: [
                    { sendLeaseUntil: null },
                    { sendLeaseUntil: { lt: new Date(now.getTime() - 60_000) } },
                  ],
                },
              ],
            },
            select: { id: true },
            take: 500,
          }),
        { organizationId },
      );
      for (const m of due) await this.queue.send({ organizationId, messageId: m.id }, 0, stamp);
      result.sends += due.length;
    }
    for (const organizationId of await this.systemDb.organizationsWithEmailWork(
      'follow_ups',
      now,
    )) {
      const due = await this.tenantDb.run(
        (tx) =>
          tx.emailMessage.findMany({
            where: { followUpAt: { lte: now } },
            select: { id: true, followUpAt: true },
            take: 500,
          }),
        { organizationId },
      );
      for (const m of due) {
        await this.queue.followUp({ organizationId, messageId: m.id }, now, now);
      }
      result.followUps += due.length;
    }
    return result;
  }
}
