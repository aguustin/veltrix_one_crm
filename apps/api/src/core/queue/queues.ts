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
  /** E11: ejecuciones de reglas de automatización. */
  automations: 'automations',
  /** E14: entregas de webhooks (HTTP a terceros, con reintentos). */
  webhooks: 'webhooks',
  /** E15: sincronización de buzones de Gmail y Outlook (HTTP a los proveedores). */
  mailbox: 'mailbox',
  /** E16: envío y recepción de WhatsApp (HTTP a la Cloud API de Meta). */
  whatsapp: 'whatsapp',
} as const;

export type QueueName = (typeof QueueName)[keyof typeof QueueName];

/** BullMQ no admite ':' en ids personalizados. */
export function jobId(...parts: string[]): string {
  return parts.map((p) => p.replaceAll(':', '_')).join('__');
}
