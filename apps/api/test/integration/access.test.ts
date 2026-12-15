import { Test, type TestingModule } from '@nestjs/testing';
import { Reflector } from '@nestjs/core';
import { ROLE_TEMPLATES } from '@crm/contracts';
import type { PrismaClient } from '@crm/db';
import { newId } from '@crm/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { requestContext } from '../../src/core/context/request-context';
import { CoreModule } from '../../src/core/core.module';
import { TenantDb } from '../../src/core/db/tenant-db';
import { AccessAdminService } from '../../src/modules/access/access-admin.service';
import { AccessGuard } from '../../src/modules/access/access.guard';
import { AccessModule } from '../../src/modules/access/access.module';
import { AccessService } from '../../src/modules/access/access.service';
import { adminClient, seedOrganization, useTestEnv } from './helpers';

/** Autorización (riesgo muy alto): escalamiento, último administrador, recuperación y aislamiento. */
describe('administración de accesos', () => {
  let admin: PrismaClient;
  let moduleRef: TestingModule;
  let service: AccessAdminService;
  let access: AccessService;
  let tenantDb: TenantDb;
  let orgId: string;
  let roles: Record<string, string>;
  let boss: string;

  const as = <T>(memberId: string, fn: () => Promise<T>, organizationId = orgId): Promise<T> =>
    requestContext.run(
      { requestId: 't', organizationId, memberId, actorType: 'member', actorId: memberId },
      fn,
    );

  const addMember = async (label: string, roleKey?: string, platformRoles: string[] = []) => {
    const id = newId();
    await admin.member.create({
      data: {
        id,
        organizationId: orgId,
        platformUserId: `usr_${label}_${id.slice(-6)}`,
        displayName: label,
        email: `${label}@example.test`,
        status: 'active',
        platformRoles,
        roleId: roleKey ? roles[roleKey]! : null,
        syncedAt: new Date(),
      },
    });
    return id;
  };
  const roleOf = async (id: string) =>
    (await admin.member.findUniqueOrThrow({ where: { id } })).roleId;
  const version = async (id: string) =>
    (await admin.member.findUniqueOrThrow({ where: { id } })).version;

  beforeAll(async () => {
    useTestEnv();
    admin = adminClient();
    moduleRef = await Test.createTestingModule({ imports: [CoreModule, AccessModule] }).compile();
    await moduleRef.init();
    service = moduleRef.get(AccessAdminService);
    access = moduleRef.get(AccessService);
    tenantDb = moduleRef.get(TenantDb);
  });

  beforeEach(async () => {
    ({ orgId, memberId: boss } = await seedOrganization(admin, 'acc'));
    await tenantDb.run((tx) => service.ensureTemplates(tx), { organizationId: orgId });
    const rows = await admin.role.findMany({ where: { organizationId: orgId } });
    roles = Object.fromEntries(rows.map((r) => [r.key, r.id]));
    await admin.member.update({ where: { id: boss }, data: { roleId: roles.crm_admin! } });
  });

  afterAll(async () => {
    await moduleRef?.close();
    await admin?.$disconnect();
  });

  it('crear las plantillas dos veces no las duplica', async () => {
    await tenantDb.run((tx) => service.ensureTemplates(tx), { organizationId: orgId });
    expect(await admin.role.count({ where: { organizationId: orgId } })).toBe(
      ROLE_TEMPLATES.length,
    );
  });

  it('quien no administra accesos no puede cambiar nada', async () => {
    const seller = await addMember('seller', 'seller');
    const noRole = await addMember('norole');
    const attempts = (id: string) => [
      as(id, async () => service.assignRole(id, { roleId: roles.crm_admin!, version: 1 })),
      as(id, () => service.createRole({ name: { es: 'X' }, grants: [] })),
      as(id, () => service.createTeam({ name: 'X' })),
      as(id, () =>
        service.addOverride(id, {
          permission: 'customers.view',
          effect: 'grant',
          scope: 'org',
          reason: 'x',
        }),
      ),
    ];
    for (const r of await Promise.allSettled(attempts(seller))) {
      expect(r).toMatchObject({ status: 'rejected', reason: { code: 'forbidden' } });
    }
    for (const r of await Promise.allSettled(attempts(noRole))) {
      expect(r).toMatchObject({ status: 'rejected', reason: { code: 'role_required' } });
    }
    expect(await roleOf(seller)).toBe(roles.seller);
  });

  it('un gestor parcial no puede escalar: ni roles, ni excepciones, ni tocar a un administrador', async () => {
    const manager = await as(boss, () =>
      service.createRole({
        name: { es: 'Gestor' },
        grants: [
          { permission: 'roles.manage', scope: 'org' },
          { permission: 'users_teams.manage', scope: 'org' },
          { permission: 'customers.view', scope: 'own' },
        ],
      }),
    );
    const me = await addMember('manager');
    await as(boss, () => service.assignRole(me, { roleId: manager.id, version: 1 }));
    const peer = await addMember('peer', 'read_only');
    const escalation = { code: 'permission_escalation' };

    await expect(
      as(me, async () =>
        service.assignRole(me, { roleId: roles.crm_admin!, version: await version(me) }),
      ),
    ).rejects.toMatchObject(escalation);
    await expect(
      as(me, () => service.assignRole(peer, { roleId: roles.seller!, version: 1 })),
    ).rejects.toMatchObject(escalation);
    await expect(
      as(me, async () =>
        service.assignRole(boss, { roleId: manager.id, version: await version(boss) }),
      ),
    ).rejects.toMatchObject(escalation);
    await expect(
      as(me, () =>
        service.updateRole(manager.id, {
          version: 1,
          grants: [{ permission: 'customers.view', scope: 'org' }],
        }),
      ),
    ).rejects.toMatchObject(escalation);
    await expect(
      as(me, () =>
        service.createRole({
          name: { es: 'Y' },
          grants: [{ permission: 'audit.view', scope: 'org' }],
        }),
      ),
    ).rejects.toMatchObject(escalation);
    await expect(
      as(me, () =>
        service.addOverride(me, {
          permission: 'customers.view',
          effect: 'grant',
          scope: 'team',
          reason: 'x',
        }),
      ),
    ).rejects.toMatchObject(escalation);

    // Tampoco levanta una restricción impuesta sobre sí mismo.
    await as(boss, () =>
      service.addOverride(me, {
        permission: 'customers.view',
        effect: 'restrict',
        scope: 'none',
        reason: 'x',
      }),
    );
    const [override] = (await as(boss, () => service.listOverrides(me))).items;
    await expect(as(me, () => service.removeOverride(me, override!.id))).rejects.toMatchObject(
      escalation,
    );
    expect(await roleOf(me)).toBe(manager.id);
  });

  it('el rol de administrador no se edita, ni se elimina, ni admite excepciones', async () => {
    const locked = { code: 'role_locked' };
    await expect(
      as(boss, () => service.updateRole(roles.crm_admin!, { version: 1, grants: [] })),
    ).rejects.toMatchObject(locked);
    await expect(as(boss, () => service.deleteRole(roles.crm_admin!))).rejects.toMatchObject(
      locked,
    );
    await expect(
      as(boss, () =>
        service.addOverride(boss, {
          permission: 'roles.manage',
          effect: 'restrict',
          scope: 'none',
          reason: 'x',
        }),
      ),
    ).rejects.toMatchObject(locked);
  });

  it('siempre queda un administrador, también si dos se quitan el rol a la vez', async () => {
    await expect(
      as(boss, () => service.assignRole(boss, { roleId: roles.seller!, version: 1 })),
    ).rejects.toMatchObject({ code: 'last_admin' });
    expect(await roleOf(boss)).toBe(roles.crm_admin);

    const second = await addMember('second', 'crm_admin');
    const results = await Promise.allSettled([
      as(boss, () => service.assignRole(boss, { roleId: roles.seller!, version: 1 })),
      as(second, () => service.assignRole(second, { roleId: roles.seller!, version: 1 })),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(
      await admin.member.count({ where: { organizationId: orgId, roleId: roles.crm_admin! } }),
    ).toBe(1);
  });

  it('un rol global no da permisos y sólo recupera si no queda ningún administrador (D37)', async () => {
    const owner = await addMember('owner', undefined, ['owner']);
    const plain = await addMember('plain', undefined, ['member']);
    const ctx = await tenantDb.run((tx) => access.load(tx, owner), { organizationId: orgId });
    expect(access.granted(ctx)).toEqual({});

    await expect(as(owner, () => service.recoverAdmin())).rejects.toMatchObject({
      code: 'forbidden',
    });
    await admin.member.update({ where: { id: boss }, data: { status: 'deactivated' } });
    await expect(as(plain, () => service.recoverAdmin())).rejects.toMatchObject({
      code: 'forbidden',
    });
    await as(owner, () => service.recoverAdmin());
    expect(await roleOf(owner)).toBe(roles.crm_admin);
    expect(
      await admin.auditLog.count({
        where: { organizationId: orgId, action: 'access.admin_recovered', category: 'security' },
      }),
    ).toBe(1);
  });

  it('el arranque convierte en administrador sólo a quien estaba en la lista, una única vez (D38)', async () => {
    const listed = await addMember('listed');
    const other = await addMember('other', undefined, ['owner']);
    const row = (id: string) => admin.member.findUniqueOrThrow({ where: { id } });
    await admin.orgSettings.update({
      where: { organizationId: orgId },
      data: { bootstrapAdminIds: [(await row(listed)).platformUserId] },
    });
    const bootstrap = async (id: string) => {
      const member = await row(id);
      await tenantDb.run((tx) => service.bootstrapMember(tx, member), { organizationId: orgId });
    };
    await bootstrap(other);
    expect(await roleOf(other)).toBeNull();
    await bootstrap(listed);
    expect(await roleOf(listed)).toBe(roles.crm_admin);

    await admin.member.update({ where: { id: listed }, data: { roleId: null } });
    await bootstrap(listed);
    expect(await roleOf(listed)).toBeNull();
  });

  it('nada cruza organizaciones, ni por la API ni por claves foráneas', async () => {
    const foreign = await seedOrganization(admin, 'foreign');
    await tenantDb.run((tx) => service.ensureTemplates(tx), { organizationId: foreign.orgId });
    const foreignRole = await admin.role.findFirstOrThrow({
      where: { organizationId: foreign.orgId, key: 'seller' },
    });
    const mine = await addMember('mine', 'seller');
    const notFound = { code: 'not_found' };

    await expect(
      as(boss, () => service.assignRole(mine, { roleId: foreignRole.id, version: 1 })),
    ).rejects.toMatchObject(notFound);
    await expect(
      as(boss, () => service.assignRole(foreign.memberId, { roleId: roles.seller!, version: 1 })),
    ).rejects.toMatchObject(notFound);
    await expect(as(boss, () => service.effective(foreign.memberId))).rejects.toMatchObject(
      notFound,
    );
    const team = await as(boss, () => service.createTeam({ name: 'Ventas' }));
    await expect(
      as(boss, () =>
        service.setTeamMembers(team.id, {
          version: 1,
          members: [{ memberId: foreign.memberId, teamRole: 'member' }],
        }),
      ),
    ).rejects.toMatchObject({ code: 'validation_failed' });

    // Las FK no pasan por RLS: la clave compuesta es la que lo impide.
    await expect(
      tenantDb.run(
        (tx) =>
          tx.$executeRaw`UPDATE member SET role_id = ${foreignRole.id}::uuid WHERE id = ${mine}::uuid`,
        { organizationId: orgId },
      ),
    ).rejects.toThrow(/member_role_fkey/);
  });

  it('un supervisor alcanza a los miembros de su equipo activo, y deja de hacerlo al desactivarlo', async () => {
    const sup = await addMember('sup', 'supervisor');
    const seller = await addMember('rep', 'seller');
    const team = await as(boss, () => service.createTeam({ name: 'Norte' }));
    const saved = await as(boss, () =>
      service.setTeamMembers(team.id, {
        version: team.version,
        members: [
          { memberId: sup, teamRole: 'supervisor' },
          { memberId: seller, teamRole: 'member' },
        ],
      }),
    );
    const load = (id: string) =>
      tenantDb.run((tx) => access.load(tx, id), { organizationId: orgId });
    const record = { ownerId: seller, teamId: null };
    const supCtx = await load(sup);
    expect(() => access.assert(supCtx, 'customers.view', record)).not.toThrow();
    const sellerCtx = await load(seller);
    expect(() =>
      access.assert(sellerCtx, 'customers.view', { ownerId: sup, teamId: team.id }),
    ).toThrow(expect.objectContaining({ code: 'not_found' }));

    await as(boss, () => service.updateTeam(team.id, { version: saved.version, isActive: false }));
    const after = await load(sup);
    expect(() => access.assert(after, 'customers.view', record)).toThrow(
      expect.objectContaining({ code: 'not_found' }),
    );
  });

  it('el guard deniega una ruta que no declara su regla', async () => {
    const guard = new AccessGuard(new Reflector(), access);
    const context = { getHandler: () => () => undefined, getClass: () => class {} };
    await expect(as(boss, () => guard.canActivate(context as never))).rejects.toMatchObject({
      code: 'forbidden',
    });
  });
});
