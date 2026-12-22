import { AsyncLocalStorage } from 'node:async_hooks';
import type { Prisma } from '@crm/db';
import type { Tx } from './prisma.service';

/**
 * Agrupa, dentro de una transacción, las filas que se escriben "al costado" de cada cambio
 * (auditoría, eventos del outbox, línea de tiempo) y las inserta juntas al final, y recuerda
 * validaciones de sólo lectura repetidas. Lo usa la importación, que guarda muchos registros por
 * transacción: el resultado es el mismo que fila por fila, con muchas menos sentencias.
 *
 * Fuera de `writeBatch.run` nada cambia. Dentro, el código no debe leer auditoría, eventos ni
 * línea de tiempo escritos en la misma transacción (se insertan al terminar).
 */
export class WriteBatch {
  readonly audit: Prisma.AuditLogCreateManyInput[] = [];
  readonly events: Prisma.DomainEventCreateManyInput[] = [];
  readonly entries: Prisma.TimelineEntryCreateManyInput[] = [];
  readonly links: Prisma.TimelineEntryLinkCreateManyInput[] = [];
  private readonly memo = new Map<string, Promise<unknown>>();

  /** Resultado de una lectura que no cambia durante la transacción (p. ej. definiciones). */
  remember<T>(key: string, read: () => Promise<T>): Promise<T> {
    let value = this.memo.get(key) as Promise<T> | undefined;
    if (!value) {
      value = read();
      this.memo.set(key, value);
    }
    return value;
  }

  async flush(tx: Tx): Promise<void> {
    if (this.entries.length > 0) await tx.timelineEntry.createMany({ data: this.entries });
    if (this.links.length > 0) await tx.timelineEntryLink.createMany({ data: this.links });
    if (this.audit.length > 0) await tx.auditLog.createMany({ data: this.audit });
    if (this.events.length > 0) await tx.domainEvent.createMany({ data: this.events });
  }
}

const storage = new AsyncLocalStorage<WriteBatch>();

export const writeBatch = {
  current(): WriteBatch | undefined {
    return storage.getStore();
  },
  /** Ejecuta `fn` agrupando sus escrituras laterales; las inserta en `tx` antes de volver. */
  async run<T>(tx: Tx, fn: () => Promise<T>): Promise<T> {
    const batch = new WriteBatch();
    const result = await storage.run(batch, fn);
    await batch.flush(tx);
    return result;
  },
};
