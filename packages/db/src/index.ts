import { Prisma, PrismaClient } from './generated/client';

export { Prisma, PrismaClient };
export * from './generated/client';
export * from './tenant-tables';

export interface CreatePrismaClientOptions {
  url: string;
  /** Activa el log de consultas (sólo desarrollo). */
  logQueries?: boolean;
}

/**
 * Cliente de aplicación. Debe usar el rol `crm_app` (sin BYPASSRLS): ver docs/arquitectura.md §7.
 */
export function createPrismaClient(options: CreatePrismaClientOptions): PrismaClient {
  return new PrismaClient({
    datasources: { db: { url: options.url } },
    log: options.logQueries ? ['query', 'warn', 'error'] : ['warn', 'error'],
  });
}
