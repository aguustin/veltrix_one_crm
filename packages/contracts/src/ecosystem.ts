import { z } from 'zod';
import { MemberRefSchema } from './customization';

/**
 * E17: integraciones del ecosistema (D06/DP11, decidido el 2026-12-30).
 * - Compartir identidad no es compartir datos: el vínculo sólo dice que un cliente del CRM y el
 *   sujeto global de la plataforma (DP15) son el mismo. Qué datos fluyen lo deciden las políticas
 *   de la plataforma (DP18), que el CRM sólo lee y aplica. Sin política, nada.
 * - Vinculación manual o por creación dirigida; sin vinculación automática.
 * - Creación dirigida con un botón en la oportunidad ganada (Projects y Commerce).
 * - Clinic no participa: no está en ninguna lista de productos y su origen se rechaza en el código.
 */

/** Productos con los que el CRM se integra. Clinic queda fuera a nivel de producto (§5.7). */
export const ECOSYSTEM_PRODUCTS = ['commerce', 'desk', 'projects', 'flow'] as const;
export type EcosystemProduct = (typeof ECOSYSTEM_PRODUCTS)[number];

/** Productos que pueden enviar datos al CRM. */
export const ECOSYSTEM_SOURCES = ['commerce', 'desk', 'projects'] as const;
export type EcosystemSource = (typeof ECOSYSTEM_SOURCES)[number];
export const isEcosystemSource = (v: unknown): v is EcosystemSource =>
  typeof v === 'string' && (ECOSYSTEM_SOURCES as readonly string[]).includes(v);

/**
 * Finalidades de compartición que usa el CRM, con los campos que pide en cada una. La política de
 * la plataforma puede permitir menos; el producto origen envía sólo lo permitido.
 */
export const SHARING_PURPOSES = {
  /** CRM → Commerce: crear el cliente y el pedido borrador con las líneas aceptadas. */
  customer_handoff: {
    source: 'crm',
    target: 'commerce',
    fields: ['name', 'legalName', 'taxId', 'email', 'phone', 'lines'],
  },
  /** CRM → Projects: crear el proyecto de una oportunidad ganada. */
  project_handoff: {
    source: 'crm',
    target: 'projects',
    fields: ['opportunityName', 'customerName', 'amount', 'lines'],
  },
  /** Commerce → CRM: resumen de compras por período, sin detalle de transacciones. */
  purchase_summary: {
    source: 'commerce',
    target: 'crm',
    fields: ['currency', 'periods'],
  },
  /** Desk → CRM: tickets abiertos y su estado. */
  support_summary: {
    source: 'desk',
    target: 'crm',
    fields: ['openTickets', 'criticalTickets', 'tickets'],
  },
} as const;
export type SharingPurpose = keyof typeof SHARING_PURPOSES;

export const SubjectKind = z.enum(['person', 'organization']);
export type SubjectKind = z.infer<typeof SubjectKind>;

// ── Vínculo del cliente ────────────────────────────────────────
export const IdentityLinkSchema = z.object({
  subjectId: z.string(),
  kind: SubjectKind,
  method: z.enum(['manual', 'created_from']),
  linkedAt: z.string(),
  linkedBy: MemberRefSchema.nullable(),
});
export type IdentityLinkDto = z.infer<typeof IdentityLinkSchema>;

/** Señal de soporte recibida de Desk (proyección), si la política la permite. */
export const SupportSignalSchema = z.object({
  openTickets: z.number().int().nonnegative(),
  criticalTickets: z.number().int().nonnegative(),
  updatedAt: z.string(),
});

export const CustomerEcosystemSchema = z.object({
  /** false: la identidad global no está disponible (adaptador Null). */
  enabled: z.boolean(),
  link: IdentityLinkSchema.nullable(),
  canLink: z.boolean(),
  canUnlink: z.boolean(),
  /** Qué consultas en vivo puede ver este usuario (permiso del CRM; la política se ve al consultar). */
  canViewSupport: z.boolean(),
  canViewPurchases: z.boolean(),
  support: SupportSignalSchema.nullable(),
});
export type CustomerEcosystemDto = z.infer<typeof CustomerEcosystemSchema>;

export const SubjectSearchQuerySchema = z.object({
  q: z.string().trim().min(2).max(100),
});

/**
 * Candidato para vincular. Sólo lo que la política del producto dueño deja ver (por defecto, el
 * nombre visible y los productos); nunca revela Clinic.
 */
