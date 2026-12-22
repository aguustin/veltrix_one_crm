import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { requestContext } from '../../core/context/request-context';
import { SystemDb } from '../../core/db/system-db';
import { TenantDb } from '../../core/db/tenant-db';
import { JobRegistry } from '../../core/queue/job-registry';
import { QueueName } from '../../core/queue/queues';
import { Scheduler } from '../../core/queue/scheduler';
import { AccessService } from '../access/access.service';
import { OBJECT_STORAGE, type ObjectStorage } from '../collaboration/storage';
import { EXPORT_JOB, ExportsService, type ExportJobData } from './exports.service';

const CLEANUP_JOB = 'exchange.exports-cleanup';

@Injectable()
export class ExportsJobs implements OnModuleInit {
  constructor(
    private readonly jobs: JobRegistry,
    private readonly scheduler: Scheduler,
    private readonly systemDb: SystemDb,
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly exports: ExportsService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    this.jobs.register(QueueName.exchange, EXPORT_JOB, (job) => {
      const { organizationId, memberId, exportId } = job.data as ExportJobData;
      return requestContext.run(
        {
          requestId: `job:${job.id}`,
          organizationId,
          memberId,
          actorType: 'member',
          actorId: memberId,
        },
        async () => {
          await this.access.prepare();
          return this.exports.generate(exportId);
        },
      );
    });
    this.scheduler.register({
      id: 'exports-cleanup',
      queue: QueueName.maintenance,
      jobName: CLEANUP_JOB,
      everyMs: 60 * 60 * 1000,
    });
    this.jobs.register(QueueName.maintenance, CLEANUP_JOB, () => this.cleanup());
  }

  /** Borra el archivo de las vencidas; el registro y la auditoría se conservan. */
  async cleanup(): Promise<{ expired: number }> {
    const now = this.clock.now();
    let expired = 0;
    for (const organizationId of await this.systemDb.organizationsWithExpiredExports(now)) {
      const rows = await this.tenantDb.run(
        (tx) => tx.exportJob.findMany({ where: { status: 'ready', expiresAt: { lt: now } } }),
        { organizationId },
      );
      for (const r of rows) {
        // Primero el objeto: si algo falla, la siguiente pasada lo completa.
        if (r.storageKey) await this.storage.delete(r.storageKey);
        await this.tenantDb.run(
          (tx) =>
            tx.exportJob.update({
              where: { id: r.id },
              data: { status: 'expired', storageKey: null },
            }),
          { organizationId },
        );
        expired += 1;
      }
    }
    return { expired };
  }
}
