import { Inject, Injectable } from '@nestjs/common';
import { ErrorCode, type CustomerRef, type PermissionKey } from '@crm/contracts';
import type { Party, Prisma } from '@crm/db';
import type { Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import type { Tx } from '../../core/db/prisma.service';
import { AppError } from '../../core/errors/app-error';
import { AccessService, type AccessContext } from '../access/access.service';
import { isWithinScope, type RecordAccess } from '../access/evaluate';

type Grantee = Prisma.RecordShareWhereInput;

/** Acceso a registros de cliente: alcance del rol más los compartidos (docs/arquitectura.md §9.2). */
@Injectable()
export class PartyAccess {
  constructor(
    private readonly access: AccessService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  current(): AccessContext {
    return this.access.current();
  }

  /** Filtro obligatorio de todo listado de clientes. Combinar dentro de `AND: [...]`. */
  where(ctx: AccessContext, permission: PermissionKey = 'customers.view'): Prisma.PartyWhereInput {
    const base = this.access.predicate(ctx, permission);
    if (!base.OR) return base;
    const isEdit = permission.endsWith('.edit');
    if (!isEdit && !permission.endsWith('.view')) return base;
    return {
      OR: [
        ...base.OR,
        { shares: { some: { ...this.grantee(ctx), ...(isEdit ? { access: 'edit' } : {}) } } },
      ],
    };
  }

  /** Carga un registro activo, comprueba el permiso y, si se va a modificar, lo bloquea. */
  async load(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    permission: PermissionKey = 'customers.view',
    options: { lock?: boolean; deleted?: boolean } = {},
  ): Promise<{ party: Party; record: RecordAccess }> {
    if (options.lock) {
      // Serializa las escrituras sobre el mismo registro.
      await tx.$queryRaw`SELECT id FROM party WHERE id = ${id}::uuid FOR UPDATE`;
    }
    const party = await tx.party.findFirst({
      where: { id, deletedAt: options.deleted ? { not: null } : null },
    });
    if (!party) throw new AppError(ErrorCode.notFound);
    const record = await this.record(tx, ctx, party);
    this.access.assert(ctx, permission, record);
    return { party, record };
  }

  async record(
    tx: Tx,
    ctx: AccessContext,
    party: { id: string; ownerId: string; teamId: string | null },
  ): Promise<RecordAccess> {
    const shares = await tx.recordShare.findMany({
      where: { partyId: party.id, ...this.grantee(ctx) },
      select: { access: true },
    });
    const shared = shares.some((s) => s.access === 'edit') ? 'edit' : shares.length ? 'read' : null;
    return { ownerId: party.ownerId, teamId: party.teamId, shared };
  }

  allows(ctx: AccessContext, permission: PermissionKey, record: RecordAccess): boolean {
    return this.access.allows(ctx, permission, record);
  }

  has(ctx: AccessContext, permission: PermissionKey): boolean {
    return this.access.has(ctx, permission);
  }

  /**
   * Nombre y tipo de los registros indicados. Los que están fuera de alcance se marcan como
   * `restricted` (D25); los eliminados se omiten y los fusionados apuntan al que los absorbió.
   */
  async refs(
    tx: Tx,
    ctx: AccessContext,
    ids: Iterable<string | null | undefined>,
  ): Promise<Map<string, CustomerRef>> {
    const wanted = [...new Set([...ids].filter((id): id is string => Boolean(id)))];
    if (wanted.length === 0) return new Map();
    const select = {
      id: true,
      kind: true,
      displayName: true,
      ownerId: true,
      teamId: true,
      deletedAt: true,
      shares: { where: this.grantee(ctx), select: { id: true } },
    } satisfies Prisma.PartySelect;
    const rows = await tx.party.findMany({
      where: { id: { in: wanted } },
      select: { ...select, mergedInto: { select } },
    });
    const { scope } = ctx.permissions['customers.view'];
    const out = new Map<string, CustomerRef>();
    for (const row of rows) {
      const target = row.mergedInto ?? row;
      if (target.deletedAt) continue;
      const visible =
        scope !== 'none' && (target.shares.length > 0 || isWithinScope(scope, ctx, target));
      out.set(row.id, {
        id: target.id,
        kind: target.kind,
        name: target.displayName,
        restricted: !visible,
      });
    }
    return out;
  }

  private grantee(ctx: AccessContext): Grantee {
    return {
      AND: [
        { OR: [{ memberId: ctx.memberId }, { teamId: { in: [...ctx.teamIds] } }] },
        { OR: [{ expiresAt: null }, { expiresAt: { gt: this.clock.now() } }] },
      ],
    };
  }
}
