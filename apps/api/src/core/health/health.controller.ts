import { Controller, Get, HttpCode, Inject, ServiceUnavailableException } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { Public } from '../auth/public.decorator';
import { SystemDb } from '../db/system-db';
import { REDIS } from '../redis/redis.module';

@Public()
@Controller('health')
export class HealthController {
  constructor(
    private readonly db: SystemDb,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /** El proceso está vivo. */
  @Get('live')
  @HttpCode(200)
  live() {
    return { status: 'ok' };
  }

  /** Puede atender tráfico: base de datos y Redis responden. */
  @Get('ready')
  async ready() {
    const checks = await Promise.allSettled([this.db.ping(), this.redis.ping()]);
    const [db, redis] = checks.map((c) => (c.status === 'fulfilled' ? 'ok' : 'down'));
    if (db !== 'ok' || redis !== 'ok') throw new ServiceUnavailableException({ db, redis });
    return { status: 'ok', checks: { db, redis } };
  }
}
