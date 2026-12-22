import { Test, type TestingModule } from '@nestjs/testing';
import { CreateExportSchema, type PermissionScope } from '@crm/contracts';
import type { PrismaClient } from '@crm/db';
import { newId } from '@crm/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { requestContext } from '../../src/core/context/request-context';
import { CoreModule } from '../../src/core/core.module';
import { TenantDb } from '../../src/core/db/tenant-db';
import { AccessAdminService } from '../../src/modules/access/access-admin.service';
import { AccessService } from '../../src/modules/access/access.service';
import { OBJECT_STORAGE } from '../../src/modules/collaboration/storage';
import { CustomersService } from '../../src/modules/customers/customers.service';
import { DataExchangeModule } from '../../src/modules/data-exchange/data-exchange.module';
import { ExportsService } from '../../src/modules/data-exchange/exports.service';
import { adminClient, seedOrganization, useTestEnv } from './helpers';

/** D14 (riesgo muy alto: fuga de datos): una exportación nunca excede el permiso de exportar. */
describe('exportaciones', () => {
  const files = new Map<string, string>();
  const storage = {
    put: async (key: string, body: Buffer) => void files.set(key, body.toString('utf8')),
    presignDownload: async (key: string) => key,
    delete: async (key: string) => void files.delete(key),
  };
  let admin: PrismaClient;
  let moduleRef: TestingModule;
  let access: AccessService;
  let exporter: ExportsService;
  let orgId: string;
  let boss: string;
  let ana: string;
  let roleId: string;

  const as = <T>(memberId: string, fn: () => Promise<T>): Promise<T> =>
    requestContext.run(
      { requestId: 't', organizationId: orgId, memberId, actorType: 'member', actorId: memberId },
      async () => {
        access.invalidate();
        await access.prepare();
        return fn();
      },
    );
  const exportCsv = (memberId: string) =>
    as(memberId, () =>
      exporter.create(
        CreateExportSchema.parse({
          entity: 'customers',
          query: { sort: [], filters: [] },
          columns: ['name'],
          format: 'csv',
        }),
      ),
    );
  const grantExport = async (scope: PermissionScope) => {
    const key = { roleId, permissionKey: 'customers.export' };
    await admin.rolePermission.deleteMany({ where: key });
    await admin.rolePermission.create({ data: { ...key, organizationId: orgId, scope } });
    await admin.rolePermission.updateMany({
      where: { roleId, permissionKey: 'customers.view' },
      data: { scope: 'org' },
    });
  };

  beforeAll(async () => {
    useTestEnv();
    admin = adminClient();
    moduleRef = await Test.createTestingModule({ imports: [CoreModule, DataExchangeModule] })
      .overrideProvider(OBJECT_STORAGE)
      .useValue(storage)
      .compile();
    await moduleRef.init();
    access = moduleRef.get(AccessService);
    exporter = moduleRef.get(ExportsService);
    ({ orgId, memberId: boss } = await seedOrganization(admin, 'exports'));
    await moduleRef
      .get(TenantDb)
      .run((tx) => moduleRef.get(AccessAdminService).ensureTemplates(tx), {
        organizationId: orgId,
      });
    const roles = await admin.role.findMany({ where: { organizationId: orgId } });
    roleId = roles.find((r) => r.key === 'seller')!.id;
    await admin.member.update({
      where: { id: boss },
      data: { roleId: roles.find((r) => r.key === 'crm_admin')!.id },
    });
    ana = newId();
    await admin.member.create({
      data: {
        id: ana,
        organizationId: orgId,
        platformUserId: `usr_${ana}`,
        displayName: 'Ana',
        email: 'ana@example.test',
        status: 'active',
        roleId,
        syncedAt: new Date(),
      },
    });
    const customers = moduleRef.get(CustomersService);
    await as(boss, () => customers.create({ kind: 'company', name: 'Del jefe' }));
    await as(ana, () => customers.create({ kind: 'company', name: '=De Ana' }));
  });

  afterAll(async () => {
    await moduleRef?.close();
    await admin?.$disconnect();
  });

  it('respeta el permiso de exportar aunque el de ver sea mayor, y queda auditada', async () => {
    // El rol de vendedor no exporta.
    await expect(exportCsv(ana)).rejects.toMatchObject({ code: 'forbidden' });

    // Ve toda la organización, pero sólo puede exportar lo propio.
    await grantExport('own');
    const own = await exportCsv(ana);
    expect(own).toMatchObject({ status: 'ready', rowCount: 1 });
    const body = files.get(own.downloadUrl!)!;
    expect(body).toContain("'=De Ana"); // sin fórmulas ejecutables
    expect(body).not.toContain('Del jefe');

    await grantExport('org');
    expect((await exportCsv(ana)).rowCount).toBe(2);

    // La descarga es de quien la pidió.
    await expect(as(boss, () => exporter.get(own.id))).rejects.toMatchObject({
      code: 'not_found',
    });
    const entry = await admin.auditLog.findFirst({
      where: { organizationId: orgId, action: 'export.created', entityId: own.id },
    });
    expect(entry).toMatchObject({ actorId: ana, category: 'data_exchange' });
  });
});
