import { Test, type TestingModule } from '@nestjs/testing';
import {
  CreateGoalSchema,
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
import { GoalsService } from '../../src/modules/reporting/goals.service';
import { PerformanceSnapshots } from '../../src/modules/reporting/performance-snapshots';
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
  let goals: GoalsService;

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
    goals = moduleRef.get(GoalsService);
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

  /**
   * Criterio E12: el avance de un objetivo coincide con las oportunidades que lo componen, en las
   * tres formas de atribuir (persona, equipo del registro y miembros del equipo).
   */
  it('el avance de un objetivo coincide con sus oportunidades', async () => {
    const { orgId, boss, ana, bruno } = await seed('goals');
    await admin.organizationRef.update({
      where: { id: orgId },
      data: { entitlements: { features: ['crm.goals'] } },
    });
    const teamId = newId();
    await admin.team.create({ data: { id: teamId, organizationId: orgId, name: 'Norte' } });
    await admin.teamMembership.createMany({
      data: [ana, bruno].map((memberId) => ({
        organizationId: orgId,
        teamId,
        memberId,
        teamRole: 'member' as const,
      })),
    });
    const today = localDate(new Date(), 'America/Argentina/Buenos_Aires');
    const win = async (memberId: string, name: string, amount: string, team: boolean) => {
      const party = await as(orgId, memberId, () =>
        customers.create({ kind: 'company', name: `${name} SA` }),
      );
      const o = await as(orgId, memberId, () =>
        opportunities.create(
          CreateOpportunitySchema.parse({
            name,
            partyId: party.id,
            amount,
            currency: 'ARS',
            ...(team ? { teamId } : {}),
          }),
        ),
      );
      await as(orgId, memberId, () =>
        opportunities.win(o.id, WinOpportunitySchema.parse({ version: o.version })),
      );
    };
    await win(ana, 'Ana en equipo', '1500', true);
    await win(ana, 'Ana sin equipo', '700', false);
    await win(bruno, 'Bruno en equipo', '300', true);
    // Abierta: no suma a importe ganado.
    const party = await as(orgId, ana, () =>
      customers.create({ kind: 'company', name: 'Abierta SA' }),
    );
    await as(orgId, ana, () =>
      opportunities.create(
        CreateOpportunitySchema.parse({
          name: 'Abierta',
          partyId: party.id,
          amount: '900',
          currency: 'ARS',
        }),
      ),
    );

    const create = (assignee: unknown) =>
      as(orgId, boss, () =>
        goals.create(
          CreateGoalSchema.parse({
            name: 'Ganado del mes',
            metric: 'won_amount',
            periodType: 'month',
            periodStart: today,
            target: '5000',
            assignee,
          }),
        ),
      );
    const [own] = await create({ type: 'member', members: [{ memberId: ana }] });
    const [byRecord] = await create({ type: 'team', teamId, attribution: 'record_team' });
    const [byMembers] = await create({ type: 'team', teamId, attribution: 'members' });

    const cases: [string, number, string[]][] = [
      [own!.id, 2200, ['Ana en equipo', 'Ana sin equipo']],
      [byRecord!.id, 1800, ['Ana en equipo', 'Bruno en equipo']],
      [byMembers!.id, 2500, ['Ana en equipo', 'Ana sin equipo', 'Bruno en equipo']],
    ];
    for (const [id, actual, names] of cases) {
      const g = await as(orgId, boss, () => goals.get(id));
      expect(g.actual).toBe(actual);
      expect(g.records.map((r) => r.name).sort()).toEqual(names);
      expect(g.records.reduce((a, r) => a + (r.value ?? 0), 0)).toBe(actual);
      // Con atribución por miembros no hay un listado equivalente (filtra por un responsable).
      expect(g.drill === null).toBe(id === byMembers!.id);
      if (g.drill) {
        const listedIds = (
          await as(orgId, boss, () =>
            opportunities.query(
              OpportunityQuerySchema.parse({
                tab: g.drill!.tab,
                filters: g.drill!.filters,
                limit: 200,
              }),
            ),
          )
        ).items.map((o) => o.id);
        expect(listedIds.sort()).toEqual(g.records.map((r) => r.id).sort());
      }
    }
    const members = await as(orgId, boss, () => goals.get(byMembers!.id));
    expect(Object.fromEntries(members.contribution.map((c) => [c.name, c.actual]))).toEqual({
      Ana: 2200,
      Bruno: 300,
    });

    // Las fotos del día guardan lo mismo que el cálculo en vivo.
    await requestContext.run({ requestId: 't', organizationId: orgId, actorType: 'system' }, () =>
      moduleRef.get(PerformanceSnapshots).take(orgId, today),
    );
    const snaps = await admin.goalProgressSnapshot.findMany({
      where: { organizationId: orgId },
      select: { goalId: true, actualValue: true },
    });
    expect(Object.fromEntries(snaps.map((x) => [x.goalId, Number(x.actualValue)]))).toEqual({
      [own!.id]: 2200,
      [byRecord!.id]: 1800,
      [byMembers!.id]: 2500,
    });
    const month = await admin.forecastSnapshot.findMany({
      where: { organizationId: orgId, periodType: 'month' },
      select: { wonBase: true, pipelineBase: true },
    });
    expect(month.reduce((a, x) => a + Number(x.wonBase), 0)).toBe(2500);

    // goals.view del vendedor es «propio»: Ana ve sólo el suyo; Bruno, ninguno.
    const mine = await as(orgId, ana, () => goals.list({}));
    expect(mine.items.map((g) => g.id)).toEqual([own!.id]);
    expect((await as(orgId, bruno, () => goals.list({}))).items).toEqual([]);
  });
});
