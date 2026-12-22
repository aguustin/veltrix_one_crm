import { Readable } from 'node:stream';
import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigureImportSchema, type ImportEntity, type PermissionScope } from '@crm/contracts';
import type { PrismaClient } from '@crm/db';
import { newId } from '@crm/shared';
import type { Job } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { requestContext } from '../../src/core/context/request-context';
import { CoreModule } from '../../src/core/core.module';
import { TenantDb } from '../../src/core/db/tenant-db';
import { JobRegistry } from '../../src/core/queue/job-registry';
import { QueueName } from '../../src/core/queue/queues';
import { AccessAdminService } from '../../src/modules/access/access-admin.service';
import { AccessService } from '../../src/modules/access/access.service';
import { FILE_SCANNER, OBJECT_STORAGE } from '../../src/modules/collaboration/storage';
import { CustomersService } from '../../src/modules/customers/customers.service';
import { DataExchangeModule } from '../../src/modules/data-exchange/data-exchange.module';
import { IMPORT_STEPS, ImportsService } from '../../src/modules/data-exchange/imports.service';
import { adminClient, seedOrganization, useTestEnv } from './helpers';

/** Riesgo muy alto: una importación escribe miles de registros y deshacerla los elimina. */
describe('importaciones', () => {
  const files = new Map<string, Buffer>();
  let admin: PrismaClient;
  let moduleRef: TestingModule;
  let access: AccessService;
  let imports: ImportsService;
  let customers: CustomersService;
  let orgId: string;
  let boss: string;
  let ana: string;
  let roleId: string;

  const as = <T>(memberId: string, fn: () => Promise<T>, organizationId = orgId): Promise<T> =>
    requestContext.run(
      { requestId: 't', organizationId, memberId, actorType: 'member', actorId: memberId },
      async () => {
        access.invalidate();
        await access.prepare();
        return fn();
      },
    );
  const step = (memberId: string, name: keyof typeof IMPORT_STEPS, importId: string) =>
    moduleRef.get(JobRegistry).resolve(QueueName.exchange, IMPORT_STEPS[name])!({
      name: IMPORT_STEPS[name],
      data: { organizationId: orgId, memberId, importId },
      attemptsMade: 0,
      opts: { attempts: 1 },
    } as Job);
  const validated = async (
    memberId: string,
    entity: ImportEntity,
    csv: string,
    config: Record<string, unknown>,
  ) => {
    const body = Buffer.from(csv);
    const { import: job } = await as(memberId, () =>
      imports.create({ entity, filename: 'base.csv', sizeBytes: body.length }),
    );
    files.set(`${orgId}/imports/${job.id}.csv`, body);
    await as(memberId, () => imports.complete(job.id));
    await step(memberId, 'analyze', job.id);
    await as(memberId, () => imports.configure(job.id, ConfigureImportSchema.parse(config)));
    await step(memberId, 'validate', job.id);
    return job.id;
  };
  const grant = async (permissionKey: string, scope: PermissionScope) => {
    await admin.rolePermission.deleteMany({ where: { roleId, permissionKey } });
    await admin.rolePermission.create({
      data: { roleId, permissionKey, organizationId: orgId, scope },
    });
  };
  const COMPANIES = {
    mapping: {
      fields: {
        name: { header: 'Empresa' },
        taxId: { header: 'CUIT' },
        email: { header: 'Correo' },
        city: { header: 'Ciudad' },
      },
    },
    matchBy: 'taxId',
    strategy: 'both',
  };

  beforeAll(async () => {
    useTestEnv();
    admin = adminClient();
    moduleRef = await Test.createTestingModule({ imports: [CoreModule, DataExchangeModule] })
      .overrideProvider(OBJECT_STORAGE)
      .useValue({
        presignUpload: async (key: string) => ({ url: key, headers: {} }),
        size: async (key: string) => files.get(key)?.length ?? null,
        read: async (key: string) => Readable.from([files.get(key)!]),
      })
      .overrideProvider(FILE_SCANNER)
      .useValue({ scan: async () => 'clean' })
      .compile();
    await moduleRef.init();
    access = moduleRef.get(AccessService);
    imports = moduleRef.get(ImportsService);
    customers = moduleRef.get(CustomersService);
    ({ orgId, memberId: boss } = await seedOrganization(admin, 'imports'));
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
  });

  afterAll(async () => {
    await moduleRef?.close();
    await admin?.$disconnect();
  });

  it('respeta permisos y alcance: no modifica lo ajeno ni muestra importaciones de otros', async () => {
    const foreign = await as(boss, () =>
      customers.create({ kind: 'company', name: 'Del jefe', taxId: '30-1' }),
    );
    const file =
      'Empresa;CUIT;Correo;Ciudad\r\nCambiada;30-1;x@x.test;Rosario\r\nNueva;30-2;;Salta';
    // Sin permiso de importar, ni siquiera empieza.
    await expect(validated(ana, 'companies', file, COMPANIES)).rejects.toMatchObject({
      code: 'forbidden',
    });

    await grant('customers.import', 'org');
    const id = await validated(ana, 'companies', file, COMPANIES);
    const { items } = await as(ana, () => imports.rows(id, { after: 0, limit: 10 }));
    expect(items.map((r) => [r.rowNumber, r.status, r.errors[0]?.code])).toEqual([
      [2, 'invalid', 'not_editable'],
      [3, 'create', undefined],
    ]);
    await as(ana, () => imports.run(id, {}));
    await step(ana, 'run', id);
    expect(await as(ana, () => imports.get(id))).toMatchObject({
      status: 'completed',
      counts: { created: 1, updated: 0, invalid: 1 },
      // Sin permiso para eliminar, no puede deshacer.
      canUndo: false,
    });
    const same = await as(boss, () => customers.get(foreign.id));
    expect(same.name).toBe('Del jefe');

    // Otra organización no la ve; otro usuario sin administración, tampoco.
    const other = await seedOrganization(admin, 'imports2');
    const reads = await moduleRef
      .get(TenantDb)
      .run((tx) => tx.importRow.count(), { organizationId: other.orgId });
    expect(reads).toBe(0);
    const bossImport = await validated(boss, 'companies', file, COMPANIES);
    await expect(as(ana, () => imports.get(bossImport))).rejects.toMatchObject({
      code: 'not_found',
    });
  });

  it('deshacer elimina sólo lo creado que nadie modificó', async () => {
    const existing = await as(boss, () =>
      customers.create({ kind: 'company', name: 'Existente', taxId: '40-0' }),
    );
    const id = await validated(
      boss,
      'companies',
      [
        'Empresa,CUIT,Correo,Ciudad',
        'Intacta,40-1,a@a.test,Rosario',
        'Editada,40-2,,',
        'Con contacto,40-3,,',
        'Con nota etiquetada,40-4,,',
        'Existente SA,40-0,e@e.test,Salta',
        'Repetida,40-1,,',
        ',40-9,,',
      ].join('\n'),
      COMPANIES,
    );
    await as(boss, () => imports.run(id, { tag: 'Lote 1' }));
    await step(boss, 'run', id);
    // Un reintento del mismo trabajo no vuelve a crear nada.
    await step(boss, 'run', id);
    const done = await as(boss, () => imports.get(id));
    expect(done).toMatchObject({
      status: 'completed',
      counts: { created: 4, updated: 1, skipped: 1, invalid: 1, failed: 0 },
      canUndo: true,
    });
    const of = async (name: string) =>
      admin.party.findFirstOrThrow({ where: { organizationId: orgId, displayName: name } });
    const edited = await of('Editada');
    await as(boss, () =>
      customers.update(edited.id, { version: edited.version, commercialConditions: 'Contado' }),
    );
    const linked = await of('Con contacto');
    await as(boss, () =>
      customers.create({ kind: 'person', firstName: 'Eva', link: { partyId: linked.id } }),
    );
    // Etiquetar no cambia la versión del registro, pero es una modificación.
    const tagged = await of('Con nota etiquetada');
    const tag = await admin.tag.create({
      data: { id: newId(), organizationId: orgId, name: 'VIP', color: 'blue' },
    });
    await as(boss, () =>
      customers.bulk({ ids: [tagged.id], action: { type: 'tags', add: [tag.id], remove: [] } }),
    );

    await as(boss, () => imports.undo(id));
    await step(boss, 'undo', id);
    expect(await as(boss, () => imports.get(id))).toMatchObject({
      status: 'reverted',
      counts: { reverted: 1, created: 3 },
    });
    const alive = await admin.party.findMany({
      where: {
        organizationId: orgId,
        deletedAt: null,
        displayName: {
          in: ['Intacta', 'Editada', 'Con contacto', 'Con nota etiquetada', 'Existente SA'],
        },
      },
      select: { displayName: true },
    });
    expect(alive.map((p) => p.displayName).sort()).toEqual([
      'Con contacto',
      'Con nota etiquetada',
      'Editada',
      'Existente SA',
    ]);
    // Lo actualizado conserva sus cambios y sus datos anteriores.
    expect(await as(boss, () => customers.get(existing.id))).toMatchObject({
      name: 'Existente SA',
    });
  });
});
