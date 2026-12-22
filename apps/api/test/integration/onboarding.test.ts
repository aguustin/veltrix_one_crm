import { Test, type TestingModule } from '@nestjs/testing';
import { CreateActivitySchema, CreateOpportunitySchema } from '@crm/contracts';
import type { PrismaClient } from '@crm/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { requestContext } from '../../src/core/context/request-context';
import { CoreModule } from '../../src/core/core.module';
import { TenantDb } from '../../src/core/db/tenant-db';
import { AccessAdminService } from '../../src/modules/access/access-admin.service';
import { AccessService } from '../../src/modules/access/access.service';
import { ActivitiesService } from '../../src/modules/activities/activities.service';
import { CustomersService } from '../../src/modules/customers/customers.service';
import { ensureLeadStatuses } from '../../src/modules/leads/lead-status-defaults';
import { DemoDataService } from '../../src/modules/onboarding/demo.service';
import { OnboardingModule } from '../../src/modules/onboarding/onboarding.module';
import { SectorTemplatesService } from '../../src/modules/onboarding/templates.service';
import { OpportunitiesService } from '../../src/modules/sales/opportunities.service';
import { ensurePipeline } from '../../src/modules/sales/pipeline-defaults';
import { adminClient, seedOrganization, useTestEnv } from './helpers';

/** Tablas que guardan historia por diseño y no se limpian al quitar la demostración. */
const HISTORY = new Set(['audit_log', 'domain_event', 'consumer_receipt']);

/**
 * Riesgo muy alto: quitar la demostración borra definitivamente. Debe dejar la organización como
 * estaba (criterio E7: "sin residuos") y no tocar ningún registro real.
 */
