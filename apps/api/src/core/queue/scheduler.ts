import { Injectable, Logger } from '@nestjs/common';
import { QueueService } from './queue.service';
import type { QueueName } from './queues';

export interface ScheduledTask {
  id: string;
  queue: QueueName;
  jobName: string;
  everyMs: number;
}

/** Tareas programadas idempotentes (upsertJobScheduler): seguras con varias instancias del worker. */
@Injectable()
export class Scheduler {
  private readonly logger = new Logger(Scheduler.name);
  private readonly tasks: ScheduledTask[] = [];

  constructor(private readonly queues: QueueService) {}

  register(task: ScheduledTask): void {
    this.tasks.push(task);
  }

  async start(): Promise<void> {
    for (const t of this.tasks) {
      await this.queues
        .get(t.queue)
        .upsertJobScheduler(t.id, { every: t.everyMs }, { name: t.jobName });
      this.logger.log(`Tarea programada ${t.id} cada ${Math.round(t.everyMs / 60000)} min`);
    }
  }
}
