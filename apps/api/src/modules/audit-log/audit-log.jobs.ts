import { Injectable, type OnModuleInit } from '@nestjs/common';
import { SystemDb } from '../../core/db/system-db';
import { JobRegistry } from '../../core/queue/job-registry';
import { QueueName } from '../../core/queue/queues';
import { Scheduler } from '../../core/queue/scheduler';

const RETENTION_JOB = 'audit.retention';
const BATCH = 5000;
/** Tope por corrida: el resto sigue al día siguiente, sin bloquear la cola de mantenimiento. */
const MAX_BATCHES = 200;

/** D12: la auditoría se conserva 2 años; lo anterior se elimina una vez por día. */
@Injectable()
export class AuditLogJobs implements OnModuleInit {
  constructor(
    private readonly systemDb: SystemDb,
    private readonly jobs: JobRegistry,
    private readonly scheduler: Scheduler,
  ) {}

  onModuleInit(): void {
    this.scheduler.register({
      id: 'audit-retention',
      queue: QueueName.maintenance,
      jobName: RETENTION_JOB,
      everyMs: 24 * 60 * 60 * 1000,
    });
    this.jobs.register(QueueName.maintenance, RETENTION_JOB, () => this.purge());
  }

  async purge(): Promise<{ deleted: number }> {
    let deleted = 0;
    for (let i = 0; i < MAX_BATCHES; i++) {
      const n = await this.systemDb.purgeAudit(BATCH);
      deleted += n;
      if (n < BATCH) break;
    }
    return { deleted };
  }
}
