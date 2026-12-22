import { Global, type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { clockProvider } from './clock/clock';
import { ConfigModule } from './config/config.module';
import { RequestContextMiddleware } from './context/request-context.middleware';
import { DbModule } from './db/db.module';
import { DenialHub } from './errors/denials';
import { ErrorReporter, LogErrorReporter } from './errors/error-reporter';
import { ProblemDetailsFilter } from './errors/problem.filter';
import { MailModule } from './mail/mail';
import { ConsumerRegistry } from './outbox/consumer-registry';
import { EventConsumerRunner } from './outbox/event-consumer-runner';
import { Outbox } from './outbox/outbox';
import { JobRegistry } from './queue/job-registry';
import { QueueService } from './queue/queue.service';
import { Scheduler } from './queue/scheduler';
import { RealtimeModule } from './realtime/realtime';
import { RedisModule } from './redis/redis.module';
import { SecurityEvents } from './security/security-events';

/** Infraestructura transversal compartida por los entrypoints HTTP y worker. */
@Global()
@Module({
  imports: [ConfigModule, DbModule, RedisModule, MailModule, RealtimeModule],
  providers: [
    clockProvider,
    { provide: ErrorReporter, useClass: LogErrorReporter },
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
    DenialHub,
    SecurityEvents,
    Outbox,
    ConsumerRegistry,
    EventConsumerRunner,
    JobRegistry,
    QueueService,
    Scheduler,
  ],
  exports: [
    clockProvider,
    DenialHub,
    SecurityEvents,
    ErrorReporter,
    Outbox,
    ConsumerRegistry,
    EventConsumerRunner,
    JobRegistry,
    QueueService,
    Scheduler,
  ],
})
export class CoreModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestContextMiddleware).forRoutes('{*splat}');
  }
}
