import { Injectable } from '@nestjs/common';
import { isUuid } from '@crm/shared';
import { requestContext } from '../context/request-context';
import { PrismaService, tenantScope, type Tx } from './prisma.service';

export interface TenantRunOptions {
  /** Por defecto, la organización del contexto del request. Los jobs la indican explícitamente. */
  organizationId?: string;
  timeoutMs?: number;
}

/**
 * Ejecuta trabajo de negocio en una transacción con `app.org_id` fijado (SET LOCAL), de modo que
 * RLS y la extensión de Prisma ven la misma organización. Es la única puerta a datos de tenant.
 */
@Injectable()
export class TenantDb {
  constructor(private readonly prisma: PrismaService) {}

  async run<T>(fn: (tx: Tx) => Promise<T>, options: TenantRunOptions = {}): Promise<T> {
    const organizationId = options.organizationId ?? requestContext.get()?.organizationId;
    if (!organizationId || !isUuid(organizationId)) {
      throw new Error('TenantDb.run requiere una organización válida en el contexto');
    }
    if (tenantScope.getStore()) {
      throw new Error('TenantDb.run no admite anidamiento: reutilizar la transacción recibida');
    }
    const afterCommit: (() => void)[] = [];
    const result = await tenantScope.run({ organizationId, afterCommit }, () =>
      this.prisma.client.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT set_config('app.org_id', ${organizationId}, true)`;
          return fn(tx as Tx);
        },
        { timeout: options.timeoutMs ?? 10_000, maxWait: 5_000 },
      ),
    );
    for (const effect of afterCommit) effect();
    return result;
  }
}
