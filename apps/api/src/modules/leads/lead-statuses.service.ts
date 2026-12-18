import { Inject, Injectable } from '@nestjs/common';
import {
  DomainEventType,
  ErrorCode,
  type CreateLeadStatus,
  type LeadStatusCategory,
  type LeadStatusDto,
  type UpdateLeadStatus,
} from '@crm/contracts';
import type { LeadStatus, Prisma } from '@crm/db';
import { newId, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { Outbox } from '../../core/outbox/outbox';
import { AuditService } from '../audit/audit.service';
import { invalid } from '../customers/party-writer';
import { ensureLeadStatuses, toStatusDto } from './lead-status-defaults';

/**
 * Ciclo de vida de los leads. Siempre hay un estado inicial abierto y al menos un estado activo por
 * categoría. Convertido y descartado son únicos: los alcanza su acción.
 */
@Injectable()
export class LeadStatusesService {
  constructor(
    private readonly tenantDb: TenantDb,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
  ) {}

  list(): Promise<{ items: LeadStatusDto[] }> {
    return this.tenantDb.run(async (tx) => ({
      items: (await tx.leadStatus.findMany({ orderBy: [{ sort: 'asc' }, { id: 'asc' }] })).map(
        toStatusDto,
      ),
    }));
  }

  create(input: CreateLeadStatus): Promise<LeadStatusDto> {
    return this.tenantDb.run(async (tx) => {
      // Se ubica al final de su categoría, antes de las que siguen.
      const after = await tx.leadStatus.findFirst({
        where: { category: input.category },
        orderBy: { sort: 'desc' },
      });
      const sort = (after?.sort ?? 0) + 1;
      await tx.leadStatus.updateMany({
        where: { sort: { gte: sort } },
        data: { sort: { increment: 1 } },
      });
      const status = await tx.leadStatus.create({
        data: {
          id: newId(),
          organizationId: currentOrganizationId(),
          name: input.name,
          category: input.category,
          color: input.color,
          sort,
        },
      });
      await this.changed(tx, 'lead_status.created', status.id, { name: input.name });
      return toStatusDto(status);
    });
  }

  update(id: string, input: UpdateLeadStatus): Promise<LeadStatusDto> {
    return this.tenantDb.run(async (tx) => {
      await tx.$queryRaw`SELECT id FROM lead_status WHERE id = ${id}::uuid FOR UPDATE`;
      const status = await tx.leadStatus.findFirst({ where: { id } });
      if (!status) throw new AppError(ErrorCode.notFound);
      if (status.version !== input.version) throw new AppError(ErrorCode.versionConflict);
      if (input.isDefault) {
        if (status.category !== 'open' || status.archivedAt) throw invalid('isDefault', 'invalid');
        await tx.leadStatus.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
      }
      if (input.isArchived === true && !status.archivedAt) {
        if (status.isDefault) throw invalid('isArchived', 'default_status');
        const others = await tx.leadStatus.count({
          where: { category: status.category, archivedAt: null, id: { not: id } },
        });
        // Convertido y descartado son únicos; de los demás debe quedar al menos uno.
        if (others === 0 || ['converted', 'disqualified'].includes(status.category)) {
          throw invalid('isArchived', 'last_of_category');
        }
      }
      const saved = await tx.leadStatus.update({
        where: { id },
        data: {
          name: input.name,
          color: input.color,
          ...(input.isDefault ? { isDefault: true } : {}),
          ...(input.isArchived === undefined
            ? {}
            : { archivedAt: input.isArchived ? (status.archivedAt ?? this.clock.now()) : null }),
          version: { increment: 1 },
        },
      });
      await this.changed(tx, 'lead_status.updated', id, {
        ...(input.name ? { name: input.name } : {}),
        ...(input.isDefault ? { isDefault: true } : {}),
        ...(input.isArchived === undefined ? {} : { isArchived: input.isArchived }),
      });
      return toStatusDto(saved);
    });
  }

  /** Orden dentro de cada categoría; las categorías mantienen su secuencia. */
  reorder(ids: string[]): Promise<{ items: LeadStatusDto[] }> {
    return this.tenantDb.run(async (tx) => {
      const all = await tx.leadStatus.findMany({ orderBy: [{ sort: 'asc' }, { id: 'asc' }] });
      if (ids.length !== all.length || new Set(ids).size !== all.length) {
        throw invalid('ids', 'invalid');
      }
      const byId = new Map(all.map((s) => [s.id, s]));
      const order: Record<LeadStatusCategory, number> = {
        open: 0,
        qualified: 1,
        converted: 2,
        disqualified: 3,
      };
      const sorted = ids
        .map((id, i) => {
          const s = byId.get(id);
          if (!s) throw invalid('ids', 'not_found');
          return { s, i };
        })
        .sort((a, b) => order[a.s.category] - order[b.s.category] || a.i - b.i);
      for (const [i, { s }] of sorted.entries()) {
        if (s.sort !== i + 1) {
          await tx.leadStatus.update({ where: { id: s.id }, data: { sort: i + 1 } });
        }
      }
      await this.changed(tx, 'lead_status.reordered', null, {});
      return {
        items: (await tx.leadStatus.findMany({ orderBy: [{ sort: 'asc' }, { id: 'asc' }] })).map(
          toStatusDto,
        ),
      };
    });
  }

  /** Crea los estados iniciales que falten. Idempotente; parte del aprovisionamiento. */
  ensureDefaults(tx: Tx): Promise<void> {
    return ensureLeadStatuses(tx);
  }

  // ── Para el módulo de leads ──────────────────────────────────
  /** El estado activo de una categoría con acción propia (convertido o descartado). */
  async ofCategory(tx: Tx, category: LeadStatusCategory): Promise<LeadStatus> {
    const found = await tx.leadStatus.findFirst({
      where: { category, archivedAt: null },
      orderBy: { sort: 'asc' },
    });
    if (!found) throw new AppError(ErrorCode.conflict);
    return found;
  }

  async initial(tx: Tx): Promise<LeadStatus> {
    const found = await tx.leadStatus.findFirst({ where: { isDefault: true } });
    return found ?? this.ofCategory(tx, 'open');
  }

  /** Un estado elegible a mano: abierto o calificado, y activo. */
  async selectable(tx: Tx, id: string, path = 'statusId'): Promise<LeadStatus> {
    const status = await tx.leadStatus.findFirst({ where: { id, archivedAt: null } });
    if (!status) throw invalid(path, 'not_found');
    if (status.category !== 'open' && status.category !== 'qualified') {
      throw invalid(path, 'status_needs_action');
    }
    return status;
  }

  private async changed(
    tx: Tx,
    action: string,
    entityId: string | null,
    changes: Prisma.InputJsonObject,
  ): Promise<void> {
    await this.audit.record(tx, {
      category: 'administration',
      action,
      entityType: 'lead_status',
      entityId: entityId ?? currentOrganizationId(),
      changes,
    });
    // Los listados y formularios abiertos refrescan sus datos de referencia.
    await this.outbox.record(tx, {
      eventType: DomainEventType.settingsUpdated,
      entityType: 'lead_status',
      entityId: entityId ?? currentOrganizationId(),
      payload: {},
    });
  }
}
