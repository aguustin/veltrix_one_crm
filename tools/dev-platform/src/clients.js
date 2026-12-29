import { createHash, createPrivateKey, randomBytes, sign, timingSafeEqual } from 'node:crypto';

/**
 * Clientes de API SIMULADOS (E14, D24 → C11). La plataforma real define cómo se registran, cómo
 * se autentican y qué claims lleva el token; acá se usa la forma conceptual: Client Credentials y
 * un JWT con el perfil de RFC 9068 (`sub` = `client_id`, sin `sid`) más `org_id`.
 */
export class ClientRegistry {
  constructor({ issuer, audience, jwk, ttlSeconds = 300 }) {
    this.issuer = issuer;
    this.audience = audience;
    this.kid = jwk.kid;
    this.key = createPrivateKey({ key: jwk, format: 'jwk' });
    this.ttl = ttlSeconds;
    /** client_id → { clientId, orgId, name, secretHash, createdAt, revoked } */
    this.clients = new Map();
  }

  create(orgId, name) {
    const clientId = `cli_${randomBytes(8).toString('hex')}`;
    const secret = `sec_${randomBytes(24).toString('base64url')}`;
    this.clients.set(clientId, {
      clientId,
      orgId,
      name: name || clientId,
      secretHash: hash(secret),
      createdAt: new Date().toISOString(),
      revoked: false,
    });
    return { clientId, clientSecret: secret };
  }

  revoke(clientId) {
    const c = this.clients.get(clientId);
    if (c) c.revoked = true;
    return { revoked: Boolean(c) };
  }

  ofOrg(orgId) {
    return [...this.clients.values()].filter((c) => c.orgId === orgId);
  }

  /** Devuelve { status, body } con la forma de respuesta de OAuth 2.0 (RFC 6749 §5). */
  token(credentials, params, orgEnabled) {
    if (params.grant_type !== 'client_credentials') {
      return { status: 400, body: { error: 'unsupported_grant_type' } };
    }
    const c = credentials.clientId ? this.clients.get(credentials.clientId) : undefined;
    if (
      !c ||
      c.revoked ||
      !credentials.clientSecret ||
      !same(c.secretHash, hash(credentials.clientSecret))
    ) {
      return { status: 401, body: { error: 'invalid_client' } };
    }
    if (!orgEnabled(c.orgId)) return { status: 400, body: { error: 'unauthorized_client' } };
    const now = Math.floor(Date.now() / 1000);
    const claims = {
      iss: this.issuer,
      aud: this.audience,
      sub: c.clientId,
      client_id: c.clientId,
      org_id: c.orgId,
      scope: 'crm.api',
      iat: now,
      exp: now + this.ttl,
      jti: randomBytes(12).toString('hex'),
    };
    return {
      status: 200,
      body: {
        access_token: this.jwt(claims),
        token_type: 'Bearer',
        expires_in: this.ttl,
        scope: claims.scope,
      },
    };
  }

  jwt(claims) {
    const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const input = `${enc({ alg: 'RS256', typ: 'at+jwt', kid: this.kid })}.${enc(claims)}`;
    const signature = sign('sha256', Buffer.from(input), this.key).toString('base64url');
    return `${input}.${signature}`;
  }
}

/** Credenciales por Basic (client_secret_basic) o en el cuerpo (client_secret_post). */
export function clientCredentials(req) {
  const [scheme, value] = (req.get('authorization') ?? '').split(' ');
  if (scheme?.toLowerCase() === 'basic' && value) {
    const decoded = Buffer.from(value, 'base64').toString('utf8');
    const i = decoded.indexOf(':');
    if (i > 0) {
      return {
        clientId: decodeURIComponent(decoded.slice(0, i)),
        clientSecret: decodeURIComponent(decoded.slice(i + 1)),
      };
    }
  }
  return { clientId: req.body?.client_id, clientSecret: req.body?.client_secret };
}

const hash = (s) => createHash('sha256').update(s).digest();
const same = (a, b) => a.length === b.length && timingSafeEqual(a, b);
