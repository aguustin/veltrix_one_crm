import type { JWTPayload } from 'jose';
import type { VerifiedIdentity } from '../ports';

/**
 * Mapeo AISLADO de claims (C01). Los nombres son conceptuales (`org_id`, `platform_roles`,
 * `product_access`): cuando la plataforma publique su contrato, sólo cambia este archivo.
 */
export const CLAIMS = {
  organization: 'org_id',
  platformRoles: 'platform_roles',
  productAccess: 'product_access',
  product: 'crm',
  /** RFC 9068: id del cliente OAuth. En Client Credentials coincide con `sub`. */
  clientId: 'client_id',
  scope: 'scope',
} as const;

const str = (v: unknown): string | undefined =>
  typeof v === 'string' && v.length > 0 ? v : undefined;
const strArray = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

export function mapClaims(payload: JWTPayload): VerifiedIdentity {
  const subject = str(payload.sub);
  if (!subject) throw new Error('Token sin sub');

  const access = payload[CLAIMS.productAccess];
  const clientId = str(payload[CLAIMS.clientId]);
  // Token de cliente (D24): sin sesión de usuario y con `sub` igual al cliente (RFC 9068 §2.2).
  const client =
    clientId && clientId === subject && !str(payload.sid)
      ? {
          clientId,
          scopes:
            typeof payload[CLAIMS.scope] === 'string'
              ? (payload[CLAIMS.scope] as string).split(' ').filter(Boolean)
              : null,
        }
      : undefined;
  return {
    subject,
    sessionId: str(payload.sid),
    platformOrgId: str(payload[CLAIMS.organization]),
    platformRoles: strArray(payload[CLAIMS.platformRoles]),
    productAccess: Array.isArray(access) ? strArray(access).includes(CLAIMS.product) : undefined,
    amr: strArray(payload.amr),
    profile: {
      name: str(payload.name),
      email: str(payload.email),
      locale: str(payload.locale),
      zoneinfo: str(payload.zoneinfo),
      picture: str(payload.picture),
    },
    ...(client ? { client } : {}),
  };
}
