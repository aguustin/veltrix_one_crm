/**
 * Puerto de plataforma (docs/arquitectura.md §3.2, docs/integracion-plataforma.md §7).
 *
 * Son interfaces INTERNAS del CRM: expresan lo que el CRM necesita, no el contrato de la
 * plataforma (todavía sin validar, C01–C10). Sólo el módulo `platform` conoce los adaptadores.
 */

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

// ── C01 · Identidad ────────────────────────────────────────────
export interface VerifiedIdentity {
  /** Id global del usuario (opaco). */
  subject: string;
  sessionId?: string;
  /** Id global de la organización activa (opaco). */
  platformOrgId?: string;
  /** Roles globales en la organización activa. Informativos: no otorgan acceso a datos (D37). */
  platformRoles: string[];
  /** true/false si el token informa el acceso al CRM; undefined si no lo informa (se consulta C03). */
  productAccess?: boolean;
  /** Métodos de autenticación (evidencia de 2FA para D39). */
  amr: string[];
  profile: { name?: string; email?: string; locale?: string; zoneinfo?: string; picture?: string };
  /**
   * E14 (D24): token de un cliente de API (Client Credentials), no de una persona. `subject` es
   * entonces el id del cliente. `scopes` son los del token: hasta que C11 defina si la plataforma
   * acota los alcances del CRM, mandan los que se asignan al registrar el cliente.
   */
  client?: { clientId: string; scopes: string[] | null };
}

export interface IdentityProvider {
  verifyAccessToken(token: string): Promise<VerifiedIdentity>;
}

// ── C02 · Organizaciones ───────────────────────────────────────
export interface PlatformOrganization {
  id: string;
  name: string;
  status: 'active' | 'suspended' | 'deleted';
  locale?: string;
  timezone?: string;
}

export interface OrganizationDirectory {
  /** null si la organización no existe para la plataforma. */
  getOrganization(platformOrgId: string): Promise<PlatformOrganization | null>;
}

// ── C03 · Directorio de usuarios ───────────────────────────────
export interface PlatformMember {
  userId: string;
  displayName: string;
  email: string;
  avatarUrl?: string;
  locale?: string;
  timezone?: string;
  status: 'active' | 'deactivated';
  platformRoles: string[];
  /** El usuario tiene acceso habilitado al CRM en esta organización. */
  crmAccess: boolean;
}

export interface UserDirectory {
  /** null si la organización no existe para la plataforma (nunca una lista vacía: evita bajas masivas). */
  listMembers(platformOrgId: string, cursor?: string): Promise<Page<PlatformMember> | null>;
  /** null si el usuario no es miembro de la organización. */
  getMember(platformOrgId: string, userId: string): Promise<PlatformMember | null>;
}

// ── C04 · Habilitaciones ───────────────────────────────────────
export interface Entitlements {
  enabled: boolean;
  plan: string | null;
  features: string[];
  limits: Record<string, number>;
}

export interface EntitlementService {
  getEntitlements(platformOrgId: string): Promise<Entitlements>;
}

// ── C05 · Roles globales ───────────────────────────────────────
export interface PlatformRoleReader {
  getGlobalRoles(platformOrgId: string, userId: string): Promise<string[]>;
}

// ── C07 · Eventos de seguridad ─────────────────────────────────
export interface CrmSecurityEvent {
  type: string;
  platformOrgId: string;
  userId?: string;
  occurredAt: Date;
  data?: Record<string, unknown>;
}

export interface SecurityEventGateway {
  report(event: CrmSecurityEvent): Promise<void>;
}

// ── DP15 / DP18 · Identidad global y compartición (Null hasta E17) ──
export interface GlobalIdentityService {
  readonly enabled: boolean;
}

export type PolicyDecision = { allowed: false; reason: string } | { allowed: true };

export interface SharingPolicyService {
  isAllowed(request: {
    source: string;
    target: string;
    entityType: string;
    fields: string[];
    purpose: string;
  }): Promise<PolicyDecision>;
}

export const IDENTITY_PROVIDER = Symbol('IdentityProvider');
export const ORGANIZATION_DIRECTORY = Symbol('OrganizationDirectory');
export const USER_DIRECTORY = Symbol('UserDirectory');
export const ENTITLEMENT_SERVICE = Symbol('EntitlementService');
export const PLATFORM_ROLE_READER = Symbol('PlatformRoleReader');
export const SECURITY_EVENT_GATEWAY = Symbol('SecurityEventGateway');
export const GLOBAL_IDENTITY_SERVICE = Symbol('GlobalIdentityService');
export const SHARING_POLICY_SERVICE = Symbol('SharingPolicyService');
