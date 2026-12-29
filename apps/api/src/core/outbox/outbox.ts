import { Inject, Injectable } from '@nestjs/common';
import type { DomainEventType } from '@crm/contracts';
import { newId, type Clock } from '@crm/shared';
import type { Prisma } from '@crm/db';
import { CLOCK } from '../clock/clock';
import { requestContext } from '../context/request-context';
import { currentOrganizationId, type Tx } from '../db/prisma.service';
import { writeBatch } from '../db/write-batch';

export interface DomainEventInput {
  eventType: DomainEventType;
  entityType: string;
  entityId: string;
  payload?: Prisma.InputJsonObject;
  schemaVersion?: number;
}

/**
 * Escritura de eventos de dominio en la misma transacción que el cambio (patrón outbox).
 * El dispatcher del worker los publica en BullMQ; ver OutboxDispatcher.
 */
@Injectable()
export class Outbox {
  constructor(@Inject(CLOCK) private readonly clock: Clock) {}

  async record(tx: Tx, input: DomainEventInput): Promise<string> {
    const organizationId = currentOrganizationId();
    const ctx = requestContext.get();
    const id = newId();
    const data = {
      id,
      occurredAt: this.clock.now(),
      organizationId,
      eventType: input.eventType,
      schemaVersion: input.schemaVersion ?? 1,
      entityType: input.entityType,
      entityId: input.entityId,
      actorType: ctx?.actorType ?? 'system',
      actorId: ctx?.actorId ?? null,
      requestId: ctx?.requestId ?? null,
      payload: input.payload ?? {},
      automationDepth: ctx?.automation?.depth ?? 0,
      automationRuleId: ctx?.automation?.ruleId ?? null,
    } satisfies Prisma.DomainEventCreateManyInput;
    const batch = writeBatch.current();
    if (batch) batch.events.push(data);
    else await tx.domainEvent.create({ data });
    return id;
  }
}
