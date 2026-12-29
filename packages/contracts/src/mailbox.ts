import { z } from 'zod';

const Version = z.number().int().positive();

/**
 * E15: buzón de Gmail u Outlook de cada persona (decidido el 2026-12-29).
 * - Se registran sólo los mensajes con algún contacto conocido, o que siguen un hilo del CRM.
 *   Los internos no se registran, y cada persona puede excluir direcciones o dominios.
 * - Con el buzón conectado, lo que se envía desde el CRM sale desde esa cuenta. Si la conexión
 *   está rota, el envío falla y se avisa: nunca cambia de remitente sin que la persona lo sepa.
 */
export const MailboxProvider = z.enum(['google', 'microsoft']);
export type MailboxProvider = z.infer<typeof MailboxProvider>;

export const MailboxStatus = z.enum(['active', 'reauth_required']);
export type MailboxStatus = z.infer<typeof MailboxStatus>;

/** Funcionalidad del plan (DP04, `crm.integrations.*`). */
export const MAILBOX_FEATURE = 'crm.integrations.mailbox';
/** Historial que se trae al conectar. */
export const MAILBOX_BACKFILL_DAYS = 30;
export const MAILBOX_MAX_EXCLUSIONS = 200;

/** Una dirección (`ana@ejemplo.com`) o un dominio entero (`@ejemplo.com`). */
export const MailboxExclusion = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .regex(/^([^\s@]+@[^\s@]+\.[^\s@]+|@[^\s@]+\.[^\s@]+)$/);

export const MailboxConnectionSchema = z.object({
  provider: MailboxProvider,
  address: z.string(),
  status: MailboxStatus,
  connectedAt: z.string(),
  syncedFrom: z.string(),
  lastSyncedAt: z.string().nullable(),
  lastError: z.string().nullable(),
  exclusions: z.array(z.string()),
  version: Version,
});
export type MailboxConnection = z.infer<typeof MailboxConnectionSchema>;

export const MyMailboxSchema = z.object({
  /** Proveedores configurados en esta instalación e incluidos en el plan. Vacío: no se ofrece. */
  providers: z.array(MailboxProvider),
  connection: MailboxConnectionSchema.nullable(),
});
export type MyMailbox = z.infer<typeof MyMailboxSchema>;

export const StartMailboxConnectSchema = z.object({ provider: MailboxProvider }).strict();
export const MailboxConnectUrlSchema = z.object({ url: z.string() });
export const CompleteMailboxConnectSchema = z
  .object({ code: z.string().min(1).max(4000), state: z.string().min(1).max(500) })
  .strict();
export const UpdateMailboxSchema = z
  .object({
    exclusions: z.array(MailboxExclusion).max(MAILBOX_MAX_EXCLUSIONS),
    version: Version,
  })
  .strict();

export type StartMailboxConnect = z.infer<typeof StartMailboxConnectSchema>;
export type CompleteMailboxConnect = z.infer<typeof CompleteMailboxConnectSchema>;
export type UpdateMailbox = z.infer<typeof UpdateMailboxSchema>;
