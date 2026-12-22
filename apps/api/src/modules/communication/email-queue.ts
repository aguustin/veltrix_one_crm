import { Injectable } from '@nestjs/common';
import { QueueService } from '../../core/queue/queue.service';
import { jobId, QueueName } from '../../core/queue/queues';

export const SEND_JOB = 'communication.send';
export const FOLLOW_UP_JOB = 'communication.follow-up';

export interface MessageJob {
  organizationId: string;
  messageId: string;
}

/** Encola envíos y seguimientos. Lo usan el servicio (al redactar) y los trabajos (reintentos). */
@Injectable()
export class EmailQueue {
  constructor(private readonly queues: QueueService) {}

  /** `attempt` distingue las esperas (PDF de la propuesta, adjuntos en análisis) y los rescates. */
  async send(data: MessageJob, delay = 0, attempt = '0'): Promise<void> {
    await this.queues
      .get(QueueName.email)
      .add(SEND_JOB, data, { jobId: jobId('email-send', data.messageId, attempt), delay });
  }

  async followUp(data: MessageJob, at: Date, now: Date): Promise<void> {
    await this.queues.get(QueueName.scheduled).add(FOLLOW_UP_JOB, data, {
      jobId: jobId('email-follow-up', data.messageId, String(at.getTime())),
      delay: Math.max(0, at.getTime() - now.getTime()),
    });
  }
}
