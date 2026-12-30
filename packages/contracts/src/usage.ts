import { z } from 'zod';

/**
 * E19 (D43): uso de la PWA para evaluar una aplicación nativa. Se guarda agregado por organización,
 * día, tipo de dispositivo, sistema, modo y acción. No identifica personas, registros ni navegadores.
 * Definiciones de los indicadores: docs/indicadores.md §3.7.
 */
export const USAGE_EVENTS = [
  /** Una vez por día y por navegador que abre el CRM. */
  'active',
  /** Ficha de cliente, lead u oportunidad abierta. */
  'record_viewed',
  'my_day_opened',
  'activity_created',
  'lead_created',
  /** Llamada iniciada desde un enlace de teléfono del CRM. */
  'call_started',
  /** Página mostrada sin conexión con datos guardados en el dispositivo. */
  'offline_view',
  'app_installed',
] as const;
export const UsageEvent = z.enum(USAGE_EVENTS);
export type UsageEvent = z.infer<typeof UsageEvent>;

export const UsageDevice = z.enum(['mobile', 'tablet', 'desktop']);
export type UsageDevice = z.infer<typeof UsageDevice>;
export const UsageOs = z.enum(['ios', 'android', 'other']);
export type UsageOs = z.infer<typeof UsageOs>;
export const UsageMode = z.enum(['installed', 'browser']);
export type UsageMode = z.infer<typeof UsageMode>;

/** Lote que envía el navegador. `day` es la fecha local en que ocurrió (llegan tarde si no había conexión). */
export const RecordUsageSchema = z
  .object({
    device: UsageDevice,
    os: UsageOs,
    mode: UsageMode,
    items: z
      .array(
        z
          .object({
            day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
            event: UsageEvent,
            count: z.number().int().min(1).max(100),
          })
          .strict(),
      )
      .min(1)
      .max(50),
  })
  .strict();
export type RecordUsage = z.infer<typeof RecordUsageSchema>;

/** Días hacia atrás que se aceptan (lo acumulado sin conexión) y retención. */
export const USAGE_LIMITS = { backfillDays: 7, retentionDays: 400 } as const;
