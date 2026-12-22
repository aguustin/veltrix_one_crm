/** Colas de BullMQ. Los nombres son estables: cambiar uno requiere migrar trabajos pendientes. */
export const QueueName = {
  /** Consumo de eventos de dominio del outbox (un job por evento y consumidor). */
  domainEvents: 'domain-events',
  /** Eventos recibidos de la plataforma Veltrix (C08). */
  platformEvents: 'platform-events',
  /** Tareas de mantenimiento y programadas. */
  maintenance: 'maintenance',
  /** Tareas con hora (recordatorios, vencimientos): separadas para que nada largo las demore. */
  scheduled: 'scheduled',
  /** Correos del sistema. */
  email: 'email',
  /** Documentos generados (PDF de propuestas con Chromium). */
  documents: 'documents',
  /** Importaciones y exportaciones: pueden durar minutos. */
  exchange: 'exchange',
} as const;

export type QueueName = (typeof QueueName)[keyof typeof QueueName];

/** BullMQ no admite ':' en ids personalizados. */
export function jobId(...parts: string[]): string {
  return parts.map((p) => p.replaceAll(':', '_')).join('__');
}
