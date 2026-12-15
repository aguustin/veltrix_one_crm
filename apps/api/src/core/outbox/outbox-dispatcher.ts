import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ENV } from '../config/config.module';
import type { Env } from '../config/env';
import { SystemDb } from '../db/system-db';
import { QueueService } from '../queue/queue.service';
import { jobId, QueueName } from '../queue/queues';
import { ConsumerRegistry } from './consumer-registry';

export const CONSUME_JOB = 'consume';

export interface ConsumeJobData {
  eventId: string;
  organizationId: string;
  consumer: string;
}

const BATCH = 100;
const LEASE_SECONDS = 30;

/**
 * Publica eventos pendientes del outbox: reclama con lease (seguro con varias instancias), encola
 * un job por consumidor con id determinista y marca el evento como despachado. Si el proceso cae
 * entre encolar y marcar, el lease vence y se reintenta: el id del job y el recibo del consumidor
 * evitan el doble procesamiento.
 */
@Injectable()
export class OutboxDispatcher implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(OutboxDispatcher.name);
  private running = false;
  private loop?: Promise<void>;
  private wake?: () => void;

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly db: SystemDb,
    private readonly queues: QueueService,
    private readonly registry: ConsumerRegistry,
  ) {}

  onApplicationBootstrap(): void {
    this.running = true;
    this.loop = this.run();
  }

  async onApplicationShutdown(): Promise<void> {
    this.running = false;
    this.wake?.();
    await this.loop;
  }

  /** Despacha un lote. Devuelve la cantidad de eventos reclamados. Público para pruebas. */
  async dispatchOnce(): Promise<number> {
    const events = await this.db.claimOutbox(BATCH, LEASE_SECONDS);
    if (events.length === 0) return 0;

    const jobs = events.flatMap((e) =>
      this.registry.forEvent(e.eventType).map((c) => ({
        name: CONSUME_JOB,
        data: {
          eventId: e.id,
          organizationId: e.organizationId,
          consumer: c.name,
        } satisfies ConsumeJobData,
        opts: { jobId: jobId(e.id, c.name) },
      })),
    );
    if (jobs.length > 0) await this.queues.get(QueueName.domainEvents).addBulk(jobs);
    await this.db.markDispatched(events.map((e) => e.id));
    return events.length;
  }

  private async run(): Promise<void> {
    while (this.running) {
      let claimed = 0;
      try {
        claimed = await this.dispatchOnce();
      } catch (err) {
        this.logger.error({ err }, 'Error despachando el outbox');
      }
      if (claimed < BATCH) await this.sleep(this.env.OUTBOX_POLL_MS);
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const t = setTimeout(resolve, ms);
      this.wake = () => {
        clearTimeout(t);
        resolve();
      };
    });
  }
}
