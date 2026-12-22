import { Injectable } from '@nestjs/common';
import type { AuditFilters, AuditPage, AuditQuery, AuditRow } from '@crm/contracts';
import type { AuditLog, Prisma } from '@crm/db';
import { startOfDay } from '@crm/shared';
import { keyset } from '../../core/db/keyset';
import type { Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AccessService, type AccessContext } from '../access/access.service';
import { LookupsService } from '../customization/lookups.service';

type Json = Record<string, unknown>;

/** Consulta de la auditoría (M17). Sólo lectura: la tabla no admite cambios ni borrados. */
@Injectable()
export class AuditLogService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly lookups: LookupsService,
  ) {}

  query(query: AuditQuery): Promise<AuditPage> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const { timezone } = await tx.orgSettings.findFirstOrThrow({ select: { timezone: true } });
      const where = this.where(query, timezone);
      const page = keyset(
        [{ field: 'occurredAt', dir: 'desc', date: true }],
        query.cursor,
        query.limit,
      );
      const rows = await tx.auditLog.findMany({
        where: page.where ? { AND: [where, page.where as Prisma.AuditLogWhereInput] } : where,
        orderBy: page.orderBy as Prisma.AuditLogOrderByWithRelationInput[],
        take: page.take,
      });
      const { items, nextCursor } = page.page(rows);
      return { items: await this.rows(tx, ctx, items), nextCursor };
    });
  }

  /** Filas para mostrar o exportar, con los campos sensibles enmascarados según quien consulta. */
  async rows(tx: Tx, ctx: AccessContext, rows: AuditLog[]): Promise<AuditRow[]> {
    const members = await this.lookups.memberRefs(
      tx,
      rows.filter((r) => r.actorType === 'member').map((r) => r.actorId),
    );
    const masked = await this.maskedKeys(tx, ctx);
    return rows.map((r) => ({
      id: r.id,
      occurredAt: r.occurredAt.toISOString(),
      actorType: r.actorType,
      actor: members.get(r.actorId ?? '') ?? null,
      category: r.category,
      action: r.action,
      entityType: r.entityType,
      entityId: r.entityId,
      changes: Object.fromEntries(
        Object.entries((r.changes ?? {}) as Json).map(([k, v]) => [
          k,
          masked.has(k) ? { masked: true } : v,
        ]),
      ),
      context: (r.context as Json | null) ?? null,
      requestId: r.requestId,
      ip: r.ip,
      userAgent: r.userAgent,
    }));
  }

  where(query: AuditFilters, timezone: string): Prisma.AuditLogWhereInput {
    return {
      AND: [
        query.view === 'security' ? { category: { in: ['security', 'permissions'] } } : {},
        query.from ? { occurredAt: { gte: startOfDay(query.from, timezone) } } : {},
        query.to ? { occurredAt: { lt: startOfDay(query.to, timezone, 1) } } : {},
        query.actorType ? { actorType: query.actorType } : {},
        query.actorId ? { actorId: query.actorId } : {},
        query.category ? { category: query.category } : {},
        query.entityType ? { entityType: query.entityType } : {},
        query.entityId ? { entityId: query.entityId } : {},
        query.action ? { action: { startsWith: query.action } } : {},
      ],
    };
  }

  /**
   * D26: sin `fields.sensitive.view`, los valores de campos personalizados sensibles se enmascaran.
   * Se enmascara toda clave marcada como sensible en cualquier entidad (criterio conservador).
   */
  private async maskedKeys(tx: Tx, ctx: AccessContext): Promise<Set<string>> {
    if (this.access.has(ctx, 'fields.sensitive.view')) return new Set();
    const defs = await tx.customFieldDefinition.findMany({
      where: { isSensitive: true },
      select: { key: true },
    });
    return new Set(defs.map((d) => `customFields.${d.key}`));
  }
}
