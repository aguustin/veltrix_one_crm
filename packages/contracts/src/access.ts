import { z } from 'zod';

/**
 * Catálogo de permisos del CRM (docs/arquitectura.md §9). Fuente única para la API, la UI, las
 * plantillas de roles y las pruebas de matriz. Cada etapa agrega aquí los permisos de sus módulos.
 */
export const PermissionScope = z.enum(['none', 'own', 'team', 'org']);
export type PermissionScope = z.infer<typeof PermissionScope>;

/** Orden de amplitud de los alcances. */
export const SCOPE_RANK: Record<PermissionScope, number> = { none: 0, own: 1, team: 2, org: 3 };

export const maxScope = (a: PermissionScope, b: PermissionScope): PermissionScope =>
  SCOPE_RANK[a] >= SCOPE_RANK[b] ? a : b;
export const minScope = (a: PermissionScope, b: PermissionScope): PermissionScope =>
  SCOPE_RANK[a] <= SCOPE_RANK[b] ? a : b;

export interface PermissionDefinition {
  resource: string;
  /** `scoped`: none / own / team / org. `flag`: sólo none (no concedido) u org (concedido). */
  kind: 'scoped' | 'flag';
  /** Permiso que lo limita: no se puede actuar más allá de lo que se puede ver. */
  requires?: string;
  /** Habilitación del plan (C04) necesaria. Sin ella sólo se permite leer (D40). */
  feature?: string;
}

const RECORD_ACTIONS = {
  view: 'scoped',
  create: 'flag',
  edit: 'scoped',
  delete: 'scoped',
  export: 'scoped',
  import: 'flag',
  assign: 'scoped',
} as const;
const CATALOG_ACTIONS = ['view', 'create', 'edit', 'delete', 'export', 'import'] as const;
const GOAL_ACTIONS = ['create', 'edit', 'delete'] as const;

const RECORD_RESOURCES = [
  'customers',
  'leads',
  'opportunities',
  'proposals',
  'activities',
  'services',
] as const;

type RecordPermission = `${(typeof RECORD_RESOURCES)[number]}.${keyof typeof RECORD_ACTIONS}`;
type CatalogPermission = `catalog.${(typeof CATALOG_ACTIONS)[number]}`;
type GoalPermission = `goals.${(typeof GOAL_ACTIONS)[number]}`;

const FEATURE_BY_RESOURCE: Record<string, string> = { services: 'crm.renewals' };

const recordPermissions = Object.fromEntries(
  RECORD_RESOURCES.flatMap((resource) =>
    Object.entries(RECORD_ACTIONS).map(([action, kind]) => [
      `${resource}.${action}`,
      {
        resource,
        kind,
        ...(action === 'view' ? {} : { requires: `${resource}.view` }),
        ...(FEATURE_BY_RESOURCE[resource] ? { feature: FEATURE_BY_RESOURCE[resource] } : {}),
      },
    ]),
  ),
) as Record<RecordPermission, PermissionDefinition>;

const catalogPermissions = Object.fromEntries(
  CATALOG_ACTIONS.map((action) => [
    `catalog.${action}`,
    {
      resource: 'catalog',
      kind: 'flag',
      ...(action === 'view' ? {} : { requires: 'catalog.view' }),
    },
  ]),
) as Record<CatalogPermission, PermissionDefinition>;

const goalPermissions = Object.fromEntries(
  GOAL_ACTIONS.map((action) => [
    `goals.${action}`,
    { resource: 'goals', kind: 'flag', requires: 'goals.view', feature: 'crm.goals' },
  ]),
) as Record<GoalPermission, PermissionDefinition>;

const flag = (resource: string, requires?: string, feature?: string): PermissionDefinition => ({
  resource,
  kind: 'flag',
  ...(requires ? { requires } : {}),
  ...(feature ? { feature } : {}),
});

