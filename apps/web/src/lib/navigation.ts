import type { PermissionKey } from '@crm/contracts';
import {
  BarChart3,
  Building2,
  CalendarClock,
  CalendarDays,
  FileText,
  Handshake,
  House,
  Mail,
  Package,
  Settings,
  Target,
  Workflow,
  type LucideIcon,
} from 'lucide-react';

export type ModuleId =
  | 'home'
  | 'customers'
  | 'leads'
  | 'opportunities'
  | 'proposals'
  | 'renewals'
  | 'activities'
  | 'communication'
  | 'automations'
  | 'reports'
  | 'catalog'
  | 'settings';

export interface AppModule {
  id: ModuleId;
  href: string;
  icon: LucideIcon;
  group: 'top' | 'commercial' | 'work' | 'analysis' | 'bottom';
  permission?: PermissionKey;
  /** Habilitación del plan. Sin ella el módulo no aparece (integracion-plataforma.md C04). */
  feature?: string;
  /** Atajo: G y después esta letra. */
  key?: string;
  /** En la barra inferior móvil. */
  mobile?: boolean;
}

/**
 * Módulos en el orden de docs/ux-ui.md §2.2. Los de P2 que faltan (automatizaciones) se agregan con
 * su etapa: no se muestran ítems "próximamente".
 */
export const MODULES: AppModule[] = [
  { id: 'home', href: '/home', icon: House, group: 'top', key: 'h', mobile: true },
  {
    id: 'customers',
    href: '/customers',
    icon: Building2,
    group: 'commercial',
    permission: 'customers.view',
    key: 'c',
    mobile: true,
  },
  {
    id: 'leads',
    href: '/leads',
    icon: Target,
    group: 'commercial',
    permission: 'leads.view',
    key: 'l',
  },
  {
    id: 'opportunities',
    href: '/opportunities',
    icon: Handshake,
    group: 'commercial',
    permission: 'opportunities.view',
    key: 'o',
    mobile: true,
  },
  {
    id: 'proposals',
    href: '/proposals',
    icon: FileText,
    group: 'commercial',
    permission: 'proposals.view',
    key: 'p',
  },
  {
    id: 'renewals',
    href: '/renewals',
    icon: CalendarClock,
    group: 'commercial',
    permission: 'services.view',
    feature: 'crm.renewals',
    key: 'r',
  },
  {
    id: 'activities',
    href: '/activities',
    icon: CalendarDays,
    group: 'work',
    permission: 'activities.view',
    key: 'a',
    mobile: true,
  },
  {
    id: 'communication',
    href: '/communication',
    icon: Mail,
    group: 'work',
    permission: 'communication.view',
    feature: 'crm.communication',
    key: 'm',
  },
  {
    id: 'automations',
    href: '/automations',
    icon: Workflow,
    group: 'work',
    permission: 'automations.view',
    feature: 'crm.automations',
  },
  {
    id: 'reports',
    href: '/reports',
    icon: BarChart3,
    group: 'analysis',
    permission: 'reports.view',
  },
  { id: 'catalog', href: '/catalog', icon: Package, group: 'bottom', permission: 'catalog.view' },
  { id: 'settings', href: '/settings', icon: Settings, group: 'bottom' },
];

export interface AccessView {
  can: (...anyOf: PermissionKey[]) => boolean;
  hasFeature: (feature: string) => boolean;
}

export const visibleModules = ({ can, hasFeature }: AccessView): AppModule[] =>
  MODULES.filter(
    (m) => (!m.permission || can(m.permission)) && (!m.feature || hasFeature(m.feature)),
  );

export interface CreateAction {
  id: string;
  label:
    | 'logCall'
    | 'logMeeting'
    | 'createTask'
    | 'createNote'
    | 'createCompany'
    | 'createPerson'
    | 'createTeam'
    | 'createRole'
    | 'createLead';
  /** Página que abre, o diálogo que se muestra sin salir de la actual. */
  target: { href: string } | { dialog: 'call' | 'meeting' | 'task' | 'note' };
  permission: PermissionKey;
}

/** Lo que se puede crear desde el encabezado. Cada etapa agrega sus entidades. */
export const CREATE_ACTIONS: CreateAction[] = [
  { id: 'call', label: 'logCall', target: { dialog: 'call' }, permission: 'activities.create' },
  {
    id: 'meeting',
    label: 'logMeeting',
    target: { dialog: 'meeting' },
    permission: 'activities.create',
  },
  { id: 'task', label: 'createTask', target: { dialog: 'task' }, permission: 'activities.create' },
  { id: 'note', label: 'createNote', target: { dialog: 'note' }, permission: 'customers.edit' },
  {
    id: 'lead',
    label: 'createLead',
    target: { href: '/leads?new=1' },
    permission: 'leads.create',
  },
  {
    id: 'company',
    label: 'createCompany',
    target: { href: '/customers?new=company' },
    permission: 'customers.create',
  },
  {
    id: 'person',
    label: 'createPerson',
    target: { href: '/customers?new=person' },
    permission: 'customers.create',
  },
  {
    id: 'team',
    label: 'createTeam',
    target: { href: '/settings/teams?new=1' },
    permission: 'users_teams.manage',
  },
  {
    id: 'role',
    label: 'createRole',
    target: { href: '/settings/roles/new' },
    permission: 'roles.manage',
  },
];

