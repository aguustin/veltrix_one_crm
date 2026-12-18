import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { ErrorCode, type LeadTrashItem, type SearchResult } from '@crm/contracts';
import type { Clock } from '@crm/shared';
import type { Job } from 'bullmq';
import { CLOCK } from '../../core/clock/clock';
import { ENV } from '../../core/config/config.module';
import type { Env } from '../../core/config/env';
import { requestContext } from '../../core/context/request-context';
import type { Tx } from '../../core/db/prisma.service';
import { SystemDb } from '../../core/db/system-db';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { JobRegistry } from '../../core/queue/job-registry';
import { QueueService } from '../../core/queue/queue.service';
import { QueueName } from '../../core/queue/queues';
import { Scheduler } from '../../core/queue/scheduler';
import type { AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { LookupsService } from '../customization/lookups.service';
import { SearchService } from '../search/search.service';
import { LeadAccess } from './lead-access';
import { LeadsService } from './leads.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const DAILY_JOB = 'leads.daily';
const DAILY_ORG_JOB = 'leads.daily-org';
const BATCH = 200;

interface OrgJob {
  organizationId: string;
}

/** Búsqueda y papelera de leads. El índice se actualiza en la misma transacción que el lead. */
@Injectable()
export class LeadsJobs implements OnModuleInit {
  private readonly logger = new Logger(LeadsJobs.name);

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly systemDb: SystemDb,
    private readonly access: LeadAccess,
    private readonly leads: LeadsService,
    private readonly lookups: LookupsService,
    private readonly search: SearchService,
    private readonly audit: AuditService,
    private readonly jobs: JobRegistry,
    private readonly queues: QueueService,
    private readonly scheduler: Scheduler,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onModuleInit(): void {
    this.search.register({
      entityType: 'lead',
      permission: 'leads.view',
      hydrate: (tx, ctx, ids) => this.hydrate(tx, ctx, ids),
    });
    this.scheduler.register({
      id: 'leads-daily',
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
    this.jobs.register(QueueName.maintenance, DAILY_ORG_JOB, (job) => this.daily(job));
  }

  /** Vuelve a indexar todos los leads de una organización. */
  async reindex(organizationId: string): Promise<{ indexed: number }> {
    let after: string | undefined;
    let indexed = 0;
    for (;;) {
      const ids = await this.tenantDb.run(
        async (tx) => {
          const rows = await tx.lead.findMany({
            where: { deletedAt: null, ...(after ? { id: { gt: after } } : {}) },
            orderBy: { id: 'asc' },
            select: { id: true },
            take: BATCH,
          });
          for (const r of rows) await this.leads.index(tx, r.id);
          return rows.map((r) => r.id);
        },
        { organizationId, timeoutMs: 60_000 },
      );
      indexed += ids.length;
      if (ids.length < BATCH) return { indexed };
      after = ids[ids.length - 1];
    }
  }

  /** El índice puede ir por detrás: aquí decide el lead actual. */
  private async hydrate(tx: Tx, ctx: AccessContext, ids: string[]): Promise<SearchResult[]> {
    const visible = await tx.lead.findMany({
      where: { AND: [this.access.where(ctx), { deletedAt: null, id: { in: ids } }] },
      select: { id: true, displayName: true, companyName: true },
    });
    return ids.flatMap((id): SearchResult[] => {
      const lead = visible.find((l) => l.id === id);
      if (!lead) return [];
      return [
        {
          entityType: 'lead',
          id,
          title: lead.displayName,
          subtitle:
            lead.companyName && lead.companyName !== lead.displayName ? lead.companyName : null,
        },
      ];
    });
  }

  // ── Papelera ─────────────────────────────────────────────────
  trash(): Promise<{ items: LeadTrashItem[] }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.lead.findMany({
        where: { AND: [this.access.where(ctx, 'leads.delete'), { deletedAt: { not: null } }] },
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
            name: r.displayName,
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
      const lead = await this.access.load(tx, ctx, id, 'leads.delete', { deleted: true });
      await this.audit.record(tx, {
        category: 'data',
        action: 'lead.purged',
        entityType: 'lead',
        entityId: id,
        context: { name: lead.displayName },
      });
      await this.purgeIds(tx, [id]);
    });
  }

  private async daily(job: Job): Promise<unknown> {
    const { organizationId } = job.data as OrgJob;
    return requestContext.run(
      { requestId: `job:${job.id}`, actorType: 'system', organizationId },
      async () => {
        const before = new Date(
          this.clock.now().getTime() - this.env.TRASH_RETENTION_DAYS * DAY_MS,
        );
        let purged = 0;
        for (;;) {
          const count = await this.tenantDb.run(
            async (tx) => {
              const rows = await tx.lead.findMany({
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
        this.logger.log({ organizationId, purged }, 'Mantenimiento diario de leads');
        return { purged };
      },
    );
  }

  /**
   * Las notas y archivos que quedan sin registro los elimina el módulo de colaboración. Un lead
   * convertido no llega a la papelera, así que ningún cliente apunta a uno purgado.
   */
  private async purgeIds(tx: Tx, ids: string[]): Promise<number> {
    if (ids.length === 0) return 0;
    const converted =
      (await tx.party.count({ where: { sourceLeadId: { in: ids } } })) +
      (await tx.opportunity.count({ where: { sourceLeadId: { in: ids } } }));
    if (converted > 0) throw new AppError(ErrorCode.conflict);
    // Una actividad sin ninguno de sus registros pasaría por tarea personal.
    await tx.activity.deleteMany({
      where: { links: { some: { leadId: { in: ids } }, every: { leadId: { in: ids } } } },
    });
    await this.search.remove(tx, 'lead', ids);
    const { count } = await tx.lead.deleteMany({ where: { id: { in: ids } } });
    return count;
  }
}
