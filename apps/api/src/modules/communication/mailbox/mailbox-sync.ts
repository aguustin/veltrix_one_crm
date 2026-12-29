import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { MailboxConnection } from '@crm/db';
import type { Clock } from '@crm/shared';
import type { Job } from 'bullmq';
import type { Redis } from 'ioredis';
import { simpleParser } from 'mailparser';
import { CLOCK } from '../../../core/clock/clock';
import { requestContext } from '../../../core/context/request-context';
import type { Tx } from '../../../core/db/prisma.service';
import { SystemDb } from '../../../core/db/system-db';
import { TenantDb } from '../../../core/db/tenant-db';
import { JobRegistry } from '../../../core/queue/job-registry';
import { QueueService } from '../../../core/queue/queue.service';
import { jobId, QueueName } from '../../../core/queue/queues';
import { Scheduler } from '../../../core/queue/scheduler';
import { REDIS } from '../../../core/redis/redis.module';
import { EmailReader } from '../email-reader';
import { EmailRecords } from '../email-records';
import { InboundService } from '../inbound.service';
import { CRM_MESSAGE_HEADER } from './mailbox-sender';
import { MailboxService } from './mailbox.service';
import {
  MailboxAuthError,
  MailboxCursorExpired,
  type MailboxAdapter,
  type MailboxHeaders,
  type MailboxTokens,
} from './provider';

const SWEEP_JOB = 'mailbox.sweep';
const SYNC_JOB = 'mailbox.sync';
const EVERY_MS = 2 * 60_000;
/** Páginas por trabajo: con más, sigue otro trabajo enseguida. */
const PAGES_PER_JOB = 5;
const MAX_RAW_BYTES = 30 * 1024 * 1024;
const LOCK_S = 5 * 60;

interface SyncJob {
  organizationId: string;
  connectionId: string;
}

export type Decision = 'record' | 'duplicate' | 'internal' | 'excluded' | 'unknown';

/** `ana@x.com` excluye esa dirección; `@x.com`, todo el dominio. */
export const isExcluded = (address: string, exclusions: readonly string[]): boolean =>
  exclusions.some((e) => (e.startsWith('@') ? address.endsWith(e) : address === e));

/**
 * Sincronización de buzones (E15). Qué se registra (decidido el 2026-12-29): sólo mensajes con
 * algún contacto conocido de la organización o que siguen un hilo del CRM. No se registran los
 * internos ni los que incluyen una dirección o un dominio excluido. La decisión se toma con las
 * cabeceras: el cuerpo de lo que no se registra nunca se baja.
 */
