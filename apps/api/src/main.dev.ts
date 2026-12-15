import './core/observability/otel';
import 'reflect-metadata';
import { startHttp, startWorker } from './bootstrap';
import { parseEnv } from './core/config/env';

/** Desarrollo: HTTP y worker en un mismo proceso (en producción son procesos separados). */
async function main(): Promise<void> {
  await startWorker();
  await startHttp(parseEnv().API_PORT);
}

void main();