export type SettingsPage =
  | 'me'
  | 'notifications'
  | 'organization'
  | 'orgNotifications'
  | 'users'
  | 'teams'
  | 'roles'
  | 'overrides'
  | 'fields'
  | 'lists'
  | 'tags'
  | 'leadStatuses'
  | 'pipelines'
  | 'templates'
  | 'currencies'
  | 'proposals'
  | 'renewals'
  | 'communication'
  | 'trash'
  | 'imports'
  | 'audit'
  | 'requirements'
  | 'forms'
  | 'sharedViews'
  | 'sectorPackages'
  | 'integrations';

export interface SettingsEntry {
  id: SettingsPage;
  href: string;
  /** Basta con uno. Vacío: cualquier usuario. */
  anyOf: PermissionKey[];
}

export const SETTINGS_GROUPS: { id: string; entries: SettingsEntry[] }[] = [
  {
    id: 'personal',
    entries: [
      { id: 'me', href: '/settings/me', anyOf: [] },
      { id: 'notifications', href: '/settings/me/notifications', anyOf: [] },
    ],
  },
  {
    id: 'general',
    entries: [
      {
        id: 'organization',
        href: '/settings/organization',
        anyOf: ['settings.organization.manage'],
      },
      {
        id: 'orgNotifications',
        href: '/settings/notifications',
        anyOf: ['settings.organization.manage'],
      },
      {
        id: 'sectorPackages',
        href: '/settings/sector-packages',
        anyOf: ['settings.organization.manage'],
      },
    ],
  },
  {
    id: 'people',
    entries: [
      { id: 'users', href: '/settings/users', anyOf: ['users_teams.manage'] },
      { id: 'teams', href: '/settings/teams', anyOf: ['users_teams.manage'] },
    ],
  },
  {
    id: 'access',
    entries: [
      { id: 'roles', href: '/settings/roles', anyOf: ['roles.manage', 'users_teams.manage'] },
      { id: 'overrides', href: '/settings/roles/overrides', anyOf: ['roles.manage'] },
    ],
  },
  {
    id: 'data',
    entries: [
      { id: 'fields', href: '/settings/fields', anyOf: ['settings.fields.manage'] },
      {
        id: 'requirements',
        href: '/settings/requirements',
        anyOf: ['settings.fields.manage'],
      },
      { id: 'forms', href: '/settings/forms', anyOf: ['settings.fields.manage'] },
      { id: 'sharedViews', href: '/settings/views', anyOf: ['settings.views.manage'] },
      { id: 'lists', href: '/settings/lists', anyOf: ['settings.lists.manage'] },
      { id: 'tags', href: '/settings/tags', anyOf: ['settings.lists.manage'] },
      { id: 'leadStatuses', href: '/settings/lead-statuses', anyOf: ['settings.lists.manage'] },
      { id: 'pipelines', href: '/settings/pipelines', anyOf: ['settings.pipelines.manage'] },
      {
        id: 'templates',
        href: '/settings/activity-templates',
        anyOf: ['settings.lists.manage'],
      },
      { id: 'currencies', href: '/settings/currencies', anyOf: ['settings.currencies.manage'] },
      { id: 'proposals', href: '/settings/proposals', anyOf: ['settings.proposals.manage'] },
      { id: 'renewals', href: '/settings/renewals', anyOf: ['settings.renewals.manage'] },
      {
        id: 'communication',
        href: '/settings/communication',
        anyOf: ['settings.communication.manage'],
      },
      {
        id: 'trash',
        href: '/settings/trash',
        anyOf: [
          'customers.delete',
          'leads.delete',
          'opportunities.delete',
          'proposals.delete',
          'services.delete',
        ],
      },
    ],
  },
  {
    id: 'control',
    entries: [
      {
        id: 'imports',
        href: '/settings/imports',
        anyOf: ['customers.import', 'leads.import', 'opportunities.import', 'activities.import'],
      },
      { id: 'audit', href: '/settings/audit', anyOf: ['audit.view'] },
      {
        id: 'integrations',
        href: '/settings/integrations',
        anyOf: ['settings.integrations.manage'],
      },
    ],
  },
];

export const visibleSettings = (can: AccessView['can']) =>
  SETTINGS_GROUPS.map((g) => ({
    ...g,
    entries: g.entries.filter((e) => e.anyOf.length === 0 || can(...e.anyOf)),
  })).filter((g) => g.entries.length > 0);

/** `/settings/roles/overrides` no debe marcar también `/settings/roles`. */
export const activeSetting = (pathname: string): SettingsEntry | undefined =>
  SETTINGS_GROUPS.flatMap((g) => g.entries)
    .filter((e) => pathname === e.href || pathname.startsWith(`${e.href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0];