describe('datos de demostración', () => {
  let admin: PrismaClient;
  let moduleRef: TestingModule;
  let access: AccessService;

  const as = <T>(organizationId: string, memberId: string, fn: () => Promise<T>): Promise<T> =>
    requestContext.run(
      { requestId: 't', organizationId, memberId, actorType: 'member', actorId: memberId },
      async () => {
        access.invalidate();
        await access.prepare();
        return fn();
      },
    );

  /** Filas por tabla de la organización. */
  const census = async (orgId: string) => {
    const tables = await admin.$queryRaw<{ table_name: string }[]>`
      SELECT c.table_name FROM information_schema.columns c
      JOIN information_schema.tables t USING (table_schema, table_name)
      WHERE c.table_schema = 'public' AND c.column_name = 'organization_id'
        AND t.table_type = 'BASE TABLE'`;
    const counts: Record<string, number> = {};
    for (const { table_name } of tables) {
      if (HISTORY.has(table_name)) continue;
      const [row] = await admin.$queryRawUnsafe<{ n: bigint }[]>(
        `SELECT count(*) AS n FROM "${table_name}" WHERE organization_id = $1::uuid`,
        orgId,
      );
      counts[table_name] = Number(row!.n);
    }
    return counts;
  };

  beforeAll(async () => {
    useTestEnv();
    admin = adminClient();
    moduleRef = await Test.createTestingModule({
      imports: [CoreModule, OnboardingModule],
    }).compile();
    await moduleRef.init();
    access = moduleRef.get(AccessService);
  });

  afterAll(async () => {
    await moduleRef?.close();
    await admin?.$disconnect();
  });

  it('se carga coherente con la plantilla y se elimina sin residuos ni daños', async () => {
    const { orgId, memberId } = await seedOrganization(admin, 'demo');
    await moduleRef.get(TenantDb).run(
      async (tx) => {
        await moduleRef.get(AccessAdminService).ensureTemplates(tx);
        await ensureLeadStatuses(tx);
        await ensurePipeline(tx);
      },
      { organizationId: orgId },
    );
    const role = await admin.role.findFirstOrThrow({
      where: { organizationId: orgId, key: 'crm_admin' },
    });
    await admin.member.update({ where: { id: memberId }, data: { roleId: role.id } });
    await admin.orgSettings.update({
      where: { organizationId: orgId },
      data: { baseCurrency: 'ARS' },
    });
    const run = <T>(fn: () => Promise<T>) => as(orgId, memberId, fn);
    const templates = moduleRef.get(SectorTemplatesService);
    const demo = moduleRef.get(DemoDataService);

    // La plantilla sólo agrega y aplicarla otra vez no cambia nada.
    const first = await run(() => templates.apply('software'));
    expect(first.added.pipelines).toBe(1);
    expect(first.defaultPipeline).toBe(true);
    const again = await run(() => templates.apply('software'));
    expect(again.added).toEqual({ pipelines: 0, listValues: 0, customFields: 0 });
    expect(await admin.pipeline.count({ where: { organizationId: orgId } })).toBe(2);

    // Un cliente real, antes de la demostración.
    const real = await run(() =>
      moduleRef.get(CustomersService).create({ kind: 'company', name: 'Cliente Real SA' }),
    );
    const before = await census(orgId);

    const loaded = await run(() => demo.load());
    expect(loaded.records).toBeGreaterThan(30);
    const settings = await admin.orgSettings.findUniqueOrThrow({
      where: { organizationId: orgId },
    });
    expect(settings.demoDataAt).not.toBeNull();
    const demoOpps = await admin.opportunity.findMany({
      where: { organizationId: orgId, isDemo: true },
      include: { pipeline: true },
    });
    expect(demoOpps.length).toBe(10);
    expect(
      demoOpps.every((o) => (o.pipeline.name as { es: string }).es === 'Ventas de software'),
    ).toBe(true);
    expect(demoOpps.filter((o) => o.status === 'won')).toHaveLength(3);
    // El ciclo de las ganadas es positivo: la creación quedó antes del cierre.
    for (const o of demoOpps.filter((x) => x.closedAt)) {
      expect(o.createdAt.getTime()).toBeLessThan(o.closedAt!.getTime());
    }
    await expect(run(() => demo.load())).rejects.toMatchObject({ code: 'conflict' });

    // Una oportunidad real sobre un cliente de demostración impide borrar: no se pierde nada real.
    const demoCompany = await admin.company.findFirstOrThrow({
      where: { organizationId: orgId, party: { isDemo: true } },
    });
    const blocker = await run(() =>
      moduleRef
        .get(OpportunitiesService)
        .create(CreateOpportunitySchema.parse({ name: 'Real', partyId: demoCompany.partyId })),
    );
    await expect(run(() => demo.remove())).rejects.toMatchObject({ code: 'conflict' });
    await admin.opportunity.delete({ where: { id: blocker.id } });

    // Una actividad real vinculada a un cliente real y a uno de demostración.
    const activity = await run(() =>
      moduleRef.get(ActivitiesService).create(
        CreateActivitySchema.parse({
          type: 'task',
          subject: 'Tarea real',
          ownerId: memberId,
          customerIds: [real.id, demoCompany.partyId],
          timezone: 'America/Argentina/Buenos_Aires',
        }),
      ),
    );

    const removed = await run(() => demo.remove());
    expect(removed.records).toBe(loaded.records);
    const after = await census(orgId);
    // La actividad real queda, con sus filas propias, sin el vínculo a la demostración.
    const kept = await admin.activityLink.findMany({ where: { activityId: activity.id } });
    expect(kept.map((l) => l.partyId)).toEqual([real.id]);
    for (const table of Object.keys(after)) {
      if (
        [
          'activity',
          'activity_link',
          'timeline_entry',
          'timeline_entry_link',
          'search_document',
        ].includes(table)
      )
        continue;
      expect([table, after[table]]).toEqual([table, before[table]]);
    }
    expect(after.activity).toBe(before.activity! + 1);
    expect(after.activity_link).toBe(before.activity_link! + 1);
    expect(await admin.party.count({ where: { organizationId: orgId, isDemo: true } })).toBe(0);
    expect(await admin.demoRecord.count({ where: { organizationId: orgId } })).toBe(0);
    expect(
      (await admin.orgSettings.findUniqueOrThrow({ where: { organizationId: orgId } })).demoDataAt,
    ).toBeNull();
    expect(await admin.party.count({ where: { id: real.id } })).toBe(1);
  });
});
