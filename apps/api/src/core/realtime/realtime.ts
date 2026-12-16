import {
  Global,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import type { StreamSignal } from '@crm/contracts';
import type { Redis } from 'ioredis';
import { filter, map, Observable, Subject } from 'rxjs';
import { REDIS } from '../redis/redis.module';

const CHANNEL = 'crm:signals';

interface Signal {
  organizationId: string;
  memberId: string;
  signal: StreamSignal;
}

/**
 * Señales hacia el navegador. Se publican en Redis porque quien genera el cambio (a menudo el
 * worker) no es el proceso que tiene abierta la conexión del usuario.
 */
@Injectable()
export class Realtime implements OnApplicationShutdown {
  private readonly logger = new Logger(Realtime.name);
  private readonly signals = new Subject<Signal>();
  private subscriber?: Redis;

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /** Llamar después de confirmar la transacción (`onCommit`). Perder una señal no pierde datos. */
  publish(signal: Signal): void {
    this.redis
      .publish(CHANNEL, JSON.stringify(signal))
      .catch((err: unknown) => this.logger.warn({ err }, 'No se pudo publicar una señal'));
  }

  of(organizationId: string, memberId: string): Observable<StreamSignal> {
    this.listen();
    return this.signals.pipe(
      filter((s) => s.organizationId === organizationId && s.memberId === memberId),
      map((s) => s.signal),
    );
  }

  private listen(): void {
    if (this.subscriber) return;
    this.subscriber = this.redis.duplicate();
    this.subscriber.on('message', (_channel, message) =>
      this.signals.next(JSON.parse(message) as Signal),
    );
    this.subscriber
      .subscribe(CHANNEL)
      .catch((err: unknown) => this.logger.error({ err }, 'Sin señales en tiempo real'));
  }

  onApplicationShutdown(): void {
    this.signals.complete();
    this.subscriber?.disconnect();
  }
}

@Global()
@Module({ providers: [Realtime], exports: [Realtime] })
export class RealtimeModule {}