const special = {
  'customers.merge': flag('customers', 'customers.edit'),
  'opportunities.edit_probability': flag('opportunities', 'opportunities.edit'),
  'opportunities.reopen': flag('opportunities', 'opportunities.edit'),
  'proposals.edit_prices': flag('proposals', 'proposals.edit'),
  'proposals.exceed_discount': flag('proposals', 'proposals.edit'),
  'proposals.approve': flag('proposals', 'proposals.view'),
  'goals.view': { resource: 'goals', kind: 'scoped', feature: 'crm.goals' },
  'reports.view': { resource: 'reports', kind: 'scoped' },
  'reports.view_team_performance': flag('reports', 'reports.view'),
  /** D10: ajuste de supervisión del pronóstico (E12), dentro del alcance de las oportunidades. */
  'forecast.adjust': flag('opportunities', 'opportunities.view'),
  'communication.view': {
    resource: 'communication',
    kind: 'scoped',
    feature: 'crm.communication',
  },
  'communication.send': flag('communication', 'communication.view', 'crm.communication'),
  'automations.view': flag('automations', undefined, 'crm.automations'),
  'automations.manage': flag('automations', 'automations.view', 'crm.automations'),
  'fields.sensitive.view': flag('fields'),
  /** E13: documentos restringidos de los registros que ve (además de los que subió). */
  'files.restricted': flag('files'),
  'exports.large': flag('exports'),
  'audit.view': flag('audit'),
  'users_teams.manage': flag('users_teams'),
  'roles.manage': flag('roles'),
  'settings.organization.manage': flag('settings'),
  'settings.lists.manage': flag('settings'),
  'settings.currencies.manage': flag('settings'),
  'settings.pipelines.manage': flag('settings'),
  'settings.proposals.manage': flag('settings'),
  'settings.fields.manage': flag('settings'),
  /** Vistas de organización y por defecto por rol; vistas de cualquier equipo (E8). */
  'settings.views.manage': flag('settings'),
  /** Pipeline de renovaciones, días de aviso y reglas de salud (E9). */
  'settings.renewals.manage': flag('settings', undefined, 'crm.renewals'),
  /** Seguimiento de aperturas y clics (D15) y plantillas de correo compartidas (E10). */
  'settings.communication.manage': flag('settings', undefined, 'crm.communication'),
  /** E14: clientes de API y webhooks. Sin el plan, se pueden ver y revocar, no crear (D40). */
  'settings.integrations.manage': flag('settings'),
  /** E17: vincular un cliente con la identidad global (además de poder editarlo). */
  'identity.link': flag('customers', 'customers.edit'),
  /** E17: desvincular. Sólo el administrador en las plantillas (integracion-plataforma.md §5.6). */
  'identity.unlink': flag('customers', 'customers.view'),
  /** E17: ver los tickets de Desk de los clientes que ve, si la política lo permite. */
  'customers.view_linked_support': flag('customers', 'customers.view'),
  /** E17: ver el resumen de compras de Commerce de los clientes que ve, si la política lo permite. */
  'customers.view_linked_purchases': flag('customers', 'customers.view'),
} satisfies Record<string, PermissionDefinition>;

export type PermissionKey =
  RecordPermission | CatalogPermission | GoalPermission | keyof typeof special;

export const PERMISSIONS: Record<PermissionKey, PermissionDefinition> = {
  ...recordPermissions,
  ...catalogPermissions,
  ...goalPermissions,
  ...special,
};

export const PERMISSION_KEYS = Object.keys(PERMISSIONS) as PermissionKey[];

export const isPermissionKey = (v: string): v is PermissionKey =>
  Object.prototype.hasOwnProperty.call(PERMISSIONS, v);

/** Los permisos `flag` sólo admiten los extremos. */
export const isScopeAllowed = (key: PermissionKey, scope: PermissionScope): boolean =>
  PERMISSIONS[key].kind === 'scoped' || scope === 'none' || scope === 'org';

/** Un permiso de lectura sigue disponible aunque el plan ya no incluya la funcionalidad (D40). */
export const isReadPermission = (key: PermissionKey): boolean => key.endsWith('.view');

export type PermissionGrants = Partial<Record<PermissionKey, PermissionScope>>;

// ── Plantillas de roles ────────────────────────────────────────
export const ADMIN_ROLE_KEY = 'crm_admin';

const each = (
  actions: Partial<Record<keyof typeof RECORD_ACTIONS, PermissionScope>>,
): PermissionGrants =>
  Object.fromEntries(
    RECORD_RESOURCES.flatMap((r) => Object.entries(actions).map(([a, s]) => [`${r}.${a}`, s])),
  );

export interface RoleTemplate {
  key: string;
  name: { es: string; en: string };
  /** El administrador tiene siempre todo el catálogo: no se edita ni se elimina. */
  locked?: boolean;
  grants: PermissionGrants;
}

