import { Injectable } from '@nestjs/common';
import { ErrorCode, type LeadRef, type PermissionKey } from '@crm/contracts';
import type { Lead, Prisma } from '@crm/db';
import type { Tx } from '../../core/db/prisma.service';
import { AppError } from '../../core/errors/app-error';
import { AccessService, type AccessContext } from '../access/access.service';
import { isWithinScope, type RecordAccess } from '../access/evaluate';

/**
 * Acceso a leads: el alcance del rol sobre su responsable y equipo (docs/arquitectura.md §9.2).
 * Los leads no se comparten.
 */
@Injectable()
export class LeadAccess {
  constructor(private readonly access: AccessService) {}

  current(): AccessContext {
    return this.access.current();
  }

  /** Filtro obligatorio de todo listado de leads. Combinar dentro de `AND: [...]`. */
  where(ctx: AccessContext, permission: PermissionKey = 'leads.view'): Prisma.LeadWhereInput {
    return this.access.predicate(ctx, permission) as Prisma.LeadWhereInput;
  }

  /** Carga un lead, comprueba el permiso y, si se va a modificar, lo bloquea. */
  async load(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    permission: PermissionKey = 'leads.view',
    options: { lock?: boolean; deleted?: boolean } = {},
  ): Promise<Lead> {
    if (options.lock) {
      // Serializa las escrituras sobre el mismo lead.
      await tx.$queryRaw`SELECT id FROM lead WHERE id = ${id}::uuid FOR UPDATE`;
    }
    const lead = await tx.lead.findFirst({
      where: { id, deletedAt: options.deleted ? { not: null } : null },
    });
    if (!lead) throw new AppError(ErrorCode.notFound);
    // Quien no lo ve no debe saber que existe.
    if (!this.access.allows(ctx, 'leads.view', lead)) throw new AppError(ErrorCode.notFound);
    this.access.assert(ctx, permission, lead);
    return lead;
  }

  record(lead: Pick<Lead, 'ownerId' | 'teamId'>): RecordAccess {
    return { ownerId: lead.ownerId, teamId: lead.teamId };
  }

  allows(ctx: AccessContext, permission: PermissionKey, lead: RecordAccess): boolean {
    return this.access.allows(ctx, permission, lead);
  }

  has(ctx: AccessContext, permission: PermissionKey): boolean {
    return this.access.has(ctx, permission);
  }

  /** Nombre de los leads indicados; fuera de alcance, `restricted` (D25). Omite los eliminados. */
  async refs(
    tx: Tx,
    ctx: AccessContext,
    ids: Iterable<string | null | undefined>,
  ): Promise<Map<string, LeadRef>> {
    const wanted = [...new Set([...ids].filter((id): id is string => Boolean(id)))];
    if (wanted.length === 0) return new Map();
    const rows = await tx.lead.findMany({
      where: { id: { in: wanted }, deletedAt: null },
      select: { id: true, displayName: true, ownerId: true, teamId: true },
    });
    const { scope } = ctx.permissions['leads.view'];
    return new Map(
      rows.map((r) => [
        r.id,
        {
          id: r.id,
          name: r.displayName,
          restricted: scope === 'none' || !isWithinScope(scope, ctx, r),
        },
      ]),
    );
  }
}
