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
  source?: { type: 'note' | 'file' | 'party' | 'activity'; id: string };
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
    await tx.timelineEntry.create({
      data: {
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

  /** Quita las entradas de un origen que dejó de corresponder (p. ej. una actividad reabierta). */
  async remove(tx: Tx, type: 'activity', id: string): Promise<void> {
    await tx.timelineEntry.deleteMany({ where: { sourceType: type, sourceId: id } });
  }
}

@Module({ providers: [TimelineRecorder], exports: [TimelineRecorder] })
export class TimelineModule {}
