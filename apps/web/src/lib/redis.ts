import 'server-only';
import { Redis } from 'ioredis';
import { env } from '@/env';

const globalForRedis = globalThis as unknown as { crmRedis?: Redis };

/** Conexión única por proceso (sobrevive a recargas en desarrollo). */
export function redis(): Redis {
  globalForRedis.crmRedis ??= new Redis(env().REDIS_URL, { maxRetriesPerRequest: 2 });
  return globalForRedis.crmRedis;
}
