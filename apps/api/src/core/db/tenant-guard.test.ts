import { describe, expect, it } from 'vitest';
import { applyTenantGuard, TenantGuardError } from './tenant-guard';

const ORG = '0193b3a0-0000-7000-8000-000000000001';
const OTHER = '0193b3a0-0000-7000-8000-000000000002';

describe('applyTenantGuard', () => {
  it('inyecta la organización en lecturas', () => {
    expect(applyTenantGuard('Member', 'findMany', { where: { status: 'active' } }, ORG)).toEqual({
      where: { status: 'active', organizationId: ORG },
    });
    expect(applyTenantGuard('Member', 'count', undefined, ORG)).toEqual({
      where: { organizationId: ORG },
    });
  });

  it('inyecta la organización al crear, también en lote', () => {
    expect(applyTenantGuard('ListValue', 'create', { data: { key: 'a' } }, ORG)).toEqual({
      data: { key: 'a', organizationId: ORG },
    });
    const many = applyTenantGuard(
      'ListValue',
      'createMany',
      { data: [{ key: 'a' }, { key: 'b' }] },
      ORG,
    );
    expect(many?.data).toEqual([
      { key: 'a', organizationId: ORG },
      { key: 'b', organizationId: ORG },
    ]);
  });

  it('rechaza una organización distinta en where, data o claves compuestas', () => {
    expect(() =>
      applyTenantGuard('Member', 'findFirst', { where: { organizationId: OTHER } }, ORG),
    ).toThrow(TenantGuardError);
    expect(() =>
      applyTenantGuard('Member', 'create', { data: { organizationId: OTHER } }, ORG),
    ).toThrow(TenantGuardError);
    expect(() =>
      applyTenantGuard(
        'Member',
        'update',
        { where: { id: 'x' }, data: { organizationId: OTHER } },
        ORG,
      ),
    ).toThrow(TenantGuardError);
    expect(() =>
      applyTenantGuard(
        'Member',
        'findUnique',
        {
          where: { organizationId_platformUserId: { organizationId: OTHER, platformUserId: 'u' } },
        },
        ORG,
      ),
    ).toThrow(TenantGuardError);
  });

  it('protege upsert en where, create y update', () => {
    const out = applyTenantGuard(
      'UserPreference',
      'upsert',
      { where: { memberId: 'm' }, create: { memberId: 'm' }, update: {} },
      ORG,
    );
    expect(out).toEqual({
      where: { memberId: 'm', organizationId: ORG },
      create: { memberId: 'm', organizationId: ORG },
      update: {},
    });
  });

  it('usa id para la tabla raíz de organizaciones', () => {
    expect(applyTenantGuard('OrganizationRef', 'findFirst', {}, ORG)).toEqual({
      where: { id: ORG },
    });
    expect(() =>
      applyTenantGuard('OrganizationRef', 'findFirst', { where: { id: OTHER } }, ORG),
    ).toThrow(TenantGuardError);
  });

  it('falla cerrado sin organización o con modelos sin clasificar', () => {
    expect(() => applyTenantGuard('Member', 'findMany', {}, undefined)).toThrow(/sin organización/);
    expect(() => applyTenantGuard('Unknown', 'findMany', {}, ORG)).toThrow(/sin clasificar/);
  });

  it('deja pasar modelos de sistema y consultas crudas', () => {
    expect(applyTenantGuard('PlatformEventReceipt', 'findMany', { where: {} }, undefined)).toEqual({
      where: {},
    });
    expect(applyTenantGuard(undefined, '$queryRaw', { x: 1 }, undefined)).toEqual({ x: 1 });
  });
});
