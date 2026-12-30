/**
 * Clasificación de tablas para el aislamiento multi-tenant (docs/arquitectura.md §7).
 *
 * - TENANT: tienen `organization_id` y RLS forzada. La extensión de Prisma inyecta la organización.
 * - ORGANIZATION_ROOT: la propia tabla de organizaciones; su RLS compara `id`.
 * - SYSTEM: tablas técnicas sin datos de negocio, sin RLS. Toda tabla nueva debe clasificarse aquí;
 *   la suite de aislamiento falla si una tabla con `organization_id` no tiene RLS.
 */
export const SYSTEM_TABLES = ['_prisma_migrations', 'platform_event_receipt'] as const;

export const ORGANIZATION_ROOT_TABLE = 'organization_ref';

/** Modelos de Prisma cuya organización se inyecta por `organizationId`. */
export const TENANT_MODELS_BY_ORGANIZATION_ID = new Set([
  'OrgSettings',
  'Member',
  'UserPreference',
  'ListValue',
  'Role',
  'RolePermission',
  'PermissionOverride',
  'Team',
  'TeamMembership',
  'CurrencySetting',
  'ExchangeRate',
  'CustomFieldDefinition',
  'SavedView',
  'Tag',
  'Party',
  'Company',
  'Person',
  'PartyRelationship',
  'PartyRelationshipRole',
  'ContactPoint',
  'Address',
  'TagAssignment',
  'RecordShare',
  'DuplicateCandidate',
  'MergeRecord',
  'Note',
  'NoteLink',
  'File',
  'FileLink',
  'TimelineEntry',
  'TimelineEntryLink',
  'SearchDocument',
  'Activity',
  'ActivityLink',
  'ActivityParticipant',
  'ActivityRecurrence',
  'Reminder',
  'ActivityTemplate',
  'LeadStatus',
  'Lead',
  'LeadStatusHistory',
  'Pipeline',
  'PipelineTeam',
  'PipelineStage',
  'Opportunity',
  'OpportunityContact',
  'OrgSequence',
  'ProductCategory',
  'Product',
  'BundleItem',
  'PriceList',
  'PriceListAssignment',
  'ProductPrice',
  'DiscountRule',
  'Proposal',
  'ProposalVersion',
  'ProposalSection',
  'ProposalLine',
  'ApprovalRule',
  'ProposalApproval',
  'ProposalDecision',
  'ProposalTemplate',
  'TermsTemplate',
  'ExportJob',
  'ImportJob',
  'ImportRow',
  'ContractedService',
  'ServiceTerm',
  'Renewal',
  'HealthRuleSet',
  'PartyHealthHistory',
  // E10
  'EmailThread',
  'EmailThreadLink',
  'EmailMessage',
  'EmailAttachment',
  'EmailTrackingEvent',
  'EmailTemplate',
  'InboundAddress',
  // E11
  'AutomationRule',
  'AutomationRuleVersion',
  'AutomationRun',
  'AutomationRunStep',
  'Sequence',
  'SequenceStep',
  'SequenceEnrollment',
  'AssignmentPool',
  // E12
  'Goal',
  'GoalProgressSnapshot',
  'ForecastSnapshot',
  'ForecastAdjustment',
  'SavedReport',
  // E13
  'Comment',
  'Mention',
  'PushSubscription',
  'BaseCurrencyChange',
  'ImportMappingTemplate',
  'ExternalReference',
  'PipelineSnapshot',
  'PipelineSnapshotRun',
  'DashboardLayout',
  'OnboardingProgress',
  'DemoRecord',
  'ViewPin',
  'ViewRoleDefault',
  'FieldRequirement',
  'FormLayout',
  'OpportunityStageHistory',
  'Notification',
  'NotificationDelivery',
  'NotificationPreference',
  'AuditLog',
  'DomainEvent',
  'ConsumerReceipt',
  // E14
  'ApiClient',
  'WebhookSubscription',
  'WebhookDelivery',
  // E15
  'MailboxConnection',
  // E16
  'WhatsAppNumber',
  'WhatsAppTemplate',
  'WhatsAppConversation',
  'WhatsAppConversationLink',
  'WhatsAppMessage',
  'WhatsAppConsent',
  // E17
  'IdentityLink',
  'SharedProjection',
  // E18
  'SuggestionDismissal',
  // E19
  'UsageDaily',
]);

/** Modelo raíz cuya organización se inyecta por `id`. */
export const ORGANIZATION_ROOT_MODEL = 'OrganizationRef';

/** Modelos de sistema exentos de la inyección de organización. */
export const SYSTEM_MODELS = new Set(['PlatformEventReceipt']);