export const ROLE_TEMPLATES: RoleTemplate[] = [
  {
    key: 'seller',
    name: { es: 'Vendedor', en: 'Sales representative' },
    grants: {
      ...each({ view: 'own', create: 'org', edit: 'own' }),
      'catalog.view': 'org',
      'goals.view': 'own',
      'reports.view': 'own',
      'communication.view': 'own',
      'communication.send': 'org',
      'customers.view_linked_support': 'org',
      'customers.view_linked_purchases': 'org',
    },
  },
  {
    key: 'supervisor',
    name: { es: 'Supervisor', en: 'Supervisor' },
    grants: {
      ...each({ view: 'team', create: 'org', edit: 'team', export: 'team', assign: 'team' }),
      'customers.merge': 'org',
      'opportunities.edit_probability': 'org',
      'opportunities.reopen': 'org',
      'proposals.edit_prices': 'org',
      'proposals.approve': 'org',
      'catalog.view': 'org',
      'goals.view': 'team',
      // Crean objetivos para su equipo: el alcance lo limita `goals.view`.
      'goals.create': 'org',
      'goals.edit': 'org',
      'goals.delete': 'org',
      'forecast.adjust': 'org',
      'reports.view': 'team',
      'reports.view_team_performance': 'org',
      'communication.view': 'team',
      'communication.send': 'org',
      'identity.link': 'org',
      'customers.view_linked_support': 'org',
      'customers.view_linked_purchases': 'org',
    },
  },
  {
    key: 'management',
    name: { es: 'Gerencia', en: 'Management' },
    grants: {
      ...each({ view: 'org', create: 'org', edit: 'org', export: 'org', assign: 'org' }),
      'customers.merge': 'org',
      'opportunities.edit_probability': 'org',
      'opportunities.reopen': 'org',
      'proposals.edit_prices': 'org',
      'proposals.exceed_discount': 'org',
      'proposals.approve': 'org',
      'catalog.view': 'org',
      'goals.view': 'org',
      'goals.create': 'org',
      'goals.edit': 'org',
      'goals.delete': 'org',
      'forecast.adjust': 'org',
      'reports.view': 'org',
      'reports.view_team_performance': 'org',
      'communication.view': 'org',
      'communication.send': 'org',
      'automations.view': 'org',
      'files.restricted': 'org',
      'identity.link': 'org',
      'customers.view_linked_support': 'org',
      'customers.view_linked_purchases': 'org',
    },
  },
  {
    key: ADMIN_ROLE_KEY,
    name: { es: 'Administrador del CRM', en: 'CRM administrator' },
    locked: true,
    grants: {},
  },
  {
    key: 'read_only',
    name: { es: 'Sólo lectura', en: 'Read only' },
    grants: {
      ...each({ view: 'org' }),
      'catalog.view': 'org',
      'goals.view': 'org',
      'reports.view': 'org',
    },
  },
];

// ── API: entrada ───────────────────────────────────────────────
const LocalizedName = z.object({
  es: z.string().trim().min(1).max(80),
  en: z.string().trim().min(1).max(80).optional(),
});

const PermissionKeySchema = z.enum(PERMISSION_KEYS as [PermissionKey, ...PermissionKey[]]);

const Grants = z
  .array(
    z
      .object({ permission: PermissionKeySchema, scope: PermissionScope })
      .refine((g) => isScopeAllowed(g.permission, g.scope), {
        message: 'Scope not allowed for this permission',
        path: ['scope'],
      }),
  )
  .max(500)
  .refine((g) => new Set(g.map((x) => x.permission)).size === g.length, {
    message: 'Duplicated permission',
  });

export const CreateRoleSchema = z
  .object({
    name: LocalizedName,
    description: z.string().trim().max(500).nullish(),
    grants: Grants,
  })
  .strict();

export const UpdateRoleSchema = z
  .object({
    name: LocalizedName.optional(),
    description: z.string().trim().max(500).nullable().optional(),
    /** Reemplaza el conjunto completo de permisos del rol. */
    grants: Grants.optional(),
    version: z.number().int().positive(),
  })
  .strict();

export const AssignRoleSchema = z
  .object({ roleId: z.string().uuid(), version: z.number().int().positive() })
  .strict();

export const CreateOverrideSchema = z
  .object({
    permission: PermissionKeySchema,
    effect: z.enum(['grant', 'restrict']),
    /** grant: eleva hasta este alcance. restrict: limita a este alcance (none = quita). */
    scope: PermissionScope,
    expiresAt: z.string().datetime({ offset: true }).nullish(),
    reason: z.string().trim().min(1).max(500),
  })
  .strict()
  .refine((o) => isScopeAllowed(o.permission, o.scope), {
    message: 'Scope not allowed for this permission',
    path: ['scope'],
  })
  .refine((o) => (o.effect === 'grant' ? o.scope !== 'none' : o.scope !== 'org'), {
    message: 'This scope has no effect',
    path: ['scope'],
  });

