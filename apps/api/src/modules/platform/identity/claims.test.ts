import { describe, expect, it } from 'vitest';
import { mapClaims } from './claims';

describe('mapClaims', () => {
  it('mapea los claims conceptuales de C01', () => {
    const identity = mapClaims({
      sub: 'usr_1',
      sid: 'sess_1',
      org_id: 'org_1',
      platform_roles: ['owner', 7],
      product_access: ['crm', 'desk'],
      amr: ['pwd', 'otp'],
      email: 'ana@example.test',
    });
    expect(identity).toMatchObject({
      subject: 'usr_1',
      sessionId: 'sess_1',
      platformOrgId: 'org_1',
      platformRoles: ['owner'],
      productAccess: true,
      amr: ['pwd', 'otp'],
      profile: { email: 'ana@example.test' },
    });
  });

  it('distingue acceso denegado de claim ausente', () => {
    expect(mapClaims({ sub: 'u', product_access: ['desk'] }).productAccess).toBe(false);
    expect(mapClaims({ sub: 'u' }).productAccess).toBeUndefined();
  });

  it('exige sub', () => {
    expect(() => mapClaims({})).toThrow();
  });
});
