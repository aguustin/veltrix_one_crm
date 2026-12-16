import { AsyncLocalStorage } from 'node:async_hooks';
import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { createPrismaClient, type Prisma, type PrismaClient } from '@crm/db';
import { ENV } from '../config/config.module';
import type { Env } from '../config/env';
import { applyTenantGuard } from './tenant-guard';

/** Organización activa de la transacción en curso (la fija TenantDb). */
export const tenantScope = new AsyncLocalStorage<{
  organizationId: string;
  afterCommit: (() => void)[];
}>();

/** Organización de la transacción de tenant en curso; falla si se llama fuera de TenantDb.run. */
export function currentOrganizationId(): string {
  const organizationId = tenantScope.getStore()?.organizationId;
  if (!organizationId) throw new Error('Se requiere una transacción de tenant (TenantDb.run)');
  return organizationId;
}

/**
 * Posterga un efecto externo (encolar, avisar) hasta que la transacción se confirme: si se revierte,
 * no ocurre. No debe lanzar.
 */
export function onCommit(effect: () => void): void {
  const scope = tenantScope.getStore();
  if (!scope) throw new Error('onCommit requiere una transacción de tenant (TenantDb.run)');
  scope.afterCommit.push(effect);
}

function extend(client: PrismaClient) {
  return client.$extends({
    name: 'tenant-guard',
    query: {
      $allModels: {
        $allOperations({ model, operation, args, query }) {
          const guarded = applyTenantGuard(
            model,
            operation,
            args as Record<string, unknown>,
            tenantScope.getStore()?.organizationId,
          );
          return query(guarded as typeof args);
        },
      },
    },
  });
}

export type AppPrismaClient = ReturnType<typeof extend>;
/** Cliente transaccional. La extensión no altera los tipos, por lo que se usa el tipo base. */
export type Tx = Prisma.TransactionClient;

@Injectable()
export class PrismaService implements OnModuleInit, OnModuleDestroy {
  private readonly base: PrismaClient;
  readonly client: AppPrismaClient;

  constructor(@Inject(ENV) env: Env) {
    this.base = createPrismaClient({ url: env.DATABASE_URL, logQueries: env.DATABASE_LOG_QUERIES });
    this.client = extend(this.base);
  }

  async onModuleInit(): Promise<void> {
    await this.base.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.base.$disconnect();
  }
}
