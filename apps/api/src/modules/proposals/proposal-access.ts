import { Injectable } from '@nestjs/common';
import { ErrorCode, type PermissionKey, type ProposalRef } from '@crm/contracts';
import type { Prisma, Proposal } from '@crm/db';
import type { Tx } from '../../core/db/prisma.service';
import { AppError } from '../../core/errors/app-error';
import { AccessService, type AccessContext } from '../access/access.service';
import { isWithinScope } from '../access/evaluate';

/**
 * Acceso a propuestas: el alcance del rol sobre su responsable y equipo. Quien fue designado
 * aprobador de alguna versión también la ve, aunque esté fuera de su alcance (F04 paso 3).
 */
@Injectable()
export class ProposalAccess {
  constructor(private readonly access: AccessService) {}

  current(): AccessContext {
    return this.access.current();
  }

  /** Filtro obligatorio de todo listado de propuestas. Combinar dentro de `AND: [...]`. */
  where(
    ctx: AccessContext,
    permission: PermissionKey = 'proposals.view',
  ): Prisma.ProposalWhereInput {
    const scoped = this.access.predicate(ctx, permission) as Prisma.ProposalWhereInput;
    // Alcance de toda la organización: `{}` dentro de un OR de Prisma no equivale a "todo", así que
    // se devuelve tal cual (si no, un administrador vería sólo lo que aprueba).
    if (permission !== 'proposals.view' || Object.keys(scoped).length === 0) return scoped;
    return { OR: [scoped, this.approverOf(ctx)] };
  }

  approverOf(ctx: AccessContext): Prisma.ProposalWhereInput {
    return { versions: { some: { approvals: { some: { approverMemberId: ctx.memberId } } } } };
  }

  /** Carga una propuesta, comprueba el permiso y, si se va a modificar, la bloquea. */
  async load(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    permission: PermissionKey = 'proposals.view',
    options: { lock?: boolean; deleted?: boolean } = {},
  ): Promise<Proposal> {
    if (options.lock) {
      await tx.$queryRaw`SELECT id FROM proposal WHERE id = ${id}::uuid FOR UPDATE`;
    }
    const proposal = await tx.proposal.findFirst({
      where: { id, deletedAt: options.deleted ? { not: null } : null },
    });
    if (!proposal) throw new AppError(ErrorCode.notFound);
    if (!(await this.visible(tx, ctx, proposal))) throw new AppError(ErrorCode.notFound);
    if (permission !== 'proposals.view') this.access.assert(ctx, permission, proposal);
    return proposal;
  }

  async visible(tx: Tx, ctx: AccessContext, p: Pick<Proposal, 'id' | 'ownerId' | 'teamId'>) {
    if (this.access.allows(ctx, 'proposals.view', p)) return true;
    if (!this.access.has(ctx, 'proposals.view')) return false;
    const approvals = await tx.proposalApproval.count({
      where: { approverMemberId: ctx.memberId, proposalVersion: { proposalId: p.id } },
    });
    return approvals > 0;
  }

  allows(ctx: AccessContext, permission: PermissionKey, p: Pick<Proposal, 'ownerId' | 'teamId'>) {
    return this.access.allows(ctx, permission, p);
  }

  has(ctx: AccessContext, permission: PermissionKey): boolean {
    return this.access.has(ctx, permission);
  }

  /** Número y título; fuera de alcance, `restricted` (D25). Omite las eliminadas. */
  async refs(
    tx: Tx,
    ctx: AccessContext,
    ids: Iterable<string | null | undefined>,
  ): Promise<Map<string, ProposalRef>> {
    const wanted = [...new Set([...ids].filter((id): id is string => Boolean(id)))];
    if (wanted.length === 0) return new Map();
    const rows = await tx.proposal.findMany({
      where: { id: { in: wanted }, deletedAt: null },
      select: { id: true, number: true, title: true, ownerId: true, teamId: true },
    });
    const { scope } = ctx.permissions['proposals.view'];
    const approver = new Set(
      (
        await tx.proposalApproval.findMany({
          where: {
            approverMemberId: ctx.memberId,
            proposalVersion: { proposalId: { in: wanted } },
          },
          select: { proposalVersion: { select: { proposalId: true } } },
        })
      ).map((a) => a.proposalVersion.proposalId),
    );
    return new Map(
      rows.map((r) => [
        r.id,
        {
          id: r.id,
          number: r.number,
          title: r.title,
          restricted: scope === 'none' || (!isWithinScope(scope, ctx, r) && !approver.has(r.id)),
        },
      ]),
    );
  }
}
