import { createHash } from 'node:crypto';
import { Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import {
  ErrorCode,
  PLATFORM_SIGNATURE_HEADER,
  PLATFORM_SIGNATURE_TOLERANCE_SECONDS,
  PlatformEventEnvelopeSchema,
} from '@crm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { Public } from '../../../core/auth/public.decorator';
import { ENV } from '../../../core/config/config.module';
import type { Env } from '../../../core/config/env';
import { SystemDb } from '../../../core/db/system-db';
import { AppError } from '../../../core/errors/app-error';
import { zodFieldErrors } from '../../../core/errors/problem.filter';
import { QueueService } from '../../../core/queue/queue.service';
import { jobId, QueueName } from '../../../core/queue/queues';
import { verifySignature } from './signature';

export const PLATFORM_EVENT_JOB = 'platform-event';

/** Entrada de eventos de plataforma (C08): verifica firma, deduplica y encola. Responde rápido. */
@Public()
@Controller('integrations/platform')
export class PlatformEventsController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly systemDb: SystemDb,
    private readonly queues: QueueService,
  ) {}

  @Post('events')
  @HttpCode(202)
  async receive(
    @Req() req: FastifyRequest & { rawBody?: Buffer },
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const raw = req.rawBody?.toString('utf8') ?? '';
    const header = req.headers[PLATFORM_SIGNATURE_HEADER];
    const ok = verifySignature(
      typeof header === 'string' ? header : undefined,
      raw,
      this.env.PLATFORM_EVENTS_SECRET,
      PLATFORM_SIGNATURE_TOLERANCE_SECONDS,
    );
    if (!ok) throw new AppError(ErrorCode.invalidSignature);

    const parsed = PlatformEventEnvelopeSchema.safeParse(req.body);
    if (!parsed.success)
      throw new AppError(ErrorCode.validationFailed, undefined, zodFieldErrors(parsed.error));
    const event = parsed.data;

    const created = await this.systemDb.platformEventReceipts.createMany({
      data: [
        {
          eventId: event.id,
          eventType: event.type,
          platformOrgId: event.organizationId,
          occurredAt: new Date(event.occurredAt),
        },
      ],
      skipDuplicates: true,
    });
    if (created.count === 0) {
      const receipt = await this.systemDb.platformEventReceipts.findUnique({
        where: { eventId: event.id },
      });
      if (receipt && (receipt.status === 'processed' || receipt.status === 'ignored')) {
        void reply.status(200);
        return { status: 'duplicate' };
      }
    }

    const hash = createHash('sha256').update(event.id).digest('hex');
    await this.queues
      .get(QueueName.platformEvents)
      .add(PLATFORM_EVENT_JOB, event, { jobId: jobId('pe', hash) });
    return { status: 'accepted' };
  }
}
