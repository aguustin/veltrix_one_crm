import { Logger } from '@nestjs/common';
import { ErrorCode } from '@crm/contracts';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { AppError } from '../../../core/errors/app-error';
import type { IdentityProvider, VerifiedIdentity } from '../ports';
import { mapClaims } from './claims';

export interface OidcOptions {
  issuer: string;
  audience: string;
  /** Inyectable en pruebas; por defecto se obtiene del documento de descubrimiento. */
  jwks?: JWTVerifyGetKey;
}

/**
 * Verificador único de access tokens OIDC (JWT firmados, JWKS con rotación). Sirve igual para
 * `dev-platform` y para la plataforma real: lo que cambia es el emisor y el mapeo de claims.
 */
export class OidcIdentityProvider implements IdentityProvider {
  private readonly logger = new Logger(OidcIdentityProvider.name);
  private jwks?: Promise<JWTVerifyGetKey>;

  constructor(private readonly options: OidcOptions) {
    if (options.jwks) this.jwks = Promise.resolve(options.jwks);
  }

  async verifyAccessToken(token: string): Promise<VerifiedIdentity> {
    const keys = await this.keys();
    try {
      const { payload } = await jwtVerify(token, keys, {
        issuer: this.options.issuer,
        audience: this.options.audience,
        algorithms: ['RS256', 'PS256', 'ES256', 'EdDSA'],
        clockTolerance: 30,
        requiredClaims: ['sub', 'exp', 'iat'],
      });
      return mapClaims(payload);
    } catch (err) {
      this.logger.debug({ err }, 'Access token rechazado');
      throw new AppError(ErrorCode.invalidToken);
    }
  }

  private keys(): Promise<JWTVerifyGetKey> {
    this.jwks ??= this.discover().catch((err: unknown) => {
      this.jwks = undefined; // reintentar en el próximo request
      this.logger.error({ err }, 'No se pudo obtener la configuración OIDC');
      throw new AppError(ErrorCode.platformUnavailable);
    });
    return this.jwks;
  }

  private async discover(): Promise<JWTVerifyGetKey> {
    const url = `${this.options.issuer.replace(/\/$/, '')}/.well-known/openid-configuration`;
    const res = await fetch(url, { signal: AbortSignal.timeout(5_000) });
    if (!res.ok) throw new Error(`Descubrimiento OIDC: HTTP ${res.status}`);
    const doc = (await res.json()) as { jwks_uri?: string };
    if (!doc.jwks_uri) throw new Error('Descubrimiento OIDC sin jwks_uri');
    return createRemoteJWKSet(new URL(doc.jwks_uri), {
      cooldownDuration: 30_000,
      cacheMaxAge: 10 * 60_000,
    });
  }
}
