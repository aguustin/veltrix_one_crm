import 'server-only';
import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  WEB_BASE_URL: z.string().url(),
  API_INTERNAL_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  OIDC_ISSUER: z.string().url(),
  OIDC_CLIENT_ID: z.string().min(1),
  OIDC_CLIENT_SECRET: z.string().min(1),
  /** Duración máxima de la sesión del BFF (segundos). */
  SESSION_TTL_SECONDS: z.coerce
    .number()
    .int()
    .positive()
    .default(8 * 3600),
});

export type WebEnv = z.infer<typeof EnvSchema>;

let cached: WebEnv | undefined;

export function env(): WebEnv {
  cached ??= EnvSchema.parse(process.env);
  return cached;
}
