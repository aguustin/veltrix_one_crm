import { Injectable, type OnModuleInit } from '@nestjs/common';
import { PlatformEventEnvelopeSchema } from '@crm/contracts';
import type { Job } from 'bullmq';
import { requestContext } from '../../../core/context/request-context';
import { SystemDb } from '../../../core/db/system-db';
import { JobRegistry } from '../../../core/queue/job-registry';
import { QueueName } from '../../../core/queue/queues';
import { PlatformEventReceiver } from './platform-event-receiver';
import { PLATFORM_EVENT_JOB } from './platform-events.controller';

@Injectable()
export class PlatformEventProcessor implements OnModuleInit {
  constructor(
    private readonly jobs: JobRegistry,
    private readonly receiver: PlatformEventReceiver,
    private readonly systemDb: SystemDb,
  ) {}

  onModuleInit(): void {
    this.jobs.register(QueueName.platformEvents, PLATFORM_EVENT_JOB, (job) => this.process(job));
  }

  async process(job: Job): Promise<string> {
    const event = PlatformEventEnvelopeSchema.parse(job.data);
    return requestContext.run({ requestId: `job:${job.id}`, actorType: 'platform' }, async () => {
      try {
        const result = await this.receiver.handle(event);
        await this.systemDb.platformEventReceipts.update({
          where: { eventId: event.id },
          data: {
            status: result,
            processedAt: new Date(),
            attempts: { increment: 1 },
            error: null,
          },
        });
        return result;
      } catch (err) {
        await this.systemDb.platformEventReceipts
          .update({
            where: { eventId: event.id },
            data: {
              status: 'failed',
              attempts: { increment: 1 },
              error: String(err).slice(0, 2000),
            },
          })
          .catch(() => undefined);
        throw err; // BullMQ reintenta con backoff
      }
    });
  }
}
