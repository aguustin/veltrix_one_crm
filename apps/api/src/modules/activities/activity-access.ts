import { Inject, Injectable } from '@nestjs/common';
import { ErrorCode, type PermissionKey } from '@crm/contracts';
import type { Activity, Prisma } from '@crm/db';
import type { Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import type { Tx } from '../../core/db/prisma.service';
import { AppError } from '../../core/errors/app-error';
import { AccessService, type AccessContext } from '../access/access.service';
import { PartyAccess } from '../customers/party-access';
import { LeadAccess } from '../leads/lead-access';
import { OpportunityAccess } from '../sales/opportunity-access';

type Where = Prisma.ActivityWhereInput;

/** Plazo en el que quien cargó una actividad puede deshacerla aunque su rol no elimine. */
const UNDO_MS = 10 * 60 * 1000;

/**
 * Acceso a actividades (docs/arquitectura.md §9): la ve su responsable, quien participa, quien tiene
 * alcance sobre el responsable o su equipo y quien ve alguno de los registros vinculados.
 *
 * Una tarea personal —sin registros vinculados— sólo la ve su responsable (D34).
 */
@Injectable()
export class ActivityAccess {
  constructor(
    private readonly access: AccessService,
    private readonly parties: PartyAccess,
    private readonly leads: LeadAccess,
    private readonly opportunities: OpportunityAccess,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  current(): AccessContext {
    return this.access.current();
  }

  /** Filtro obligatorio de toda lectura. Combinar dentro de `AND: [...]`. */
  where(ctx: AccessContext): Where {
    if (!ctx.role) throw new AppError(ErrorCode.roleRequired);
    if (!this.access.has(ctx, 'activities.view')) return { id: { in: [] } };
    return {
      OR: [
        { ownerId: ctx.memberId, links: { none: {} } },
        {
          // Si todos sus registros están en la papelera, la actividad espera con ellos.
          links: {
            some: {
              OR: [
                { party: { deletedAt: null } },
                { lead: { deletedAt: null } },
                { opportunity: { deletedAt: null } },
              ],
            },
          },
          OR: [
            { ownerId: ctx.memberId },
            { participants: { some: { memberId: ctx.memberId } } },
            this.access.predicate(ctx, 'activities.view') as Where,
            { links: { some: { party: { AND: [this.parties.where(ctx), { deletedAt: null }] } } } },
            { links: { some: { lead: { AND: [this.leads.where(ctx), { deletedAt: null }] } } } },
            {
              links: {
                some: {
                  opportunity: { AND: [this.opportunities.where(ctx), { deletedAt: null }] },
                },
              },
            },
          ],
        },
      ],
    };
  }

  /** Carga una actividad visible y, si se indica, comprueba el permiso para modificarla. */
  async load(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    permission?: PermissionKey,
    options: { deleted?: boolean } = {},
  ): Promise<Activity & { personal: boolean }> {
    if (permission) await tx.$queryRaw`SELECT id FROM activity WHERE id = ${id}::uuid FOR UPDATE`;
    const found = await tx.activity.findFirst({
      where: { AND: [this.where(ctx), { id, deletedAt: options.deleted ? { not: null } : null }] },
      include: { _count: { select: { links: true } } },
    });
    if (!found) throw new AppError(ErrorCode.notFound);
    const { _count, ...activity } = found;
    const personal = _count.links === 0;
    if (permission && !this.allows(ctx, permission, { ...activity, personal })) {
      throw new AppError(ErrorCode.forbidden);
    }
    return { ...activity, personal };
  }

  allows(
    ctx: AccessContext,
    permission: PermissionKey,
    a: { ownerId: string; teamId: string | null; personal: boolean },
  ): boolean {
    // Una tarea personal la administra por completo su responsable, salvo asignarla a otro.
    if (a.personal) return a.ownerId === ctx.memberId && permission !== 'activities.assign';
    return this.access.allows(ctx, permission, {
      ownerId: a.ownerId,
      teamId: a.teamId,
      shared: 'read',
    });
  }

  /** Deshacer un registro recién cargado no exige el permiso de eliminar. */
  canDelete(
    ctx: AccessContext,
    a: Pick<Activity, 'ownerId' | 'teamId' | 'createdBy' | 'createdAt'> & { personal: boolean },
  ): boolean {
    return (
      this.allows(ctx, 'activities.delete', a) ||
      (a.createdBy === ctx.memberId &&
        this.clock.now().getTime() - a.createdAt.getTime() < UNDO_MS &&
        this.allows(ctx, 'activities.edit', a))
    );
  }

  has(ctx: AccessContext, permission: PermissionKey): boolean {
    return this.access.has(ctx, permission);
  }

  predicate(ctx: AccessContext): Where {
    return this.access.predicate(ctx, 'activities.view') as Where;
  }
}
