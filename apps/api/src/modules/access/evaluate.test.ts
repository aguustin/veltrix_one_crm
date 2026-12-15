import {
  PERMISSION_KEYS,
  PERMISSIONS,
  PermissionScope,
  ROLE_TEMPLATES,
  SCOPE_RANK,
  isReadPermission,
  isScopeAllowed,
  type PermissionKey,
} from '@crm/contracts';
import { describe, expect, it } from 'vitest';
import {
  covers,
  evaluatePermissions,
  isWithinScope,
  scopeWhere,
  type EvaluationInput,
  type Principal,
  type RecordAccess,
} from './evaluate';

const now = new Date('2026-12-15T12:00:00Z');
const SCOPES = PermissionScope.options;

function run(
  grants: Partial<Record<PermissionKey, PermissionScope>>,
  over: Partial<EvaluationInput> = {},
) {
  return evaluatePermissions({
    role: {
      isLocked: false,
      grants: Object.entries(grants).map(([permissionKey, scope]) => ({ permissionKey, scope })),
    },
    overrides: [],
    features: 'all',
    now,
    ...over,
  });
}

/** Concede el permiso y toda su cadena de requisitos con el alcance máximo. */
function withChain(key: PermissionKey, scope: PermissionScope) {
  const grants: Partial<Record<PermissionKey, PermissionScope>> = {};
  let req = PERMISSIONS[key].requires as PermissionKey | undefined;
  while (req) {
    grants[req] = 'org';
    req = PERMISSIONS[req].requires as PermissionKey | undefined;
  }
  grants[key] = scope;
  return grants;
}

describe('matriz de permisos generada desde el catálogo', () => {
  it('sin rol o con un rol vacío no se concede nada', () => {
    for (const result of [run({}), run({}, { role: null })]) {
      for (const key of PERMISSION_KEYS) expect(result[key].scope, key).toBe('none');
    }
  });

  it.each(PERMISSION_KEYS)('%s: concede exactamente el alcance del rol y nada más', (key) => {
    for (const scope of SCOPES.filter((s) => isScopeAllowed(key, s))) {
      const granted = withChain(key, scope);
      const result = run(granted);
      expect(result[key].scope).toBe(scope);
      for (const other of PERMISSION_KEYS) {
        if (!(other in granted)) expect(result[other].scope, other).toBe('none');
      }
    }
  });

  it.each(PERMISSION_KEYS.filter((k) => PERMISSIONS[k].requires))(
    '%s: nunca supera al permiso que requiere',
    (key) => {
      const requires = PERMISSIONS[key].requires as PermissionKey;
      expect(run({ [key]: 'org' })[key].scope).toBe('none');
      for (const base of SCOPES.filter((s) => isScopeAllowed(requires, s))) {
        const result = run({ ...withChain(requires, base), [key]: 'org' })[key].scope;
        if (PERMISSIONS[key].kind === 'scoped') expect(result).toBe(base);
        else expect(result).toBe(base === 'none' ? 'none' : 'org');
      }
    },
  );

  it.each(PERMISSION_KEYS.filter((k) => PERMISSIONS[k].feature))(
    '%s: sin la funcionalidad del plan sólo se puede leer (D40)',
    (key) => {
      const result = run(withChain(key, 'org'), { features: new Set() })[key];
      expect(result.scope).toBe(isReadPermission(key) ? 'org' : 'none');
      const withPlan = run(withChain(key, 'org'), {
        features: new Set([PERMISSIONS[key].feature as string]),
      });
      expect(withPlan[key].scope).toBe('org');
    },
  );

  it('claves desconocidas y alcances inválidos no conceden nada', () => {
    const result = run({
      ['customers.hack' as PermissionKey]: 'org',
      'roles.manage': 'team',
      ['__proto__' as PermissionKey]: 'org',
    });
    for (const key of PERMISSION_KEYS) expect(result[key].scope, key).toBe('none');
  });

  it('las plantillas sólo usan alcances válidos y ninguna no bloqueada administra accesos', () => {
    for (const t of ROLE_TEMPLATES) {
      for (const [key, scope] of Object.entries(t.grants)) {
        expect(isScopeAllowed(key as PermissionKey, scope), `${t.key}.${key}`).toBe(true);
      }
      if (t.locked) continue;
      const result = run(t.grants);
      expect(result['roles.manage'].scope).toBe('none');
      expect(result['users_teams.manage'].scope).toBe('none');
      // Ninguna concesión de plantilla queda recortada por un requisito ausente.
      for (const [key, scope] of Object.entries(t.grants)) {
        expect(result[key as PermissionKey].scope, `${t.key}.${key}`).toBe(scope);
      }
    }
  });
});

