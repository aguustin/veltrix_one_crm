import 'server-only';
import * as client from 'openid-client';
import { env } from '@/env';

let config: Promise<client.Configuration> | undefined;

/**
 * Configuración OIDC del BFF (cliente confidencial, Authorization Code + PKCE, C01).
 * Se descubre una vez por proceso; en desarrollo se permite http (dev-platform).
 */
export function oidcConfig(): Promise<client.Configuration> {
  config ??= (async () => {
    const e = env();
    const insecure = e.OIDC_ISSUER.startsWith('http://') && e.NODE_ENV !== 'production';
    const cfg = await client.discovery(
      new URL(e.OIDC_ISSUER),
      e.OIDC_CLIENT_ID,
      undefined,
      client.ClientSecretBasic(e.OIDC_CLIENT_SECRET),
      insecure ? { execute: [client.allowInsecureRequests] } : undefined,
    );
    return cfg;
  })().catch((err: unknown) => {
    config = undefined;
    throw err;
  });
  return config;
}

export function redirectUri(): string {
  return `${env().WEB_BASE_URL}/auth/callback`;
}

/** Scopes solicitados: identidad + refresh + acceso a la API del CRM (recurso de la plataforma). */
export const SCOPES = 'openid profile email offline_access crm.api';

export { client };
