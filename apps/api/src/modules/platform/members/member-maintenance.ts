import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { DomainEventType } from '@crm/contracts';
import type { DomainEvent } from '@crm/db';
import { ENV } from '../../../core/config/config.module';
import type { Env } from '../../../core/config/env';
import { requestContext } from '../../../core/context/request-context';
import { SystemDb } from '../../../core/db/system-db';
import { ConsumerRegistry } from '../../../core/outbox/consumer-registry';
import { JobRegistry } from '../../../core/queue/job-registry';
import { QueueService } from '../../../core/queue/queue.service';
import { jobId, QueueName } from '../../../core/queue/queues';
import { Scheduler } from '../../../core/queue/scheduler';
import { MemberSyncService } from './member-sync.service';

export const RECONCILE_ALL_JOB = 'members.reconcile-all';
export const RECONCILE_ORG_JOB = 'members.reconcile';

interface ReconcileOrgData {
  organizationId: string;
  platformOrgId: string;
}

/**
 * Reconciliación de miembros: tarea programada cada 6 h (todas las organizaciones activas) y
 * sincronización inicial al aprovisionar (consumidor de `organization.provisioned`).
 */
@Injectable()
export class MemberMaintenance implements OnModuleInit {
  private readonly logger = new Logger(MemberMaintenance.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly jobs: JobRegistry,
    private readonly consumers: ConsumerRegistry,
    private readonly scheduler: Scheduler,
    private readonly queues: QueueService,
    private readonly systemDb: SystemDb,
    private readonly members: MemberSyncService,
  ) {}

  onModuleInit(): void {
    this.scheduler.register({
      id: 'members-reconcile-all',
      queue: QueueName.maintenance,
      jobName: RECONCILE_ALL_JOB,
      everyMs: this.env.MEMBER_RECONCILE_EVERY_MS,
    });

    this.jobs.register(QueueName.maintenance, RECONCILE_ALL_JOB, async () => {
      const orgs = (await this.systemDb.listOrganizations()).filter((o) => o.status === 'active');
      await this.queues.get(QueueName.maintenance).addBulk(
        orgs.map((o) => ({
          name: RECONCILE_ORG_JOB,
          data: { organizationId: o.id, platformOrgId: o.platformOrgId } satisfies ReconcileOrgData,
        })),
      );
      return { organizations: orgs.length };
    });

    this.jobs.register(QueueName.maintenance, RECONCILE_ORG_JOB, (job) => {
      const data = job.data as ReconcileOrgData;
      return requestContext.run({ requestId: `job:${job.id}`, actorType: 'platform' }, () =>
        this.members.reconcile(data.organizationId, data.platformOrgId),
      );
    });

    this.consumers.register({
      name: 'platform.initial-member-sync',
      eventTypes: [DomainEventType.organizationProvisioned],
      handle: async (event: DomainEvent) => {
        const platformOrgId = (event.payload as { platformOrgId?: string }).platformOrgId;
        if (!platformOrgId) return;
        // Efecto externo idempotente: id de job determinista por evento.
        await this.queues
          .get(QueueName.maintenance)
          .add(
            RECONCILE_ORG_JOB,
            { organizationId: event.organizationId, platformOrgId } satisfies ReconcileOrgData,
            { jobId: jobId('initial-sync', event.id) },
          );
        this.logger.log(
          { organizationId: event.organizationId },
          'Sincronización inicial de miembros encolada',
        );
      },
    });
  }
}
