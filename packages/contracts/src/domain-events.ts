import { z } from 'zod';

/**
 * Catálogo de eventos de dominio (docs/arquitectura.md §11). Cada etapa agrega los suyos.
 * Los nombres son `<entidad>.<hecho>` en pasado.
 */
export const DomainEventType = {
  organizationProvisioned: 'organization.provisioned',
  organizationStatusChanged: 'organization.status_changed',
  memberCreated: 'member.created',
  memberUpdated: 'member.updated',
  memberDeactivated: 'member.deactivated',
  memberPreferencesUpdated: 'member.preferences_updated',
  memberRoleAssigned: 'member.role_assigned',
  memberPermissionsChanged: 'member.permissions_changed',
  roleCreated: 'role.created',
  roleUpdated: 'role.updated',
  roleDeleted: 'role.deleted',
  teamCreated: 'team.created',
  teamUpdated: 'team.updated',
  settingsUpdated: 'settings.updated',
  partyCreated: 'party.created',
  partyUpdated: 'party.updated',
  partyOwnerChanged: 'party.owner_changed',
  partyDeleted: 'party.deleted',
  partyRestored: 'party.restored',
  partyMerged: 'party.merged',
  partyMergeReverted: 'party.merge_reverted',
  leadCreated: 'lead.created',
  leadUpdated: 'lead.updated',
  leadOwnerChanged: 'lead.owner_changed',
  leadStatusChanged: 'lead.status_changed',
  /** E18: cambió la prioridad (payload: from, to). */
  leadPriorityChanged: 'lead.priority_changed',
  leadDisqualified: 'lead.disqualified',
  leadReopened: 'lead.reopened',
  leadConverted: 'lead.converted',
  leadDeleted: 'lead.deleted',
  leadRestored: 'lead.restored',
  opportunityCreated: 'opportunity.created',
  opportunityUpdated: 'opportunity.updated',
  opportunityOwnerChanged: 'opportunity.owner_changed',
  opportunityStageChanged: 'opportunity.stage_changed',
  opportunityWon: 'opportunity.won',
  opportunityLost: 'opportunity.lost',
  opportunityReopened: 'opportunity.reopened',
  opportunityStalled: 'opportunity.stalled',
  /** E18: pasó a estar en riesgo (payload: reasons). */
  opportunityRiskFlagged: 'opportunity.risk_flagged',
  opportunityDeleted: 'opportunity.deleted',
  opportunityRestored: 'opportunity.restored',
  proposalCreated: 'proposal.created',
  proposalUpdated: 'proposal.updated',
  proposalApprovalRequested: 'proposal.approval_requested',
  proposalApproved: 'proposal.approved',
  proposalChangesRequested: 'proposal.changes_requested',
  proposalSent: 'proposal.sent',
  proposalAccepted: 'proposal.accepted',
  proposalDeclined: 'proposal.declined',
  proposalExpired: 'proposal.expired',
  proposalWithdrawn: 'proposal.withdrawn',
  proposalSuperseded: 'proposal.superseded',
  proposalDeleted: 'proposal.deleted',
  proposalRestored: 'proposal.restored',
  proposalPdfRequested: 'proposal.pdf_requested',
  catalogChanged: 'catalog.changed',
  fileUploaded: 'file.uploaded',
  activityCreated: 'activity.created',
  activityUpdated: 'activity.updated',
  activityAssigned: 'activity.assigned',
  activityCompleted: 'activity.completed',
  activityReopened: 'activity.reopened',
  activityCancelled: 'activity.cancelled',
  activityOverdue: 'activity.overdue',
  activityDeleted: 'activity.deleted',
  activityRestored: 'activity.restored',
  serviceCreated: 'service.created',
  serviceUpdated: 'service.updated',
  serviceCancelled: 'service.cancelled',
  serviceDeleted: 'service.deleted',
  serviceRestored: 'service.restored',
  serviceStatusChanged: 'service.status_changed',
  serviceRenewed: 'service.renewed',
  serviceNotRenewed: 'service.not_renewed',
  renewalStarted: 'renewal.started',
  renewalDue: 'renewal.due',
  partyHealthChanged: 'party.health_changed',
  /** E10: para automatizaciones y secuencias (E11; p. ej. salir de una secuencia al responder). */
  emailSent: 'email.sent',
  emailReceived: 'email.received',
  emailFailed: 'email.failed',
} as const;

export type DomainEventType = (typeof DomainEventType)[keyof typeof DomainEventType];

export const ActorType = z.enum(['member', 'system', 'automation', 'import', 'api', 'platform']);
export type ActorType = z.infer<typeof ActorType>;

export const DomainEventEnvelopeSchema = z.object({
  id: z.string().uuid(),
  occurredAt: z.string().datetime(),
  organizationId: z.string().uuid(),
  eventType: z.string(),
  schemaVersion: z.number().int().positive(),
  entityType: z.string(),
  entityId: z.string(),
  actorType: ActorType,
  actorId: z.string().nullable(),
  requestId: z.string().nullable(),
  payload: z.record(z.unknown()),
});

export type DomainEventEnvelope = z.infer<typeof DomainEventEnvelopeSchema>;

/** Categorías de auditoría (docs/arquitectura.md §14). */
export const AuditCategory = z.enum([
  'data',
  'assignment',
  'permissions',
  'administration',
  'security',
  'automation',
  'data_exchange',
]);
export type AuditCategory = z.infer<typeof AuditCategory>;
