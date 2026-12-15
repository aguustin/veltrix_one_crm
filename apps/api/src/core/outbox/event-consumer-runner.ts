import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { Job } from 'bullmq';
import { requestContext } from '../context/request-context';
import type { Tx } from '../db/prisma.service';
import { TenantDb } from '../db/tenant-db';
import { JobRegistry } from '../queue/job-registry';
import { QueueName } from '../queue/queues';
import { ConsumerRegistry } from './consumer-registry';
import { CONSUME_JOB, type ConsumeJobData } from './outbox-dispatcher';

export type ConsumeResult = 'processed' | 'duplicate' | 'unknown_consumer';

/** Ejecuta un consumidor con garantía de efecto único: recibo + efecto en la misma transacción. */
@Injectable()
export class EventConsumerRunner implements OnModuleInit {
  private readonly logger = new Logger(EventConsumerRunner.name);

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly registry: ConsumerRegistry,
    private readonly jobs: JobRegistry,
  ) {}

  onModuleInit(): void {
    this.jobs.register(QueueName.domainEvents, CONSUME_JOB, (job: Job<ConsumeJobData>) =>
      this.consume(job.data, String(job.id)),
    );
  }

  async consume(data: ConsumeJobData, jobRef = 'direct'): Promise<ConsumeResult> {
    const consumer = this.registry.get(data.consumer);
    if (!consumer) {
      this.logger.warn({ consumer: data.consumer }, 'Consumidor desconocido; se descarta el job');
      return 'unknown_consumer';
    }
    return requestContext.run(
      { requestId: `job:${jobRef}`, actorType: 'system', organizationId: data.organizationId },
      () =>
        this.tenantDb.run(
          async (tx: Tx) => {
            const receipt = await tx.$queryRaw<{ event_id: string }[]>`
              INSERT INTO consumer_receipt (event_id, consumer, organization_id)
              VALUES (${data.eventId}::uuid, ${data.consumer}, ${data.organizationId}::uuid)
              ON CONFLICT DO NOTHING
              RETURNING event_id`;
            if (receipt.length === 0) return 'duplicate' as const;

            const event = await tx.domainEvent.findFirst({ where: { id: data.eventId } });
            if (!event) throw new Error(`Evento ${data.eventId} no encontrado`);
            await consumer.handle(event, tx);
            return 'processed' as const;
          },
          { organizationId: data.organizationId, timeoutMs: 30_000 },
        ),
    );
  }
}