export const SubjectCandidateSchema = z.object({
  subjectId: z.string(),
  kind: SubjectKind,
  displayName: z.string(),
  products: z.array(z.string()),
});
export const SubjectCandidateListSchema = z.object({ items: z.array(SubjectCandidateSchema) });
export type SubjectCandidate = z.infer<typeof SubjectCandidateSchema>;

export const LinkSubjectSchema = z.object({ subjectId: z.string().min(1).max(200) }).strict();
export type LinkSubject = z.infer<typeof LinkSubjectSchema>;

// ── Consultas en vivo ──────────────────────────────────────────
/** Por qué no hay datos: sin vínculo, sin política, o el otro producto no respondió. */
export const UnavailableReason = z.enum(['not_linked', 'not_shared', 'unavailable']);

const unavailable = z.object({ available: z.literal(false), reason: UnavailableReason });

export const SupportTicketSchema = z.object({
  id: z.string(),
  subject: z.string(),
  status: z.string(),
  priority: z.string(),
  updatedAt: z.string(),
});

export const SupportSummarySchema = z.discriminatedUnion('available', [
  z.object({
    available: z.literal(true),
    openTickets: z.number().int().nonnegative(),
    criticalTickets: z.number().int().nonnegative(),
    tickets: z.array(SupportTicketSchema),
  }),
  unavailable,
]);
export type SupportSummaryDto = z.infer<typeof SupportSummarySchema>;

export const PurchaseSummarySchema = z.discriminatedUnion('available', [
  z.object({
    available: z.literal(true),
    currency: z.string().length(3),
    /** Totales por trimestre, del más reciente al más antiguo. */
    periods: z.array(
      z.object({ period: z.string(), total: z.string(), orders: z.number().int().nonnegative() }),
    ),
  }),
  unavailable,
]);
export type PurchaseSummaryDto = z.infer<typeof PurchaseSummarySchema>;

// ── Creación dirigida ──────────────────────────────────────────
export const HandoffTarget = z.enum(['projects', 'commerce']);
export type HandoffTarget = z.infer<typeof HandoffTarget>;

export const HandoffSchema = z.object({
  target: HandoffTarget,
  /** Si se puede crear ahora (ganada, con permiso de edición, con política y sin crear antes). */
  allowed: z.boolean(),
  reason: z.enum(['not_won', 'not_shared', 'forbidden', 'disabled']).nullable(),
  reference: z
    .object({ externalId: z.string(), label: z.string(), createdAt: z.string() })
    .nullable(),
});
export const OpportunityHandoffsSchema = z.object({ items: z.array(HandoffSchema) });
export type HandoffDto = z.infer<typeof HandoffSchema>;

export const CreateHandoffSchema = z.object({ target: HandoffTarget }).strict();
export type CreateHandoff = z.infer<typeof CreateHandoffSchema>;

// ── Flow (DP11): catálogo de disparadores y acciones ──────────
/**
 * Flow se conecta como un cliente de la API pública (E14): los disparadores son los eventos de
 * webhook y las acciones, operaciones de la API. El catálogo sólo los describe; cuando exista C09,
 * cambia la credencial, no el catálogo.
 */
export const FlowCatalogSchema = z.object({
  version: z.literal(1),
  triggers: z.array(z.object({ event: z.string(), object: z.string(), scope: z.string() })),
  actions: z.array(
    z.object({
      key: z.string(),
      method: z.enum(['POST', 'PATCH']),
      path: z.string(),
      scope: z.string(),
    }),
  ),
});
export type FlowCatalog = z.infer<typeof FlowCatalogSchema>;

/** Acciones que Flow puede ejecutar: operaciones de la API pública que ya existen. */
export const FLOW_ACTIONS = [
  { key: 'customer.create', method: 'POST', path: '/customers', scope: 'customers.write' },
  { key: 'customer.update', method: 'PATCH', path: '/customers/{id}', scope: 'customers.write' },
  { key: 'lead.create', method: 'POST', path: '/leads', scope: 'leads.write' },
  { key: 'lead.update', method: 'PATCH', path: '/leads/{id}', scope: 'leads.write' },
  {
    key: 'opportunity.create',
    method: 'POST',
    path: '/opportunities',
    scope: 'opportunities.write',
  },
  {
    key: 'opportunity.update',
    method: 'PATCH',
    path: '/opportunities/{id}',
    scope: 'opportunities.write',
  },
  { key: 'activity.create', method: 'POST', path: '/activities', scope: 'activities.write' },
] as const;
