import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { DomainEventType, type OpportunityTrashItem, type SearchResult } from '@crm/contracts';
import type { Clock } from '@crm/shared';
import type { Job } from 'bullmq';
import { CLOCK } from '../../core/clock/clock';
import { ENV } from '../../core/config/config.module';
import type { Env } from '../../core/config/env';
import { requestContext } from '../../core/context/request-context';
import type { Tx } from '../../core/db/prisma.service';
import { SystemDb } from '../../core/db/system-db';
import { TenantDb } from '../../core/db/tenant-db';
import { ConsumerRegistry } from '../../core/outbox/consumer-registry';
import { JobRegistry } from '../../core/queue/job-registry';
import { QueueService } from '../../core/queue/queue.service';
import { QueueName } from '../../core/queue/queues';
import { Scheduler } from '../../core/queue/scheduler';
import type { AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { LookupsService } from '../customization/lookups.service';
import { SearchService } from '../search/search.service';
import { OpportunitiesService } from './opportunities.service';
import { OpportunityAccess } from './opportunity-access';

const DAY_MS = 24 * 60 * 60 * 1000;
const DAILY_JOB = 'sales.daily';
const DAILY_ORG_JOB = 'sales.daily-org';
const STALL_JOB = 'sales.stalled';
const BATCH = 200;

interface OrgJob {
  organizationId: string;
}

/** Búsqueda, papelera y tareas periódicas de oportunidades. */
@Injectable()
export class SalesJobs implements OnModuleInit {
  private readonly logger = new Logger(SalesJobs.name);

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly systemDb: SystemDb,
    private readonly access: OpportunityAccess,
    private readonly opportunities: OpportunitiesService,
    private readonly lookups: LookupsService,
    private readonly search: SearchService,
    private readonly audit: AuditService,
    private readonly consumers: ConsumerRegistry,
    private readonly jobs: JobRegistry,
    private readonly queues: QueueService,
    private readonly scheduler: Scheduler,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onModuleInit(): void {
    this.search.register({
      entityType: 'opportunity',
      permission: 'opportunities.view',
      hydrate: (tx, ctx, ids) => this.hydrate(tx, ctx, ids),
    });

    // El cliente decide el estado de sus oportunidades en su transacción; aquí se ajusta el índice.
    this.consumers.register({
      name: 'sales.party-changed',
      eventTypes: [
        DomainEventType.partyDeleted,
        DomainEventType.partyRestored,
        DomainEventType.partyMerged,
        DomainEventType.partyMergeReverted,
        DomainEventType.partyUpdated,
      ],
      handle: async (event, tx) => {
        const rows = await tx.opportunity.findMany({
          where: { partyId: event.entityId },
          select: { id: true, deletedAt: true },
        });
        // Tras una fusión las del absorbido ya están en el que sigue: se reindexan desde él.
        const merged = (event.payload as { survivorId?: string; mergedId?: string }) ?? {};
        const extra = [merged.survivorId, merged.mergedId].filter(
          (id): id is string => typeof id === 'string' && id !== event.entityId,
        );
        if (extra.length > 0) {
          rows.push(
            ...(await tx.opportunity.findMany({
              where: { partyId: { in: extra } },
              select: { id: true, deletedAt: true },
            })),
          );
        }
        const gone = rows.filter((r) => r.deletedAt).map((r) => r.id);
        await this.search.remove(tx, 'opportunity', gone);
        for (const r of rows) if (!r.deletedAt) await this.opportunities.index(tx, r.id);
      },
    });

    this.scheduler.register({
      id: 'sales-daily',
      queue: QueueName.maintenance,
      jobName: DAILY_JOB,
      everyMs: DAY_MS,
    });
    this.jobs.register(QueueName.maintenance, DAILY_JOB, async () => {
      const orgs = (await this.systemDb.listOrganizations()).filter((o) => o.status === 'active');
      await this.queues.get(QueueName.maintenance).addBulk(
        orgs.map((o) => ({
          name: DAILY_ORG_JOB,
          data: { organizationId: o.id } satisfies OrgJob,
        })),
      );
      return { organizations: orgs.length };
    });
    this.jobs.register(QueueName.maintenance, DAILY_ORG_JOB, (job) =>
      this.forOrg(job, () => this.purgeExpired((job.data as OrgJob).organizationId)),
    );

    // K12: el umbral es en días, pero se revisa cada hora para no avisar con casi un día de demora.
    this.scheduler.register({
      id: 'sales-stalled',
      queue: QueueName.scheduled,
      jobName: STALL_JOB,
      everyMs: 60 * 60 * 1000,
    });
    this.jobs.register(QueueName.scheduled, STALL_JOB, async () => {
      let marked = 0;
      for (const o of (await this.systemDb.listOrganizations()).filter(
        (x) => x.status === 'active',
      )) {
        marked += await requestContext.run(
          { requestId: `job:${STALL_JOB}`, actorType: 'system', organizationId: o.id },
          () => this.markStalled(o.id),
        );
      }
      return { marked };
    });
  }

  /** Vuelve a indexar todas las oportunidades de una organización. */
  async reindex(organizationId: string): Promise<{ indexed: number }> {
    let after: string | undefined;
    let indexed = 0;
    for (;;) {
      const ids = await this.tenantDb.run(
        async (tx) => {
          const rows = await tx.opportunity.findMany({
            where: { deletedAt: null, ...(after ? { id: { gt: after } } : {}) },
            orderBy: { id: 'asc' },
            select: { id: true },
            take: BATCH,
          });
          for (const r of rows) await this.opportunities.index(tx, r.id);
          return rows.map((r) => r.id);
        },
        { organizationId, timeoutMs: 60_000 },
      );
      indexed += ids.length;
      if (ids.length < BATCH) return { indexed };
      after = ids[ids.length - 1];
    }
  }

  /** El índice puede ir por detrás: aquí decide la oportunidad actual. */
  private async hydrate(tx: Tx, ctx: AccessContext, ids: string[]): Promise<SearchResult[]> {
    const visible = await tx.opportunity.findMany({
      where: { AND: [this.access.where(ctx), { deletedAt: null, id: { in: ids } }] },
      select: { id: true, name: true, party: { select: { displayName: true } } },
    });
    return ids.flatMap((id): SearchResult[] => {
      const o = visible.find((v) => v.id === id);
      return o
        ? [{ entityType: 'opportunity', id, title: o.name, subtitle: o.party.displayName }]
        : [];
    });
  }

  // ── Estancadas (K12) ─────────────────────────────────────────
  /** Marca las que superaron el umbral de su etapa y emite un evento por cada una. */
  async markStalled(organizationId: string): Promise<number> {
    const now = this.clock.now();
    return this.tenantDb.run(
      async (tx) => {
        const rows = await tx.$queryRaw<{ id: string; ownerId: string; stageId: string }[]>`
          UPDATE opportunity o SET is_stalled = true, stalled_since = ${now}
            FROM pipeline_stage s
           WHERE s.id = o.stage_id AND o.status = 'open' AND o.deleted_at IS NULL
             AND NOT o.is_stalled AND s.stall_after_days IS NOT NULL
             AND o.stage_entered_at + make_interval(days => s.stall_after_days) < ${now}
          RETURNING o.id, o.owner_id AS "ownerId", o.stage_id AS "stageId"`;
        for (const r of rows) {
          await this.opportunities.emit(tx, DomainEventType.opportunityStalled, r.id, {
            ownerId: r.ownerId,
            stageId: r.stageId,
          });
        }
        return rows.length;
      },
      { organizationId, timeoutMs: 60_000 },
    );
  }

  // ── Papelera ─────────────────────────────────────────────────
  trash(): Promise<{ items: OpportunityTrashItem[] }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.opportunity.findMany({
        where: {
          AND: [this.access.where(ctx, 'opportunities.delete'), { deletedAt: { not: null } }],
        },
        orderBy: [{ deletedAt: 'desc' }, { id: 'asc' }],
        take: 200,
      });
      const members = await this.lookups.memberRefs(
        tx,
        rows.map((r) => r.deletedBy),
      );
      return {
        items: rows.map((r) => {
          const deletedAt = r.deletedAt as Date;
          return {
            id: r.id,
            name: r.name,
            deletedAt: deletedAt.toISOString(),
            deletedBy: members.get(r.deletedBy ?? '') ?? null,
            purgeAt: new Date(
              deletedAt.getTime() + this.env.TRASH_RETENTION_DAYS * DAY_MS,
            ).toISOString(),
          };
        }),
      };
    });
  }

  /** Eliminación definitiva desde la papelera, antes de que venza el plazo. */
  purgeOne(id: string): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const o = await this.access.load(tx, ctx, id, 'opportunities.delete', { deleted: true });
      await this.audit.record(tx, {
        category: 'data',
        action: 'opportunity.purged',
        entityType: 'opportunity',
        entityId: id,
        context: { name: o.name },
      });
      await this.purgeIds(tx, [id]);
    });
  }

  private async purgeExpired(organizationId: string): Promise<{ purged: number }> {
    const before = new Date(this.clock.now().getTime() - this.env.TRASH_RETENTION_DAYS * DAY_MS);
    let purged = 0;
    for (;;) {
      const count = await this.tenantDb.run(
        async (tx) => {
          const rows = await tx.opportunity.findMany({
            where: { deletedAt: { lt: before } },
            orderBy: { deletedAt: 'asc' },
            select: { id: true },
            take: BATCH,
          });
          return this.purgeIds(
            tx,
            rows.map((r) => r.id),
          );
        },
        { organizationId, timeoutMs: 120_000 },
      );
      purged += count;
      if (count < BATCH) break;
    }
    this.logger.log({ organizationId, purged }, 'Mantenimiento diario de oportunidades');
    return { purged };
  }

  /** Las notas y archivos que quedan sin registro los elimina el módulo de colaboración. */
  private async purgeIds(tx: Tx, ids: string[]): Promise<number> {
    if (ids.length === 0) return 0;
    await tx.lead.updateMany({
      where: { convertedOpportunityId: { in: ids } },
      data: { convertedOpportunityId: null },
    });
    // Una actividad sin ninguno de sus registros pasaría por tarea personal.
    await tx.activity.deleteMany({
      where: {
        links: { some: { opportunityId: { in: ids } }, every: { opportunityId: { in: ids } } },
      },
    });
    // Las propuestas son de la oportunidad: se van con ella (con versiones, líneas y decisiones).
    const proposals = await tx.proposal.findMany({
      where: { opportunityId: { in: ids } },
      select: { id: true },
    });
    await this.search.remove(
      tx,
      'proposal',
      proposals.map((p) => p.id),
    );
    await tx.proposal.deleteMany({ where: { opportunityId: { in: ids } } });
    await this.search.remove(tx, 'opportunity', ids);
    const { count } = await tx.opportunity.deleteMany({ where: { id: { in: ids } } });
    return count;
  }

  private forOrg<T>(job: Job, fn: () => Promise<T>): Promise<T> {
    const { organizationId } = job.data as OrgJob;
    return requestContext.run(
      { requestId: `job:${job.id}`, actorType: 'system', organizationId },
      fn,
    );
  }
}
