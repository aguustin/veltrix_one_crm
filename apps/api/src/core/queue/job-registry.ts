import { Injectable } from '@nestjs/common';
import type { Job } from 'bullmq';
import type { QueueName } from './queues';

export type JobHandler = (job: Job) => Promise<unknown>;

/** Los módulos registran manejadores por cola y nombre de job; el worker los ejecuta. */
@Injectable()
export class JobRegistry {
  private readonly handlers = new Map<string, JobHandler>();

  register(queue: QueueName, name: string, handler: JobHandler): void {
    const key = `${queue}/${name}`;
    if (this.handlers.has(key)) throw new Error(`Manejador duplicado: ${key}`);
    this.handlers.set(key, handler);
  }

  resolve(queue: QueueName, name: string): JobHandler | undefined {
    return this.handlers.get(`${queue}/${name}`);
  }

  queues(): QueueName[] {
    return [...new Set([...this.handlers.keys()].map((k) => k.split('/')[0] as QueueName))];
  }
}