export const CreateTeamSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(500).nullish(),
  })
  .strict();

export const UpdateTeamSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(500).nullable().optional(),
    isActive: z.boolean().optional(),
    version: z.number().int().positive(),
  })
  .strict();

const TeamRole = z.enum(['member', 'supervisor']);

export const SetTeamMembersSchema = z
  .object({
    members: z
      .array(z.object({ memberId: z.string().uuid(), teamRole: TeamRole }))
      .max(1000)
      .refine((m) => new Set(m.map((x) => x.memberId)).size === m.length, {
        message: 'Duplicated member',
      }),
    version: z.number().int().positive(),
  })
  .strict();

export const RecoverAdminSchema = z.object({ memberId: z.string().uuid().optional() }).strict();

// ── API: salida ────────────────────────────────────────────────
const RoleRef = z.object({ id: z.string().uuid(), key: z.string(), name: LocalizedName });

export const RoleSchema = RoleRef.extend({
  description: z.string().nullable(),
  isLocked: z.boolean(),
  isTemplateDerived: z.boolean(),
  memberCount: z.number().int(),
  grants: z.record(PermissionScope),
  version: z.number().int(),
});

export const TeamSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  description: z.string().nullable(),
  isActive: z.boolean(),
  members: z.array(
    z.object({ memberId: z.string().uuid(), displayName: z.string(), teamRole: TeamRole }),
  ),
  version: z.number().int(),
});

export const AccessMemberSchema = z.object({
  id: z.string().uuid(),
  displayName: z.string(),
  email: z.string(),
  status: z.enum(['active', 'deactivated', 'no_crm_access']),
  /** Informativo: no otorga acceso a datos (D37). */
  platformRoles: z.array(z.string()),
  /** null con acceso activo = "Pendiente de rol". */
  role: RoleRef.nullable(),
  teams: z.array(z.object({ id: z.string().uuid(), name: z.string(), teamRole: TeamRole })),
  lastSeenAt: z.string().nullable(),
  version: z.number().int(),
});

export const OverrideSchema = z.object({
  id: z.string().uuid(),
  permission: z.string(),
  effect: z.enum(['grant', 'restrict']),
  scope: PermissionScope,
  expiresAt: z.string().nullable(),
  reason: z.string(),
  grantedBy: z.string().uuid().nullable(),
  createdAt: z.string(),
});

/** "¿Qué puede hacer X?": valor final y de dónde sale. */
export const EffectivePermissionsSchema = z.object({
  memberId: z.string().uuid(),
  role: RoleRef.nullable(),
  permissions: z.array(
    z.object({
      permission: z.string(),
      scope: PermissionScope,
      roleScope: PermissionScope,
      /** override: hay una excepción vigente. requires: lo limita otro permiso. plan: no incluido. */
      limitedBy: z.array(z.enum(['override', 'requires', 'plan'])),
    }),
  ),
});

export const MyPermissionsSchema = z.object({
  role: RoleRef.nullable(),
  /** Sólo los concedidos. La UI los usa para mostrar u ocultar; la API es la única autoridad. */
  permissions: z.record(PermissionScope),
  teamIds: z.array(z.string().uuid()),
  /** No hay administrador del CRM activo y este usuario puede recuperarlo (D37). */
  canRecoverAdmin: z.boolean(),
});

export type CreateRole = z.infer<typeof CreateRoleSchema>;
export type UpdateRole = z.infer<typeof UpdateRoleSchema>;
export type AssignRole = z.infer<typeof AssignRoleSchema>;
export type CreateOverride = z.infer<typeof CreateOverrideSchema>;
export type CreateTeam = z.infer<typeof CreateTeamSchema>;
export type UpdateTeam = z.infer<typeof UpdateTeamSchema>;
export type SetTeamMembers = z.infer<typeof SetTeamMembersSchema>;
export type RecoverAdmin = z.infer<typeof RecoverAdminSchema>;
export type RoleDto = z.infer<typeof RoleSchema>;
export type TeamDto = z.infer<typeof TeamSchema>;
export type AccessMemberDto = z.infer<typeof AccessMemberSchema>;
export type OverrideDto = z.infer<typeof OverrideSchema>;
export type EffectivePermissions = z.infer<typeof EffectivePermissionsSchema>;
export type MyPermissions = z.infer<typeof MyPermissionsSchema>;
