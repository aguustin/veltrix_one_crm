import { Injectable } from '@nestjs/common';
import { ErrorCode, type OpportunityRef, type PermissionKey } from '@crm/contracts';
import type { Opportunity, Prisma } from '@crm/db';
import type { Tx } from '../../core/db/prisma.service';
import { AppError } from '../../core/errors/app-error';
import { AccessService, type AccessContext } from '../access/access.service';
import { isWithinScope, type RecordAccess } from '../access/evaluate';

/**
 * Acceso a oportunidades: el alcance del rol sobre su responsable y equipo (docs/arquitectura.md §9.2).
 * Las oportunidades no se comparten.
 */
@Injectable()
export class OpportunityAccess {
  constructor(private readonly access: AccessService) {}

  current(): AccessContext {
    return this.access.current();
  }

  /** Filtro obligatorio de todo listado de oportunidades. Combinar dentro de `AND: [...]`. */
  where(
    ctx: AccessContext,
    permission: PermissionKey = 'opportunities.view',
  ): Prisma.OpportunityWhereInput {
    return this.access.predicate(ctx, permission) as Prisma.OpportunityWhereInput;
  }

  /** Carga una oportunidad, comprueba el permiso y, si se va a modificar, lo bloquea. */
  async load(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    permission: PermissionKey = 'opportunities.view',
    options: { lock?: boolean; deleted?: boolean } = {},
  ): Promise<Opportunity> {
    if (options.lock) {
      // Serializa las escrituras sobre la misma oportunidad.
      await tx.$queryRaw`SELECT id FROM opportunity WHERE id = ${id}::uuid FOR UPDATE`;
    }
    const opportunity = await tx.opportunity.findFirst({
      where: { id, deletedAt: options.deleted ? { not: null } : null },
    });
    if (!opportunity) throw new AppError(ErrorCode.notFound);
    // Quien no lo ve no debe saber que existe.
    if (!this.access.allows(ctx, 'opportunities.view', opportunity))
      throw new AppError(ErrorCode.notFound);
    this.access.assert(ctx, permission, opportunity);
    return opportunity;
  }

  record(o: Pick<Opportunity, 'ownerId' | 'teamId'>): RecordAccess {
    return { ownerId: o.ownerId, teamId: o.teamId };
  }

  allows(ctx: AccessContext, permission: PermissionKey, record: RecordAccess): boolean {
    return this.access.allows(ctx, permission, record);
  }

  has(ctx: AccessContext, permission: PermissionKey): boolean {
    return this.access.has(ctx, permission);
  }

  /** Nombre de las oportunidades indicadas; fuera de alcance, `restricted` (D25). Omite las eliminadas. */
  async refs(
    tx: Tx,
    ctx: AccessContext,
    ids: Iterable<string | null | undefined>,
  ): Promise<Map<string, OpportunityRef>> {
    const wanted = [...new Set([...ids].filter((id): id is string => Boolean(id)))];
    if (wanted.length === 0) return new Map();
    const rows = await tx.opportunity.findMany({
      where: { id: { in: wanted }, deletedAt: null },
      select: { id: true, name: true, ownerId: true, teamId: true },
    });
    const { scope } = ctx.permissions['opportunities.view'];
    return new Map(
      rows.map((r) => [
        r.id,
        {
          id: r.id,
          name: r.name,
          restricted: scope === 'none' || !isWithinScope(scope, ctx, r),
        },
      ]),
    );
  }
}
