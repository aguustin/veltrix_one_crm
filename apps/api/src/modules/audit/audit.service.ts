import { Inject, Injectable } from '@nestjs/common';
import type { AuditCategory } from '@crm/contracts';
import type { Prisma } from '@crm/db';
import { newId, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { requestContext } from '../../core/context/request-context';
import { writeBatch } from '../../core/db/write-batch';
import { currentOrganizationId, onCommit, type Tx } from '../../core/db/prisma.service';

export interface AuditEntry {
  category: AuditCategory;
  /** `<entidad>.<acción>` p. ej. `member.preferences_updated`. */
  action: string;
  entityType: string;
  entityId?: string;
  /** Diferencias `{ campo: { from, to } }`. Nunca incluir secretos. */
  changes?: Prisma.InputJsonObject;
  context?: Prisma.InputJsonObject;
}

/** Auditoría append-only (docs/arquitectura.md §14). Se escribe en la transacción del cambio. */
/** E13: hecho auditado de un miembro, para detectar actividad sospechosa (exportaciones, bajas). */
export interface AuditedAction {
  organizationId: string;
  memberId: string;
  action: string;
}

@Injectable()
export class AuditService {
  private readonly watchers: ((a: AuditedAction) => void)[] = [];

  constructor(@Inject(CLOCK) private readonly clock: Clock) {}

  /** Se avisa al confirmarse la transacción; un error del observador no afecta al cambio. */
  watch(fn: (a: AuditedAction) => void): void {
    this.watchers.push(fn);
  }

  async record(tx: Tx, entry: AuditEntry): Promise<void> {
    const organizationId = currentOrganizationId();
    const ctx = requestContext.get();
    const data = {
      id: newId(),
      occurredAt: this.clock.now(),
      organizationId,
      actorType: ctx?.actorType ?? 'system',
      actorId: ctx?.actorId ?? null,
      category: entry.category,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      changes: entry.changes,
      context: entry.context,
      requestId: ctx?.requestId ?? null,
      ip: ctx?.ip ?? null,
      userAgent: ctx?.userAgent ?? null,
    } satisfies Prisma.AuditLogCreateManyInput;
    const batch = writeBatch.current();
    if (batch) batch.audit.push(data);
    else await tx.auditLog.create({ data });
    // E14: también lo que hace un cliente de API con su cuenta técnica.
    if (
      this.watchers.length > 0 &&
      (data.actorType === 'member' || data.actorType === 'api') &&
      data.actorId
    ) {
      const event = { organizationId, memberId: data.actorId, action: entry.action };
      onCommit(() => {
        for (const fn of this.watchers) fn(event);
      });
    }
  }
}

/** Calcula `{ campo: { from, to } }` sólo para los campos que cambian. */
export function diff<T extends Record<string, unknown>>(
  before: Partial<T>,
  after: Partial<T>,
): Prisma.InputJsonObject {
  const out: Record<string, Prisma.InputJsonValue> = {};
  for (const key of Object.keys(after)) {
    const from = before[key] ?? null;
    const to = after[key] ?? null;
    if (JSON.stringify(from) !== JSON.stringify(to)) {
      out[key] = { from: from as Prisma.InputJsonValue, to: to as Prisma.InputJsonValue };
    }
  }
  return out;
}
