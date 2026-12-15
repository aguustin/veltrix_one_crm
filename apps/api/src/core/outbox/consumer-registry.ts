import { Injectable } from '@nestjs/common';
import type { DomainEvent } from '@crm/db';
import type { Tx } from '../db/prisma.service';

/**
 * Consumidor de eventos de dominio. `handle` corre dentro de la transacción de tenant que registra
 * el recibo (consumer_receipt): sus efectos en base de datos ocurren exactamente una vez.
 * Efectos externos (colas, HTTP) deben ser idempotentes.
 */
export interface EventConsumer {
  /** Nombre estable `<módulo>.<propósito>`; forma parte de la clave de idempotencia. */
  name: string;
  eventTypes: readonly string[];
  handle(event: DomainEvent, tx: Tx): Promise<void>;
}

@Injectable()
export class ConsumerRegistry {
  private readonly consumers = new Map<string, EventConsumer>();

  register(consumer: EventConsumer): void {
    if (this.consumers.has(consumer.name))
      throw new Error(`Consumidor duplicado: ${consumer.name}`);
    this.consumers.set(consumer.name, consumer);
  }

  get(name: string): EventConsumer | undefined {
    return this.consumers.get(name);
  }

  forEvent(eventType: string): EventConsumer[] {
    return [...this.consumers.values()].filter((c) => c.eventTypes.includes(eventType));
  }
}
