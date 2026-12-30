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

// ── DP15 / DP18 / C09 · Identidad global, compartición y productos (E17) ──
// Formas CONCEPTUALES (docs/integracion-plataforma.md §5): ningún contrato de la plataforma existe
// todavía. Los adaptadores `Dev*` usan dev-platform; los `Null*` desactivan todo.

export type SubjectKindPort = 'person' | 'organization';

export interface SubjectCandidatePort {
  subjectId: string;
  kind: SubjectKindPort;
  /** Sólo lo que la política del producto dueño deja ver. Nunca datos de Clinic. */
  displayName: string;
  products: string[];
}

/** El sujeto ya tiene una entidad activa del CRM (o el cliente, otro sujeto). */
export class SubjectLinkConflict extends Error {}

export interface GlobalIdentityService {
  readonly enabled: boolean;
  search(
    platformOrgId: string,
    kind: SubjectKindPort,
    query: string,
  ): Promise<SubjectCandidatePort[]>;
  /** Crea un sujeto sin datos personales (para la creación dirigida de un cliente sin vínculo). */
  create(platformOrgId: string, kind: SubjectKindPort): Promise<string>;
  /** Registra el vínculo en la plataforma (SubjectLink). Lanza SubjectLinkConflict. */
  link(
    platformOrgId: string,
    link: { subjectId: string; localEntityId: string; method: 'manual' | 'created_from' },
  ): Promise<void>;
  unlink(platformOrgId: string, link: { subjectId: string; localEntityId: string }): Promise<void>;
  /** Sujeto vigente tras fusiones (null si no existe en la organización). */
  resolve(
    platformOrgId: string,
    subjectId: string,
  ): Promise<{ subjectId: string; kind: SubjectKindPort } | null>;
}

export type PolicyDecision =
  { allowed: false; reason: string } | { allowed: true; ref: string; fields: string[] };

export interface SharingPolicyService {
  /** Política vigente de la organización para un par de productos y una finalidad. Deny by default. */
  decide(request: {
    platformOrgId: string;
    source: string;
    target: string;
    purpose: string;
  }): Promise<PolicyDecision>;
}

/** Llamadas a otros productos Veltrix (autorización servicio a servicio C09). */
export interface ProductGateway {
  readonly enabled: boolean;
  deskSupport(
    platformOrgId: string,
    subjectId: string,
  ): Promise<{
    openTickets: number;
    criticalTickets: number;
    tickets: { id: string; subject: string; status: string; priority: string; updatedAt: string }[];
  } | null>;
  commercePurchases(
    platformOrgId: string,
    subjectId: string,
  ): Promise<{
    currency: string;
    periods: { period: string; total: string; orders: number }[];
  } | null>;
  /** Idempotente por `idempotencyKey`: repetir devuelve lo ya creado. */
  commerceHandoff(
    platformOrgId: string,
    payload: {
      idempotencyKey: string;
      subjectId: string;
      customer: Record<string, unknown>;
      lines: unknown[];
    },
  ): Promise<{ orderId: string; number: string }>;
  projectsHandoff(
    platformOrgId: string,
    payload: { idempotencyKey: string; subjectId: string | null; data: Record<string, unknown> },
  ): Promise<{ projectId: string; name: string }>;
}

export const IDENTITY_PROVIDER = Symbol('IdentityProvider');
export const ORGANIZATION_DIRECTORY = Symbol('OrganizationDirectory');
export const USER_DIRECTORY = Symbol('UserDirectory');
export const ENTITLEMENT_SERVICE = Symbol('EntitlementService');
export const PLATFORM_ROLE_READER = Symbol('PlatformRoleReader');
export const SECURITY_EVENT_GATEWAY = Symbol('SecurityEventGateway');
export const GLOBAL_IDENTITY_SERVICE = Symbol('GlobalIdentityService');
export const SHARING_POLICY_SERVICE = Symbol('SharingPolicyService');
export const PRODUCT_GATEWAY = Symbol('ProductGateway');
