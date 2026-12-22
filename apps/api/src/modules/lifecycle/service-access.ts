import { Injectable } from '@nestjs/common';
import { ErrorCode, type PermissionKey } from '@crm/contracts';
import type { ContractedService, Prisma } from '@crm/db';
import type { Tx } from '../../core/db/prisma.service';
import { AppError } from '../../core/errors/app-error';
import { AccessService, type AccessContext } from '../access/access.service';
import type { RecordAccess } from '../access/evaluate';

/**
 * Acceso a servicios contratados: el alcance de `services.*` sobre su responsable y equipo. Las
 * renovaciones siguen al servicio. Ver el servicio no da acceso al cliente: su nombre llega como
 * referencia (D25).
 */
@Injectable()
export class ServiceAccess {
  constructor(private readonly access: AccessService) {}

  current(): AccessContext {
    return this.access.current();
  }

  where(
    ctx: AccessContext,
    permission: PermissionKey = 'services.view',
  ): Prisma.ContractedServiceWhereInput {
    return this.access.predicate(ctx, permission) as Prisma.ContractedServiceWhereInput;
  }

  async load(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    permission: PermissionKey = 'services.view',
    options: { lock?: boolean; deleted?: boolean } = {},
  ): Promise<ContractedService> {
    if (options.lock) {
      await tx.$queryRaw`SELECT id FROM contracted_service WHERE id = ${id}::uuid FOR UPDATE`;
    }
    const service = await tx.contractedService.findFirst({
      where: { id, deletedAt: options.deleted ? { not: null } : null },
    });
    if (!service) throw new AppError(ErrorCode.notFound);
    if (!this.access.allows(ctx, 'services.view', service)) throw new AppError(ErrorCode.notFound);
    this.access.assert(ctx, permission, service);
    return service;
  }

  allows(ctx: AccessContext, permission: PermissionKey, record: RecordAccess): boolean {
    return this.access.allows(ctx, permission, record);
  }

  has(ctx: AccessContext, permission: PermissionKey): boolean {
    return this.access.has(ctx, permission);
  }
}
