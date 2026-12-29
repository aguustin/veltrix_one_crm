/**
 * Datos sembrados de la plataforma simulada. Nombres ficticios.
 * Ids opacos con prefijo (la plataforma real puede usar otro formato: el CRM no lo supone).
 */
export function seed() {
  return {
    organizations: {
      org_acme: {
        id: 'org_acme',
        name: 'Acme Distribución',
        status: 'active',
        locale: 'es',
        timezone: 'America/Argentina/Buenos_Aires',
        products: { crm: { enabled: true, plan: 'growth' } },
      },
      org_globex: {
        id: 'org_globex',
        name: 'Globex Services',
        status: 'active',
        locale: 'en',
        timezone: 'America/New_York',
        products: { crm: { enabled: true, plan: 'starter' } },
      },
      org_initech: {
        id: 'org_initech',
        name: 'Initech Consultores',
        status: 'active',
        locale: 'es',
        timezone: 'America/Mexico_City',
        products: { crm: { enabled: false, plan: null } },
      },
    },
    users: {
      usr_ana: {
        id: 'usr_ana',
        name: 'Ana Gómez',
        email: 'ana@acme.test',
        locale: 'es',
        timezone: 'America/Argentina/Buenos_Aires',
        status: 'active',
      },
      usr_bruno: {
        id: 'usr_bruno',
        name: 'Bruno Díaz',
        email: 'bruno@acme.test',
        locale: 'es',
        timezone: 'America/Argentina/Buenos_Aires',
        status: 'active',
      },
      usr_carla: {
        id: 'usr_carla',
        name: 'Carla Ruiz',
        email: 'carla@acme.test',
        locale: 'es',
        timezone: 'America/Argentina/Buenos_Aires',
        status: 'active',
      },
      usr_dan: {
        id: 'usr_dan',
        name: 'Dan Smith',
        email: 'dan@globex.test',
        locale: 'en',
        timezone: 'America/New_York',
        status: 'active',
      },
    },
    /** Membresías: roles globales y productos habilitados por usuario y organización. */
    memberships: [
      { orgId: 'org_acme', userId: 'usr_ana', roles: ['owner'], products: ['crm'] },
      { orgId: 'org_acme', userId: 'usr_bruno', roles: ['member'], products: ['crm'] },
      { orgId: 'org_acme', userId: 'usr_carla', roles: ['member'], products: [] },
      { orgId: 'org_globex', userId: 'usr_ana', roles: ['member'], products: ['crm'] },
      { orgId: 'org_globex', userId: 'usr_dan', roles: ['admin'], products: ['crm'] },
      { orgId: 'org_initech', userId: 'usr_dan', roles: ['owner'], products: ['crm'] },
    ],
  };
}

/** Catálogo PROPUESTO de funcionalidades y límites por plan (docs/integracion-plataforma.md C04). */
export const PLANS = {
  starter: {
    features: [],
    limits: {
      'crm.seats': 5,
      'crm.pipelines': 1,
      'crm.custom_fields_per_entity': 10,
      'crm.audit_retention_days': 90,
    },
  },
  growth: {
    features: [
      'crm.automations',
      'crm.sequences',
      'crm.communication',
      'crm.goals',
      'crm.renewals',
      'crm.integrations.mailbox',
      'crm.integrations.whatsapp',
    ],
    limits: {
      'crm.seats': 25,
      'crm.pipelines': 5,
      'crm.custom_fields_per_entity': 50,
      'crm.audit_retention_days': 365,
    },
  },
  scale: {
    features: [
      'crm.automations',
      'crm.sequences',
      'crm.communication',
      'crm.email_tracking',
      'crm.goals',
      'crm.renewals',
      'crm.advanced_reports',
      'crm.custom_reports',
      'crm.api',
      'crm.webhooks',
      'crm.integrations.mailbox',
      'crm.integrations.whatsapp',
      'crm.audit_extended',
    ],
    limits: {
      'crm.seats': 200,
      'crm.pipelines': 25,
      'crm.custom_fields_per_entity': 200,
      'crm.audit_retention_days': 1825,
      'crm.api_requests_day': 10000,
    },
  },
};
