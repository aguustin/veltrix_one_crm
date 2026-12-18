import { Test, type TestingModule } from '@nestjs/testing';
import type { PrismaClient } from '@crm/db';
import { newId } from '@crm/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CoreModule } from '../../src/core/core.module';
import { SystemDb } from '../../src/core/db/system-db';
import { TenantDb } from '../../src/core/db/tenant-db';
import { AuditLogJobs } from '../../src/modules/audit-log/audit-log.jobs';
import { AuditLogModule } from '../../src/modules/audit-log/audit-log.module';
import { adminClient, seedOrganization, useTestEnv } from './helpers';

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

/**
 * D12 (riesgo de pérdida de datos): la retención borra sólo lo que tiene más de 2 años, y la
 * aplicación sigue sin poder borrar ni modificar auditoría.
 */
describe('retención de auditoría', () => {
  let admin: PrismaClient;
  let moduleRef: TestingModule;
  let orgId: string;

  const insert = (occurredAt: Date, action: string) =>
    admin.auditLog.create({
      data: {
        id: newId(),
        occurredAt,
        organizationId: orgId,
        actorType: 'system',
        category: 'data',
        action,
        entityType: 'test',
      },
    });

  beforeAll(async () => {
    useTestEnv();
    admin = adminClient();
    moduleRef = await Test.createTestingModule({ imports: [CoreModule, AuditLogModule] }).compile();
    await moduleRef.init();
    ({ orgId } = await seedOrganization(admin, 'audit'));
  });

  afterAll(async () => {
    await moduleRef?.close();
    await admin?.$disconnect();
  });

  it('borra sólo lo vencido y la aplicación no puede borrar ni modificar', async () => {
    const now = Date.now();
    await insert(new Date(now - 3 * YEAR_MS), 'test.old');
    await insert(new Date(now - 2 * YEAR_MS + 24 * 60 * 60 * 1000), 'test.almost');
    await insert(new Date(now), 'test.recent');

    const tenantDb = moduleRef.get(TenantDb);
    for (const sql of [
      `DELETE FROM audit_log WHERE action LIKE 'test.%'`,
      `UPDATE audit_log SET action = 'x' WHERE action LIKE 'test.%'`,
    ]) {
      await expect(
        tenantDb.run((tx) => tx.$executeRawUnsafe(sql), { organizationId: orgId }),
        sql,
      ).rejects.toThrow();
    }
    // Ni el dueño de la base puede borrar filas recientes.
    await expect(
      admin.$executeRawUnsafe(`DELETE FROM audit_log WHERE action = 'test.recent'`),
    ).rejects.toThrow(/append-only/);

    const { deleted } = await moduleRef.get(AuditLogJobs).purge();
    expect(deleted).toBeGreaterThanOrEqual(1);
    const left = await admin.auditLog.findMany({
      where: { organizationId: orgId, action: { startsWith: 'test.' } },
      select: { action: true },
      orderBy: { occurredAt: 'asc' },
    });
    expect(left.map((r) => r.action)).toEqual(['test.almost', 'test.recent']);
    expect(await moduleRef.get(SystemDb).purgeAudit(100)).toBe(0);
  });
});