@Injectable()
export class MailboxSync implements OnModuleInit {
  private readonly logger = new Logger(MailboxSync.name);

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly systemDb: SystemDb,
    private readonly jobs: JobRegistry,
    private readonly queues: QueueService,
    private readonly scheduler: Scheduler,
    private readonly mailbox: MailboxService,
    private readonly inbound: InboundService,
    private readonly records: EmailRecords,
    private readonly reader: EmailReader,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    this.scheduler.register({
      id: 'mailbox-sweep',
      queue: QueueName.maintenance,
      jobName: SWEEP_JOB,
      everyMs: EVERY_MS,
    });
    this.jobs.register(QueueName.maintenance, SWEEP_JOB, () => this.sweep());
    this.jobs.register(QueueName.mailbox, SYNC_JOB, (job: Job) => {
      const { organizationId, connectionId } = job.data as SyncJob;
      return requestContext.run(
        { requestId: `job:${job.id}`, actorType: 'system', organizationId },
        () => this.sync(organizationId, connectionId),
      );
    });
  }

  private async sweep(): Promise<{ queued: number }> {
    let queued = 0;
    const bucket = String(Math.floor(this.clock.now().getTime() / EVERY_MS));
    const orgs = (await this.systemDb.listOrganizations()).filter((o) => o.status === 'active');
    for (const o of orgs) {
      const ids = await requestContext.run(
        { requestId: `job:${SWEEP_JOB}`, actorType: 'system', organizationId: o.id },
        () =>
          this.tenantDb.run(
            async (tx) =>
              (await this.mailbox.providers(tx)).length === 0
                ? []
                : tx.mailboxConnection.findMany({
                    where: { status: 'active' },
                    select: { id: true },
                  }),
            { organizationId: o.id },
          ),
      );
      for (const { id } of ids) {
        await this.enqueue(o.id, id, bucket, 0);
        queued++;
      }
    }
    return { queued };
  }

  private enqueue(organizationId: string, connectionId: string, suffix: string, delay: number) {
    return this.queues
      .get(QueueName.mailbox)
      .add(SYNC_JOB, { organizationId, connectionId } satisfies SyncJob, {
        jobId: jobId('mailbox', connectionId, suffix),
        delay,
        removeOnComplete: true,
        removeOnFail: 100,
      });
  }

  /** Una vuelta de un buzón. Un solo trabajo por buzón a la vez. */
  async sync(organizationId: string, connectionId: string): Promise<Record<string, number>> {
    const lock = `crm:mailbox:lock:${connectionId}`;
    if ((await this.redis.set(lock, '1', 'EX', LOCK_S, 'NX')) !== 'OK') return { locked: 1 };
    const counts: Record<string, number> = {};
    try {
      const run = <T>(fn: (tx: Tx) => Promise<T>) => this.tenantDb.run(fn, { organizationId });
      const loaded = await run(async (tx) => {
        const row = await tx.mailboxConnection.findFirst({ where: { id: connectionId } });
        if (!row || row.status !== 'active') return null;
        const member = await tx.member.findFirst({
          where: { id: row.memberId },
          select: { status: true },
        });
        // Quien deja la organización deja de sincronizar: se borra la conexión y sus tokens.
        if (member?.status !== 'active') {
          await this.mailbox.remove(tx, row, 'deactivated');
          return null;
        }
        if ((await this.mailbox.providers(tx)).length === 0) return null;
        const members = await tx.member.findMany({ select: { email: true } });
        return { row, internal: new Set(members.map((m) => m.email.toLowerCase())) };
      });
      const adapter = loaded && this.mailbox.adapter(loaded.row.provider);
      if (!loaded || !adapter) return { skipped: 1 };
      const { row, internal } = loaded;

      let tokens: MailboxTokens;
      try {
        tokens = await this.mailbox.tokens(organizationId, row);
      } catch (error) {
        if (error instanceof MailboxAuthError) return { reauth: 1 };
        throw error;
      }

      let cursor = row.syncCursor as unknown;
      let since = row.syncedFrom;
      let more = false;
      for (let page = 0; page < PAGES_PER_JOB; page++) {
        let result;
        try {
          result = await adapter.changes(tokens, row.address, cursor, since);
        } catch (error) {
          if (!(error instanceof MailboxCursorExpired)) throw error;
          // Se recorre de nuevo desde la última vuelta; lo ya registrado se reconoce por Message-ID.
          cursor = null;
          since = new Date(
            Math.max(
              row.syncedFrom.getTime(),
              (row.lastSyncedAt ?? row.syncedFrom).getTime() - 86_400_000,
            ),
          );
          result = await adapter.changes(tokens, row.address, cursor, since);
        }
        for (const h of result.messages) {
          const d = await this.handle(organizationId, row, adapter, tokens, h, internal);
          counts[d] = (counts[d] ?? 0) + 1;
        }
        cursor = result.cursor;
        more = result.more;
        await run((tx) =>
          tx.mailboxConnection.update({
            where: { id: row.id },
            data: {
              syncCursor: cursor as object,
              lastSyncedAt: this.clock.now(),
              lastError: null,
            },
          }),
        );
        if (!more) break;
      }
      if (more) await this.enqueue(organizationId, row.id, `c${this.clock.now().getTime()}`, 1_000);
      return counts;
    } catch (error) {
      if (error instanceof MailboxAuthError) {
        await this.mailbox.needsReconnect(organizationId, connectionId);
        return { reauth: 1 };
      }
      this.logger.warn({ err: error, connectionId }, 'No se pudo sincronizar el buzón');
      await this.tenantDb.run(
        (tx) =>
          tx.mailboxConnection.updateMany({
            where: { id: connectionId },
            data: { lastError: (error instanceof Error ? error.message : 'error').slice(0, 500) },
          }),
        { organizationId },
      );
      return { failed: 1 };
    } finally {
      await this.redis.del(lock);
    }
  }

  private async handle(
    organizationId: string,
    row: MailboxConnection,
    adapter: MailboxAdapter,
    tokens: MailboxTokens,
    h: MailboxHeaders,
    internal: Set<string>,
  ): Promise<string> {
    const decision = await this.tenantDb.run((tx) => this.decide(tx, row, h, internal), {
      organizationId,
    });
    if (decision !== 'record') return decision;
    const raw = await adapter.raw(tokens, h.id);
    if (raw.length > MAX_RAW_BYTES) return 'too_large';
    const parsed = await simpleParser(raw, { skipImageLinks: true, skipTextToHtml: true });
    const crmId = parsed.headers.get(CRM_MESSAGE_HEADER.toLowerCase());
    return this.tenantDb.run(
      async (tx) => {
        // Lo que envió el CRM desde este buzón vuelve desde Enviados: se completa, no se duplica.
        if (h.outbound && typeof crmId === 'string') {
          const sent = await tx.emailMessage.findFirst({
            where: { id: crmId.trim(), mailboxConnectionId: row.id, direction: 'outbound' },
            select: { id: true, messageIdHeader: true },
          });
          if (sent) {
            const realId = h.messageId;
            const taken =
              realId && realId !== sent.messageIdHeader
                ? await tx.emailMessage.findFirst({ where: { messageIdHeader: realId } })
                : null;
            await tx.emailMessage.update({
              where: { id: sent.id },
              data: {
                providerMessageId: h.id,
                ...(realId && !taken ? { messageIdHeader: realId } : {}),
              },
            });
            return 'reconciled';
          }
        }
        return this.inbound.recordMailbox(
          tx,
          {
            memberId: row.memberId,
            mailboxAddress: row.address,
            outbound: h.outbound,
            source: row.provider === 'microsoft' ? 'outlook' : 'gmail',
          },
          parsed,
          raw,
        );
      },
      { organizationId, timeoutMs: 30_000 },
    );
  }

  /** Si un mensaje se registra, sólo con sus cabeceras. */
  async decide(
    tx: Tx,
    row: Pick<MailboxConnection, 'address' | 'exclusions'>,
    h: MailboxHeaders,
    internal: Set<string>,
  ): Promise<Decision> {
    if (h.messageId) {
      const seen = await tx.emailMessage.findFirst({
        where: { messageIdHeader: h.messageId },
        select: { id: true },
      });
      if (seen) return 'duplicate';
    }
    const own = row.address.toLowerCase();
    const external = [
      ...new Set(
        [h.from, ...h.to, ...h.cc]
          .filter((a): a is string => !!a)
          .map((a) => a.toLowerCase())
          .filter((a) => a !== own && !internal.has(a) && !this.reader.isOwn(a)),
      ),
    ];
    if (external.length === 0) return 'internal';
    if (external.some((a) => isExcluded(a, row.exclusions))) return 'excluded';
    const refs = [h.inReplyTo, ...h.references].filter((r): r is string => !!r);
    if (refs.length) {
      const parent = await tx.emailMessage.findFirst({
        where: { messageIdHeader: { in: refs } },
        select: { id: true },
      });
      if (parent) return 'record';
    }
    const matched = await this.records.matchAddresses(tx, external);
    return matched.partyIds.length || matched.leadIds.length ? 'record' : 'unknown';
  }
}
