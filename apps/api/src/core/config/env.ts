import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0', ''])
  .optional()
  .transform((v) => v === 'true' || v === '1');

const list = (byDefault: string) =>
  z
    .string()
    .default(byDefault)
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    );

const EnvShape = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  API_PORT: z.coerce.number().int().positive().default(3001),

  DATABASE_URL: z.string().url(),
  DATABASE_LOG_QUERIES: bool,
  REDIS_URL: z.string().url(),

  /** dev = tools/dev-platform · veltrix = contrato real (no disponible: falla al iniciar). */
  PLATFORM_ADAPTER: z.enum(['dev', 'veltrix']).default('dev'),
  OIDC_ISSUER: z.string().url(),
  OIDC_AUDIENCE: z.string().min(1),
  PLATFORM_DIRECTORY_URL: z.string().url(),
  PLATFORM_API_KEY: z.string().min(1),
  PLATFORM_EVENTS_SECRET: z.string().min(16),
  /**
   * Nombres de los roles globales, separados por coma (C05, a validar con la plataforma).
   * OWNER: reciben "Administrador del CRM" al habilitar el producto (D38).
   * ADMIN: pueden recuperarlo si no queda ninguno (D37). No otorgan acceso a datos.
   */
  PLATFORM_OWNER_ROLES: list('owner'),
  PLATFORM_ADMIN_ROLES: list('owner,admin'),

  OTEL_EXPORTER_OTLP_ENDPOINT: z
    .string()
    .url()
    .optional()
    .or(z.literal('').transform(() => undefined)),

  /** Intervalo de sondeo del dispatcher del outbox. */
  OUTBOX_POLL_MS: z.coerce.number().int().min(50).default(500),
  /** Reconciliación de miembros con el directorio (C03): cada 6 h por defecto. */
  MEMBER_RECONCILE_EVERY_MS: z.coerce
    .number()
    .int()
    .min(60_000)
    .default(6 * 60 * 60 * 1000),

  // ── Archivos ──
  S3_ENDPOINT: z.string().url().default('http://localhost:8333'),
  /** Dirección que ve el navegador, si difiere de la interna. */
  S3_PUBLIC_ENDPOINT: z
    .string()
    .url()
    .optional()
    .or(z.literal('').transform(() => undefined)),
  S3_REGION: z.string().min(1).default('us-east-1'),
  S3_BUCKET: z.string().min(1).default('crm-files'),
  S3_ACCESS_KEY: z.string().min(1).default('crm-dev'),
  S3_SECRET_KEY: z.string().min(1).default('crm-dev-secret'),
  /** clamav = clamd por TCP · none = sin análisis, sólo fuera de producción (D23). */
  FILE_SCANNER: z.enum(['clamav', 'none']).default('clamav'),
  CLAMAV_HOST: z.string().min(1).default('localhost'),
  CLAMAV_PORT: z.coerce.number().int().positive().default(3310),

  // ── Correo del sistema ──
  SMTP_URL: z.string().url().default('smtp://localhost:1025'),
  MAIL_FROM: z.string().min(3).default('Veltrix One CRM <crm@localhost>'),
  // ── Correo comercial (E10) ──
  /**
   * Remitente de los correos comerciales (D29): sale con el nombre del usuario y esta dirección. El
   * dominio verificado de cada organización depende del proveedor (D28).
   */
  MAIL_COMMERCIAL_FROM: z.string().email().default('crm@localhost'),
  /** Dominio de las direcciones de respuesta y BCC (D30). Lo recibe el proveedor y lo reenvía. */
  MAIL_INBOUND_DOMAIN: z.string().min(3).default('inbound.localhost'),
  /** Secreto que debe enviar quien entrega el correo recibido (cabecera `x-crm-inbound-secret`). */
  MAIL_INBOUND_SECRET: z.string().min(16).default('dev-inbound-secret-change-me'),
  /** Firma de los enlaces de seguimiento y de las direcciones de rebote. */
  MAIL_SIGNING_SECRET: z.string().min(16).default('dev-mail-signing-secret-change'),
  /** Dirección pública de la interfaz: la usan los enlaces de los correos. */
  WEB_BASE_URL: z.string().url().default('http://localhost:3000'),

  /**
   * Chromium o Chrome para generar los PDF de propuestas en el worker. Sin valor, se busca en las
   * rutas habituales del sistema.
   */
  PDF_CHROMIUM_PATH: z.string().min(1).optional(),

  /** Plazo de la papelera y para deshacer fusiones (D13). */
  TRASH_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(30),
});

export const EnvSchema = EnvShape.superRefine((env, ctx) => {
  if (env.NODE_ENV !== 'production') return;
  const fail = (path: string, message: string) =>
    ctx.addIssue({ code: 'custom', path: [path], message });
  if (env.FILE_SCANNER === 'none') fail('FILE_SCANNER', 'el análisis de archivos es obligatorio');
  if (env.SMTP_URL === 'smtp://localhost:1025') fail('SMTP_URL', 'falta el servidor de correo');
  if (env.S3_SECRET_KEY === 'crm-dev-secret') fail('S3_SECRET_KEY', 'credencial de desarrollo');
  if (env.MAIL_INBOUND_SECRET.startsWith('dev-'))
    fail('MAIL_INBOUND_SECRET', 'credencial de desarrollo');
  if (env.MAIL_SIGNING_SECRET.startsWith('dev-'))
    fail('MAIL_SIGNING_SECRET', 'credencial de desarrollo');
});

export type Env = z.infer<typeof EnvSchema>;

export function parseEnv(source: Record<string, string | undefined> = process.env): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Configuración inválida:\n${issues}`);
  }
  return parsed.data;
}
