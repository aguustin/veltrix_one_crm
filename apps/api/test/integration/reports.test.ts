import { Test, type TestingModule } from '@nestjs/testing';
import {
  CreateOpportunitySchema,
  OpportunityQuerySchema,
  ReportFiltersSchema,
  WinOpportunitySchema,
  type Drill,
  type Report,
} from '@crm/contracts';
import type { PrismaClient } from '@crm/db';
import { addDays, localDate, newId } from '@crm/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { requestContext } from '../../src/core/context/request-context';
import { CoreModule } from '../../src/core/core.module';
import { TenantDb } from '../../src/core/db/tenant-db';
import { AccessAdminService } from '../../src/modules/access/access-admin.service';
import { AccessService } from '../../src/modules/access/access.service';
import { CustomersService } from '../../src/modules/customers/customers.service';
import { ensureLeadStatuses } from '../../src/modules/leads/lead-status-defaults';
import { ReportingModule } from '../../src/modules/reporting/reporting.module';
import { ReportsService } from '../../src/modules/reporting/reports.service';
import { OpportunitiesService } from '../../src/modules/sales/opportunities.service';
import { ensurePipeline } from '../../src/modules/sales/pipeline-defaults';
import { adminClient, seedOrganization, useTestEnv } from './helpers';

/**
 * Riesgo muy alto: un reporte agrega datos de toda la organización. Cada usuario debe ver sólo las
 * cifras de su alcance (R-ACC), y cada cifra debe coincidir con su listado equivalente (criterio E7).
 */