describe('excepciones por usuario', () => {
  const base = { 'customers.view': 'team', 'customers.edit': 'own' } as const;
  const o = (
    effect: 'grant' | 'restrict',
    scope: PermissionScope,
    expiresAt: Date | null = null,
    permissionKey: PermissionKey = 'customers.view',
  ) => ({ effect, scope, expiresAt, permissionKey });

  it('la restricción prevalece sobre la concesión, en cualquier orden', () => {
    const list = [o('grant', 'org'), o('restrict', 'own')];
    for (const overrides of [list, [...list].reverse()]) {
      expect(run(base, { overrides })['customers.view'].scope).toBe('own');
    }
  });

  it('restringir la lectura arrastra a las acciones que dependen de ella', () => {
    const result = run(base, { overrides: [o('restrict', 'none')] });
    expect(result['customers.view'].scope).toBe('none');
    expect(result['customers.edit'].scope).toBe('none');
  });

  it('una excepción vencida no tiene efecto, ni siquiera en el instante exacto', () => {
    expect(run(base, { overrides: [o('grant', 'org', now)] })['customers.view'].scope).toBe('team');
    const later = new Date(now.getTime() + 1);
    expect(run(base, { overrides: [o('grant', 'org', later)] })['customers.view'].scope).toBe(
      'org',
    );
  });

  it('no alcanzan a quien no tiene rol ni degradan al administrador', () => {
    const overrides = [o('grant', 'org')];
    expect(run({}, { role: null, overrides })['customers.view'].scope).toBe('none');
    const admin = run(
      {},
      {
        role: { isLocked: true, grants: [] },
        overrides: PERMISSION_KEYS.map((k) => o('restrict', 'none', null, k)),
      },
    );
    for (const key of PERMISSION_KEYS) expect(admin[key].scope, key).toBe('org');
  });
});

describe('alcances sobre registros (S06)', () => {
  const who: Principal = { memberId: 'u', teamIds: ['t1'], supervisedMemberIds: ['u', 's1'] };
  const records: RecordAccess[] = ['u', 's1', 'x', null].flatMap((ownerId) =>
    ['t1', 't2', null].map((teamId) => ({ ownerId, teamId })),
  );

  it('own, team y org incluyen exactamente lo documentado', () => {
    const seen = (scope: PermissionScope) =>
      records.filter((r) => isWithinScope(scope, who, r)).map((r) => `${r.ownerId}/${r.teamId}`);
    expect(seen('none')).toEqual([]);
    expect(seen('own')).toEqual(['u/t1', 'u/t2', 'u/null']);
    expect(seen('team')).toEqual([
      'u/t1',
      'u/t2',
      'u/null',
      's1/t1',
      's1/t2',
      's1/null',
      'x/t1',
      'null/t1',
    ]);
    expect(seen('org')).toHaveLength(records.length);
  });

  it('el filtro de listados devuelve lo mismo que la evaluación por registro', () => {
    const principals: Principal[] = [who, { memberId: 'u', teamIds: [], supervisedMemberIds: [] }];
    for (const p of principals) {
      for (const scope of SCOPES) {
        const where = scopeWhere(scope, p);
        for (const r of records) {
          const matches =
            !where.id &&
            (!where.OR ||
              where.OR.some((c) =>
                'ownerId' in c
                  ? r.ownerId !== null && c.ownerId.in.includes(r.ownerId)
                  : r.teamId !== null && c.teamId.in.includes(r.teamId),
              ));
          expect(matches, `${scope} ${JSON.stringify(r)}`).toBe(isWithinScope(scope, p, r));
        }
      }
    }
  });
});

describe('autoridad para conceder', () => {
  it('sólo cubre alcances iguales o menores en cada permiso', () => {
    for (const mine of SCOPES) {
      const actor = run({ 'customers.view': mine });
      for (const wanted of SCOPES) {
        expect(covers(actor, [['customers.view', wanted]])).toBe(
          SCOPE_RANK[wanted] <= SCOPE_RANK[mine],
        );
      }
      expect(covers(actor, [['roles.manage', 'org']])).toBe(false);
    }
  });
});
