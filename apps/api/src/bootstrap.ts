import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Logger } from 'nestjs-pino';
import { genRequestId } from './core/logging/logging';
import { HttpModule } from './http.module';
import { WorkerModule } from './worker.module';

export async function createHttpApp(): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(
    HttpModule,
    new FastifyAdapter({ genReqId: genRequestId, bodyLimit: 1024 * 1024, trustProxy: true }),
    { bufferLogs: true, rawBody: true },
  );
  app.useLogger(app.get(Logger));
  // Correo recibido (E10, D30): MIME completo, con adjuntos; por eso su propio límite.
  app
    .getHttpAdapter()
    .getInstance()
    .addContentTypeParser(
      'message/rfc822',
      { parseAs: 'buffer', bodyLimit: 30 * 1024 * 1024 },
      (_req, body, done) => done(null, body),
    );
  app.setGlobalPrefix('api/v1', { exclude: ['health/live', 'health/ready'] });
  app.enableShutdownHooks();
  return app;
}

export async function startHttp(port: number): Promise<NestFastifyApplication> {
  const app = await createHttpApp();
  await app.listen({ port, host: '0.0.0.0' });
  return app;
}

export async function startWorker() {
  const app = await NestFactory.createApplicationContext(WorkerModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  app.enableShutdownHooks();
  await app.init();
  return app;
}