describe('reportes', () => {
  let admin: PrismaClient;
  let moduleRef: TestingModule;
  let access: AccessService;
  let reports: ReportsService;
  let opportunities: OpportunitiesService;
  let customers: CustomersService;

  const as = <T>(organizationId: string, memberId: string, fn: () => Promise<T>): Promise<T> =>
    requestContext.run(
      { requestId: 't', organizationId, memberId, actorType: 'member', actorId: memberId },
      async () => {
        access.invalidate();
        await access.prepare();
        return fn();
      },
    );

  const seed = async (label: string) => {
    const { orgId, memberId: boss } = await seedOrganization(admin, label);
    await moduleRef.get(TenantDb).run(
      async (tx) => {
        await moduleRef.get(AccessAdminService).ensureTemplates(tx);
        await ensureLeadStatuses(tx);
        await ensurePipeline(tx);
      },
      { organizationId: orgId },
    );
    await admin.orgSettings.update({
      where: { organizationId: orgId },
      data: { baseCurrency: 'ARS' },
    });
    const roles = Object.fromEntries(
      (await admin.role.findMany({ where: { organizationId: orgId } })).map((r) => [r.key, r.id]),
    );
    await admin.member.update({ where: { id: boss }, data: { roleId: roles.crm_admin! } });
    const seller = async (name: string) => {
      const id = newId();
      await admin.member.create({
        data: {
          id,
          organizationId: orgId,
          platformUserId: `usr_${name}_${id}`,
          displayName: name,
          email: `${name}@example.test`,
          status: 'active',
          roleId: roles.seller!,
          syncedAt: new Date(),
        },
      });
      return id;
    };
    return { orgId, boss, ana: await seller('Ana'), bruno: await seller('Bruno') };
  };

  beforeAll(async () => {
    useTestEnv();
    admin = adminClient();
    moduleRef = await Test.createTestingModule({
      imports: [CoreModule, ReportingModule],
    }).compile();
    await moduleRef.init();
    access = moduleRef.get(AccessService);
    reports = moduleRef.get(ReportsService);
    opportunities = moduleRef.get(OpportunitiesService);
    customers = moduleRef.get(CustomersService);
  });

  afterAll(async () => {
    await moduleRef?.close();
    await admin?.$disconnect();
  });

  const metricOf = (report: Report, key: string) => {
    if (key === 'K02') {
      // K02 se informa por etapa en el embudo.
      const rows = report.blocks.flatMap((b) => b.tables).find((t) => t.id === 'funnel')!.rows;
      const k01 = report.blocks.flatMap((b) => b.metrics).find((m) => m.key === 'K01')!;
      return { ...k01, value: rows.reduce((a, r) => a + (r.cells.K02 ?? 0), 0) };
    }
    return report.blocks.flatMap((b) => b.metrics).find((m) => m.key === key)!;
  };
  /** Cantidad de registros del listado al que lleva la cifra. */
  const listed = async (orgId: string, memberId: string, d: Drill) =>
    (
      await as(orgId, memberId, () =>
        opportunities.query(
          OpportunityQuerySchema.parse({ tab: d.tab, filters: d.filters, limit: 200 }),
        ),
      )
    ).items.length;

  it('cada usuario ve sólo su alcance y cada cifra coincide con su listado', async () => {
    const { orgId, boss, ana, bruno } = await seed('reports');
    const today = localDate(new Date(), 'America/Argentina/Buenos_Aires');
    const filters = ReportFiltersSchema.parse({ from: addDays(today, -29), to: today });
    const opp = async (memberId: string, name: string, amount?: string) => {
      const party = await as(orgId, memberId, () =>
        customers.create({ kind: 'company', name: `${name} SA` }),
      );
      return as(orgId, memberId, () =>
        opportunities.create(
          CreateOpportunitySchema.parse({
            name,
            partyId: party.id,
            ...(amount ? { amount, currency: 'ARS' } : {}),
          }),
        ),
      );
    };
    await opp(ana, 'Abierta con importe', '1000');
    await opp(ana, 'Abierta sin importe');
    const won = await opp(ana, 'Ganada', '1500');
    await as(orgId, ana, () =>
      opportunities.win(won.id, WinOpportunitySchema.parse({ version: won.version })),
    );
    await opp(bruno, 'De Bruno', '500');

    const mine = await as(orgId, ana, () => reports.section('summary', filters));
    expect(mine.scope).toBe('own');
    expect(metricOf(mine, 'K02').value).toBe(2);
    expect(metricOf(mine, 'K01')).toMatchObject({ value: 1000, excluded: 1 });
    expect(metricOf(mine, 'K05').value).toBe(1);
    expect(metricOf(mine, 'K04').value).toBe(1500);
    // La cifra y su listado son la misma consulta.
    for (const key of ['K02', 'K05']) {
      const m = metricOf(mine, key);
      expect(await listed(orgId, ana, m.drill!)).toBe(m.value);
    }
    expect(await listed(orgId, ana, metricOf(mine, 'K01').excludedDrill!)).toBe(1);

    const other = await as(orgId, bruno, () => reports.section('summary', filters));
    expect(metricOf(other, 'K02').value).toBe(1);
    expect(metricOf(other, 'K05').value).toBe(0);
    expect(metricOf(other, 'K01').value).toBe(500);

    const all = await as(orgId, boss, () => reports.section('summary', filters));
    expect(all.scope).toBe('org');
    expect(metricOf(all, 'K02').value).toBe(3);
    expect(await listed(orgId, boss, metricOf(all, 'K02').drill!)).toBe(3);

    // El rendimiento del equipo exige su permiso; el vendedor no lo tiene.
    await expect(
      as(orgId, ana, () => reports.section('performance', filters)),
    ).rejects.toMatchObject({ code: 'forbidden' });
    const ranking = await as(orgId, boss, () => reports.section('performance', filters));
    expect(ranking.blocks[0]!.tables[0]!.rows.map((r) => r.label).sort()).toEqual(['Ana', 'Bruno']);

    // Inicio según el alcance de reports.view.
    expect((await as(orgId, ana, () => reports.home(filters))).profile).toBe('seller');
    expect((await as(orgId, boss, () => reports.home(filters))).profile).toBe('admin');

    // Otra organización no ve nada de ésta.
    const foreign = await seed('reports-b');
    const empty = await as(foreign.orgId, foreign.boss, () => reports.section('summary', filters));
    expect(metricOf(empty, 'K02').value).toBe(0);
    expect(metricOf(empty, 'K05').value).toBe(0);
  });
});
