import { PLANS, seed } from './seed.js';

/** Estado en memoria de la plataforma simulada. Se reinicia con el proceso. */
export class Store {
  constructor() {
    Object.assign(this, seed());
  }

  org(id) {
    return this.organizations[id] ?? null;
  }

  membership(orgId, userId) {
    return this.memberships.find((m) => m.orgId === orgId && m.userId === userId) ?? null;
  }

  membershipsOf(userId) {
    return this.memberships.filter((m) => m.userId === userId);
  }

  entitlements(orgId, product = 'crm') {
    const org = this.org(orgId);
    const p = org?.products[product];
    if (!org || !p?.enabled) return { enabled: false, plan: null, features: [], limits: {} };
    const plan = PLANS[p.plan] ?? { features: [], limits: {} };
    return { enabled: true, plan: p.plan, features: plan.features, limits: plan.limits };
  }

  /** Forma conceptual de PlatformMember (C03). */
  member(orgId, userId, product = 'crm') {
    const m = this.membership(orgId, userId);
    const u = this.users[userId];
    if (!m || !u) return null;
    return {
      userId: u.id,
      displayName: u.name,
      email: u.email,
      locale: u.locale,
      timezone: u.timezone,
      status: u.status,
      platformRoles: m.roles,
      crmAccess: m.products.includes(product),
    };
  }

  members(orgId, product = 'crm') {
    return this.memberships
      .filter((m) => m.orgId === orgId)
      .map((m) => this.member(orgId, m.userId, product));
  }
}
