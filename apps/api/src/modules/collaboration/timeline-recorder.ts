import { Inject, Injectable, Module } from '@nestjs/common';
import type { TimelineType } from '@crm/contracts';
import type { Prisma } from '@crm/db';
import { newId, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { requestContext } from '../../core/context/request-context';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';

export interface TimelineInput {
  type: TimelineType;
  /** Registros en cuya línea de tiempo aparece. */
  partyIds: string[];
  payload?: Prisma.InputJsonObject;
  source?: { type: 'note' | 'file' | 'party'; id: string };
  /** Sólo visible para este miembro (notas privadas). */
  privateTo?: string;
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
    const occurredAt = this.clock.now();
    await tx.timelineEntry.create({
      data: {
        id,
        organizationId,
        occurredAt,
        entryType: input.type,
        actorType: ctx?.actorType ?? 'system',
        actorId: ctx?.actorId ?? null,
        sourceType: input.source?.type ?? null,
        sourceId: input.source?.id ?? null,
        payload: input.payload ?? {},
        authorPrivateMemberId: input.privateTo ?? null,
      },
    });
    await tx.timelineEntryLink.createMany({
      data: [...new Set(input.partyIds)].map((partyId) => ({
        organizationId,
        entryId: id,
        occurredAt,
        partyId,
      })),
    });
  }
}

@Module({ providers: [TimelineRecorder], exports: [TimelineRecorder] })
export class TimelineModule {}
