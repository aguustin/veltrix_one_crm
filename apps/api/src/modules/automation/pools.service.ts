import { Injectable } from '@nestjs/common';
import { ErrorCode, type PoolDto, type SavePool } from '@crm/contracts';
import type { AssignmentPool, Prisma } from '@crm/db';
import { newId } from '@crm/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { AccessService } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { LookupsService } from '../customization/lookups.service';

interface PoolMember {
  memberId: string;
  weight: number;
  active: boolean;
}

const invalid = (path: string, code: string) =>
  new AppError(ErrorCode.validationFailed, undefined, [{ path, code }]);

/**
 * Grupos de reparto de leads (docs/arquitectura.md §12). Round-robin o ponderado; el estado se
 * guarda en el grupo y se lee bajo bloqueo, así dos asignaciones simultáneas no eligen a la misma
 * persona dos veces. D20: sólo cuenta quien está activo en el grupo (y en el CRM).
 */
@Injectable()
export class PoolsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly lookups: LookupsService,
  ) {}

  list(): Promise<{ items: PoolDto[] }> {
    const ctx = this.access.current();
    this.access.assert(ctx, 'automations.view');
    return this.tenantDb.run(async (tx) => {
      const pools = await tx.assignmentPool.findMany({
        where: { deletedAt: null },
        orderBy: { name: 'asc' },
      });
      return { items: await this.dtos(tx, pools) };
    });
  }

  save(id: string | null, input: SavePool): Promise<PoolDto> {
    const ctx = this.access.current();
    this.access.assert(ctx, 'automations.manage');
    return this.tenantDb.run(async (tx) => {
      await this.assertMembers(
        tx,
        input.members.map((m) => m.memberId),
      );
      const members = input.members as unknown as Prisma.InputJsonValue;
      let pool: AssignmentPool;
      if (id) {
        const current = await this.load(tx, id);
        if (input.version !== undefined && current.version !== input.version) {
          throw new AppError(ErrorCode.versionConflict);
        }
        const changed = current.strategy !== input.strategy;
        pool = await tx.assignmentPool.update({
          where: { id },
          data: {
            name: input.name,
            strategy: input.strategy,
            members,
            // Otra estrategia empieza de cero; otra lista conserva la posición.
            ...(changed ? { cursor: -1, state: {} } : {}),
            updatedBy: ctx.memberId,
            version: { increment: 1 },
          },
        });
      } else {
        pool = await tx.assignmentPool.create({
          data: {
            id: newId(),
            organizationId: currentOrganizationId(),
            name: input.name,
            strategy: input.strategy,
            members,
            updatedBy: ctx.memberId,
          },
        });
      }
      await this.audit.record(tx, {
        category: 'automation',
        action: id ? 'assignment_pool.updated' : 'assignment_pool.created',
        entityType: 'assignment_pool',
        entityId: pool.id,
        context: { name: input.name, strategy: input.strategy, members: input.members.length },
      });
      return (await this.dtos(tx, [pool]))[0] as PoolDto;
    });
  }

  delete(id: string): Promise<void> {
    const ctx = this.access.current();
    this.access.assert(ctx, 'automations.manage');
    return this.tenantDb.run(async (tx) => {
      await this.load(tx, id);
      const used = await this.usedBy(tx, [id]);
      if ((used.get(id) ?? []).length > 0) {
        throw new AppError(ErrorCode.conflict, undefined, [{ path: 'id', code: 'in_use' }]);
      }
      await tx.assignmentPool.update({ where: { id }, data: { deletedAt: new Date() } });
      await this.audit.record(tx, {
        category: 'automation',
        action: 'assignment_pool.deleted',
        entityType: 'assignment_pool',
        entityId: id,
      });
    });
  }

  /**
   * Próxima persona del grupo. Bloquea la fila del grupo hasta el final de la transacción: las
   * asignaciones concurrentes esperan su turno. null si no queda nadie activo. `preview` (probar una
   * regla) dice a quién le tocaría sin bloquear ni avanzar.
   */
  async next(tx: Tx, poolId: string, preview = false): Promise<string | null> {
    if (!preview) {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM assignment_pool WHERE id = ${poolId}::uuid AND deleted_at IS NULL FOR UPDATE`;
      if (locked.length === 0) return null;
    }
    const pool = await tx.assignmentPool.findFirst({ where: { id: poolId, deletedAt: null } });
    if (!pool) return null;
    const listed = pool.members as unknown as PoolMember[];
    const activeMembers = new Set(
      (
        await tx.member.findMany({
          where: {
            id: { in: listed.map((m) => m.memberId) },
            status: 'active',
            roleId: { not: null },
          },
          select: { id: true },
        })
      ).map((m) => m.id),
    );
    const eligible = (m: PoolMember) => m.active && activeMembers.has(m.memberId);
    if (!listed.some(eligible)) return null;

    if (pool.strategy === 'round_robin') {
      for (let step = 1; step <= listed.length; step++) {
        const index = (pool.cursor + step) % listed.length;
        const m = listed[index] as PoolMember;
        if (!eligible(m)) continue;
        if (!preview) {
          await tx.assignmentPool.update({ where: { id: poolId }, data: { cursor: index } });
        }
        return m.memberId;
      }
      return null;
    }

    // Ponderado suave (smooth weighted round-robin): reparte en proporción a los pesos sin rachas.
    const state = { ...(pool.state as Record<string, number>) };
    const candidates = listed.filter(eligible);
    const total = candidates.reduce((sum, m) => sum + m.weight, 0);
    let best: PoolMember | null = null;
    for (const m of candidates) {
      state[m.memberId] = (state[m.memberId] ?? 0) + m.weight;
      if (!best || (state[m.memberId] as number) > (state[best.memberId] as number)) best = m;
    }
    if (!best) return null;
    state[best.memberId] = (state[best.memberId] as number) - total;
    if (!preview) await tx.assignmentPool.update({ where: { id: poolId }, data: { state } });
    return best.memberId;
  }

  async load(tx: Tx, id: string): Promise<AssignmentPool> {
    const pool = await tx.assignmentPool.findFirst({ where: { id, deletedAt: null } });
    if (!pool) throw new AppError(ErrorCode.notFound);
    return pool;
  }

  private async assertMembers(tx: Tx, ids: string[]): Promise<void> {
    const found = await tx.member.count({ where: { id: { in: ids }, status: 'active' } });
    if (found !== new Set(ids).size) throw invalid('members', 'not_found');
  }

  /** Reglas (no eliminadas) cuya versión vigente usa cada grupo. */
  private async usedBy(
    tx: Tx,
    ids: string[],
  ): Promise<Map<string, { id: string; name: string }[]>> {
    const rows = await tx.$queryRaw<{ pool_id: string; id: string; name: string }[]>`
      SELECT DISTINCT a->>'poolId' AS pool_id, r.id, r.name
        FROM automation_rule r
        JOIN automation_rule_version v ON v.id = r.current_version_id
        CROSS JOIN LATERAL jsonb_array_elements(v.actions) a
       WHERE r.deleted_at IS NULL AND a->>'type' = 'assign_owner'
         AND a->>'poolId' = ANY(${ids}::text[])`;
    const out = new Map<string, { id: string; name: string }[]>();
    for (const r of rows)
      out.set(r.pool_id, [...(out.get(r.pool_id) ?? []), { id: r.id, name: r.name }]);
    return out;
  }

  private async dtos(tx: Tx, pools: AssignmentPool[]): Promise<PoolDto[]> {
    const lists = pools.map((p) => p.members as unknown as PoolMember[]);
    const refs = await this.lookups.memberRefs(
      tx,
      lists.flat().map((m) => m.memberId),
    );
    const used = await this.usedBy(
      tx,
      pools.map((p) => p.id),
    );
    // Leads asignados por cada grupo: pasos de asignación exitosos que lo nombran.
    const counts = await tx.$queryRaw<{ pool_id: string; member_id: string; n: bigint }[]>`
      SELECT s.result->>'poolId' AS pool_id, s.result->>'ownerId' AS member_id, count(*) AS n
        FROM automation_run_step s
       WHERE s.action_type = 'assign_owner' AND s.status = 'succeeded'
         AND s.result->>'poolId' = ANY(${pools.map((p) => p.id)}::text[])
       GROUP BY 1, 2`;
    const assigned = (poolId: string, memberId: string) =>
      Number(counts.find((c) => c.pool_id === poolId && c.member_id === memberId)?.n ?? 0);
    return pools.map((p, i) => ({
      id: p.id,
      name: p.name,
      strategy: p.strategy,
      members: (lists[i] ?? []).map((m) => ({
        member: refs.get(m.memberId) ?? {
          id: m.memberId,
          name: '—',
          avatarUrl: null,
          isActive: false,
        },
        weight: m.weight,
        active: m.active,
        assigned: assigned(p.id, m.memberId),
      })),
      usedBy: used.get(p.id) ?? [],
      version: p.version,
      updatedAt: p.updatedAt.toISOString(),
    }));
  }
}
