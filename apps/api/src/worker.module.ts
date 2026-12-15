import { Injectable, Module, type OnApplicationBootstrap } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { ENV } from './core/config/config.module';
import type { Env } from './core/config/env';
import { CoreModule } from './core/core.module';
import { loggerParams } from './core/logging/logging';
import { OutboxDispatcher } from './core/outbox/outbox-dispatcher';
import { Scheduler } from './core/queue/scheduler';
import { WorkerHost } from './core/queue/worker-host';
import { DOMAIN_MODULES } from './http.module';

@Injectable()
class SchedulerStarter implements OnApplicationBootstrap {
  constructor(private readonly scheduler: Scheduler) {}
  async onApplicationBootstrap(): Promise<void> {
    await this.scheduler.start();
  }
}

/** Proceso worker: colas, dispatcher del outbox y tareas programadas. Sin servidor HTTP. */
@Module({
  imports: [
    CoreModule,
    LoggerModule.forRootAsync({ inject: [ENV], useFactory: (env: Env) => loggerParams(env) }),
    ...DOMAIN_MODULES,
  ],
  providers: [WorkerHost, OutboxDispatcher, SchedulerStarter],
})
export class WorkerModule {}
