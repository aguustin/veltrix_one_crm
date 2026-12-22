import { Inject, Injectable, Module } from '@nestjs/common';
import type { TimelineType } from '@crm/contracts';
import type { Prisma } from '@crm/db';
import { newId, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { requestContext } from '../../core/context/request-context';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { writeBatch } from '../../core/db/write-batch';

export interface TimelineInput {
  type: TimelineType;
  /** Clientes en cuya línea de tiempo aparece. */
  partyIds: string[];
  /** Leads en cuya línea de tiempo aparece. */
  leadIds?: string[];
  /** Oportunidades en cuya línea de tiempo aparece. */
  opportunityIds?: string[];
  payload?: Prisma.InputJsonObject;
  source?: {
    type: 'note' | 'file' | 'party' | 'activity' | 'opportunity' | 'proposal';
    id: string;
  };
  /** Sólo visible para este miembro (notas privadas). */
  privateTo?: string;
  /** Cuándo ocurrió, si no es ahora: una llamada registrada después. */
  occurredAt?: Date;
  /** Por defecto, quien hace el cambio. */
  memberId?: string | null;
}

/**
 * Inserta entradas en la línea de tiempo dentro de la transacción del cambio: se ven de inmediato y
 * no pueden faltar. El `payload` trae lo necesario para mostrarlas sin más consultas.
 */
@Injectable()
export class TimelineRecorder {
  constructor(@Inject(CLOCK) private readonly clock: Clock) {}

  async add(tx: Tx, input: TimelineInput): Promise<void> {
    const organizationId = currentOrganizationId();
    const ctx = requestContext.get();
    const id = newId();
    const occurredAt = input.occurredAt ?? this.clock.now();
    const entry = {
      id,
      organizationId,
      occurredAt,
      entryType: input.type,
      actorType: input.memberId ? 'member' : (ctx?.actorType ?? 'system'),
      actorId: input.memberId ?? ctx?.actorId ?? null,
      sourceType: input.source?.type ?? null,
      sourceId: input.source?.id ?? null,
      payload: input.payload ?? {},
      authorPrivateMemberId: input.privateTo ?? null,
    } satisfies Prisma.TimelineEntryCreateManyInput;
    const link = { organizationId, entryId: id, occurredAt };
    const links: Prisma.TimelineEntryLinkCreateManyInput[] = [
      ...[...new Set(input.partyIds)].map((partyId) => ({ ...link, id: newId(), partyId })),
      ...[...new Set(input.leadIds ?? [])].map((leadId) => ({ ...link, id: newId(), leadId })),
      ...[...new Set(input.opportunityIds ?? [])].map((opportunityId) => ({
        ...link,
        id: newId(),
        opportunityId,
      })),
    ];
    const batch = writeBatch.current();
    if (batch) {
      batch.entries.push(entry);
      batch.links.push(...links);
      return;
    }
    await tx.timelineEntry.create({ data: entry });
    await tx.timelineEntryLink.createMany({ data: links });
  }

  /** Quita las entradas de un origen que dejó de corresponder (p. ej. una actividad reabierta). */
  async remove(tx: Tx, type: 'activity', id: string): Promise<void> {
    await tx.timelineEntry.deleteMany({ where: { sourceType: type, sourceId: id } });
  }
}

@Module({ providers: [TimelineRecorder], exports: [TimelineRecorder] })
export class TimelineModule {}
