import { Inject, Injectable } from '@nestjs/common';
import type { AuditCategory } from '@crm/contracts';
import type { Prisma } from '@crm/db';
import { newId, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { requestContext } from '../../core/context/request-context';
import { writeBatch } from '../../core/db/write-batch';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';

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
@Injectable()
export class AuditService {
  constructor(@Inject(CLOCK) private readonly clock: Clock) {}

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
