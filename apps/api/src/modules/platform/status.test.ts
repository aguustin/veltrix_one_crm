import { describe, expect, it } from 'vitest';
import { deriveMemberStatus } from './members/member-sync.service';
import { deriveStatus } from './tenancy/organization-sync.service';

const ent = (enabled: boolean) => ({ enabled, plan: null, features: [], limits: {} });
const org = (status: 'active' | 'suspended' | 'deleted') => ({ id: 'o', name: 'O', status });
const member = (status: 'active' | 'deactivated', crmAccess: boolean) => ({
  userId: 'u',
  displayName: 'U',
  email: 'u@x.test',
  status,
  platformRoles: [],
  crmAccess,
});

describe('derivación de estados desde la plataforma', () => {
  it('organización', () => {
    expect(deriveStatus(org('active'), ent(true))).toBe('active');
    expect(deriveStatus(org('active'), ent(false))).toBe('product_disabled');
    expect(deriveStatus(org('suspended'), ent(true))).toBe('suspended');
    expect(deriveStatus(org('deleted'), ent(true))).toBe('deleted');
  });

  it('miembro', () => {
    expect(deriveMemberStatus(member('active', true))).toBe('active');
    expect(deriveMemberStatus(member('active', false))).toBe('no_crm_access');
    expect(deriveMemberStatus(member('deactivated', true))).toBe('deactivated');
    expect(deriveMemberStatus(null)).toBe('deactivated');
  });
});
