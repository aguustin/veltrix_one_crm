import type { TestingModule } from '@nestjs/testing';
import { ORGANIZATION_ROOT_TABLE, SYSTEM_TABLES, type PrismaClient } from '@crm/db';
import { newId } from '@crm/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantDb } from '../../src/core/db/tenant-db';
import { adminClient, createCoreTestingModule, seedOrganization } from './helpers';

/**
 * Suite de aislamiento (criterio de finalización de E0): un usuario de la organización A no puede
 * leer ni escribir filas de B, ni siquiera con SQL crudo a través del cliente de aplicación.
 */
describe('aislamiento multi-tenant (RLS)', () => {
  let admin: PrismaClient;
  let moduleRef: TestingModule;
  let tenantDb: TenantDb;
  let a: { orgId: string; memberId: string };
  let b: { orgId: string; memberId: string };

  beforeAll(async () => {
    admin = adminClient();
    a = await seedOrganization(admin, 'alfa');
    b = await seedOrganization(admin, 'beta');
    moduleRef = await createCoreTestingModule();
    tenantDb = moduleRef.get(TenantDb);
  });

  afterAll(async () => {
    await moduleRef?.close();
    await admin?.$disconnect();
  });

  it('toda tabla con organization_id tiene RLS forzada y política para crm_app', async () => {
    const rows = await admin.$queryRaw<
      { table: string; rls: boolean; forced: boolean; policies: number; has_org: boolean }[]
    >`
      SELECT c.relname AS table, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
             (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid
                AND (SELECT oid FROM pg_roles WHERE rolname = 'crm_app') = ANY(p.polroles)) AS policies,
             EXISTS (SELECT 1 FROM information_schema.columns col
                      WHERE col.table_schema = 'public' AND col.table_name = c.relname
                        AND col.column_name = 'organization_id') AS has_org
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')`;

    const system = new Set<string>(SYSTEM_TABLES);
    for (const t of rows) {
      if (system.has(t.table)) {
        expect(t.has_org, `${t.table} es de sistema y no debe tener organization_id`).toBe(false);
        continue;
      }
      expect(
        t.has_org || t.table === ORGANIZATION_ROOT_TABLE,
        `${t.table} no está clasificada (tenant/sistema)`,
      ).toBe(true);
      expect(t.rls && t.forced, `${t.table} sin RLS forzada`).toBe(true);
      expect(t.policies, `${t.table} sin política para crm_app`).toBeGreaterThan(0);
    }
  });

  it('el rol de aplicación no evade RLS ni es dueño de las tablas', async () => {
    const [role] = await admin.$queryRaw<{ bypass: boolean; superuser: boolean }[]>`
      SELECT rolbypassrls AS bypass, rolsuper AS superuser FROM pg_roles WHERE rolname = 'crm_app_user'`;
    expect(role).toEqual({ bypass: false, superuser: false });
    const owned = await admin.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public' AND tableowner IN ('crm_app', 'crm_app_user')`;
    expect(owned[0]?.n).toBe(0);
  });

  it('con contexto A sólo se ven filas de A, también con SQL crudo', async () => {
    await tenantDb.run(
      async (tx) => {
        const members = await tx.member.findMany();
        expect(members.map((m) => m.organizationId)).toEqual([a.orgId]);

        for (const table of [
          'member',
          'org_settings',
          'user_preference',
          'list_value',
          'organization_ref',
        ]) {
          const col = table === 'organization_ref' ? 'id' : 'organization_id';
          const rows = await tx.$queryRawUnsafe<{ org: string }[]>(
            `SELECT ${col}::text AS org FROM ${table}`,
          );
          expect(rows.length, table).toBeGreaterThan(0);
          expect(new Set(rows.map((r) => r.org)), table).toEqual(new Set([a.orgId]));
        }
        // Pedir explícitamente filas de B no devuelve nada.
        const leak = await tx.$queryRaw<
          unknown[]
        >`SELECT 1 FROM member WHERE organization_id = ${b.orgId}::uuid`;
        expect(leak).toHaveLength(0);
      },
      { organizationId: a.orgId },
    );
  });

  it('sin contexto de organización no se ve nada', async () => {
    const prisma = (moduleRef.get(TenantDb) as unknown as { prisma: { client: PrismaClient } })
      .prisma.client;
    const rows = await prisma.$queryRaw<unknown[]>`SELECT 1 FROM member`;
    expect(rows).toHaveLength(0);
  });

  it('no se pueden escribir filas de otra organización (WITH CHECK)', async () => {
    await expect(
      tenantDb.run(
        (tx) =>
          tx.$executeRaw`INSERT INTO list_value (id, organization_id, list_key, key, label, updated_at)
                         VALUES (${newId()}::uuid, ${b.orgId}::uuid, 'source', 'x', '{}', now())`,
        { organizationId: a.orgId },
      ),
    ).rejects.toThrow(/row-level security/);

    const updated = await tenantDb.run(
      (tx) =>
        tx.$executeRaw`UPDATE member SET display_name = 'pwned' WHERE organization_id = ${b.orgId}::uuid`,
      { organizationId: a.orgId },
    );
    expect(updated).toBe(0);
  });

  it('la extensión de Prisma rechaza una organización distinta a la del contexto', async () => {
    await expect(
      tenantDb.run((tx) => tx.member.findMany({ where: { organizationId: b.orgId } }), {
        organizationId: a.orgId,
      }),
    ).rejects.toThrow(/no coincide/);
  });

  it('la auditoría y el outbox son append-only para la aplicación', async () => {
    await expect(
      tenantDb.run((tx) => tx.$executeRaw`UPDATE audit_log SET action = 'x'`, {
        organizationId: a.orgId,
      }),
    ).rejects.toThrow(/permission denied/);
    await expect(
      tenantDb.run((tx) => tx.$executeRaw`DELETE FROM audit_log`, { organizationId: a.orgId }),
    ).rejects.toThrow(/permission denied/);
    await expect(
      tenantDb.run((tx) => tx.$executeRaw`DELETE FROM domain_event`, { organizationId: a.orgId }),
    ).rejects.toThrow(/permission denied/);
  });

  it('ni el dueño del esquema puede modificar la auditoría (trigger)', async () => {
    await admin.auditLog.create({
      data: {
        id: newId(),
        occurredAt: new Date(),
        organizationId: a.orgId,
        actorType: 'system',
        category: 'data',
        action: 't',
        entityType: 't',
      },
    });
    await expect(admin.$executeRaw`UPDATE audit_log SET action = 'x'`).rejects.toThrow(
      /append-only/,
    );
  });
});
