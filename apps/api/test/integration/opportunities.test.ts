import { Test, type TestingModule } from '@nestjs/testing';
import {
  CreateOpportunitySchema,
  LoseOpportunitySchema,
  WinOpportunitySchema,
  type CreateOpportunity,
  type OpportunityQuery,
} from '@crm/contracts';
import type { PrismaClient } from '@crm/db';
import { FixedClock, newId } from '@crm/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CLOCK } from '../../src/core/clock/clock';
import { requestContext } from '../../src/core/context/request-context';
import { CoreModule } from '../../src/core/core.module';
import { TenantDb } from '../../src/core/db/tenant-db';
import { AccessAdminService } from '../../src/modules/access/access-admin.service';
import { AccessModule } from '../../src/modules/access/access.module';
import { AccessService } from '../../src/modules/access/access.service';
import { ActivitiesModule } from '../../src/modules/activities/activities.module';
import { ActivitiesService } from '../../src/modules/activities/activities.service';
import { CollaborationModule } from '../../src/modules/collaboration/collaboration.module';
import { CustomersJobs } from '../../src/modules/customers/customers.jobs';
import { CustomersService } from '../../src/modules/customers/customers.service';
import { LeadConvertService } from '../../src/modules/leads/lead-convert.service';
import { ensureLeadStatuses } from '../../src/modules/leads/lead-status-defaults';
import { LeadsModule } from '../../src/modules/leads/leads.module';
import { LeadsService } from '../../src/modules/leads/leads.service';
import { OpportunitiesService } from '../../src/modules/sales/opportunities.service';
import { ensurePipeline } from '../../src/modules/sales/pipeline-defaults';
import { SalesAnalyticsService } from '../../src/modules/sales/sales-analytics.service';
import { SalesModule } from '../../src/modules/sales/sales.module';
import { adminClient, seedOrganization, useTestEnv } from './helpers';

const NOW = '2026-03-12T15:00:00.000Z';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const ALL: OpportunityQuery = { tab: 'all', filters: [], sort: [], limit: 50 };

/** Oportunidades (riesgo muy alto): aislamiento, permisos, historial exacto, montos y pérdida de datos. */
describe('opportunities', () => {
  const clock = new FixedClock(NOW);
  let admin: PrismaClient;
  let moduleRef: TestingModule;
  let tenantDb: TenantDb;
  let access: AccessService;
  let opportunities: OpportunitiesService;
  let analytics: SalesAnalyticsService;
  let customers: CustomersService;
  let activities: ActivitiesService;
  let orgId: string;
  let boss: string;
  let ana: string;
  let bruno: string;
  let lostReason: string;

  const as = <T>(memberId: string, fn: () => Promise<T>, organizationId = orgId): Promise<T> =>
    requestContext.run(
      { requestId: 't', organizationId, memberId, actorType: 'member', actorId: memberId },
      async () => {
        await access.prepare();
        return fn();
      },
    );
  const create = (memberId: string, input: Omit<CreateOpportunity, 'contacts'>) =>
    as(memberId, () => opportunities.create(CreateOpportunitySchema.parse(input)));
  const stagesOf = (organizationId = orgId) =>
    admin.pipelineStage.findMany({
      where: { organizationId, pipeline: { isDefault: true } },
      orderBy: { sort: 'asc' },
    });

  const seed = async (label: string) => {
    const { orgId: id, memberId: owner } = await seedOrganization(admin, label);
    await tenantDb.run(
      async (tx) => {
        await moduleRef.get(AccessAdminService).ensureTemplates(tx);
        await ensureLeadStatuses(tx);
        await ensurePipeline(tx);
      },
      { organizationId: id },
    );
    await admin.orgSettings.update({
      where: { organizationId: id },
      data: { baseCurrency: 'ARS' },
    });
    await admin.currencySetting.createMany({
      data: [
        { organizationId: id, currency: 'USD' },
        { organizationId: id, currency: 'EUR' },
      ],
    });
    const reason = newId();
    await admin.listValue.create({
      data: {
        id: reason,
        organizationId: id,
        listKey: 'lost_reason',
        key: 'price',
        label: { es: 'Precio' },
      },
    });
    const rows = await admin.role.findMany({ where: { organizationId: id } });
    const roles = Object.fromEntries(rows.map((r) => [r.key, r.id]));
    await admin.member.update({ where: { id: owner }, data: { roleId: roles.crm_admin! } });
    const member = async (name: string) => {
      const memberId = newId();
      await admin.member.create({
        data: {
          id: memberId,
          organizationId: id,
          platformUserId: `usr_${name}_${memberId}`,
          displayName: name,
          email: `${name}@example.test`,
          status: 'active',
          roleId: roles.seller!,
          syncedAt: new Date(),
        },
      });
      return memberId;
    };
    return {
      id,
      owner,
      ana: await member('Ana'),
      bruno: await member('Bruno'),
      reason,
    };
  };

  const rate = (currency: string, day: string, value: string, organizationId = orgId) =>
    admin.exchangeRate.create({
      data: {
        id: newId(),
        organizationId,
        currency,
        rateDate: new Date(`${day}T00:00:00Z`),
        rateToBase: value,
      },
    });

  beforeAll(async () => {
    useTestEnv();
    admin = adminClient();
    moduleRef = await Test.createTestingModule({
      imports: [
        CoreModule,
        AccessModule,
        SalesModule,
        LeadsModule,
        ActivitiesModule,
        CollaborationModule,
      ],
    })
      .overrideProvider(CLOCK)
      .useValue(clock)
      .compile();
    await moduleRef.init();
    tenantDb = moduleRef.get(TenantDb);
    access = moduleRef.get(AccessService);
    opportunities = moduleRef.get(OpportunitiesService);
    analytics = moduleRef.get(SalesAnalyticsService);
    customers = moduleRef.get(CustomersService);
    activities = moduleRef.get(ActivitiesService);
  });

  beforeEach(async () => {
    clock.set(NOW);
    ({ id: orgId, owner: boss, ana, bruno, reason: lostReason } = await seed('opp'));
  });

  afterAll(async () => {
    await moduleRef?.close();
    await admin?.$disconnect();
  });

  it('aísla organizaciones y respeta el alcance del vendedor', async () => {
    const party = await as(ana, () => customers.create({ kind: 'company', name: 'Norte SA' }));
    const mine = await create(ana, { name: 'Licencias', partyId: party.id });
    const [first] = await stagesOf();

    // Otro vendedor de la misma organización no la ve (alcance propio).
    await expect(as(bruno, () => opportunities.get(mine.id))).rejects.toMatchObject({
      code: 'not_found',
    });
    expect((await as(bruno, () => opportunities.query(ALL))).items).toHaveLength(0);
    expect((await as(boss, () => opportunities.query(ALL))).items.map((i) => i.id)).toEqual([
      mine.id,
    ]);

    // Otra organización: ni lectura ni escritura, ni en el tablero.
    const other = await seed('opp-b');
    await expect(as(other.owner, () => opportunities.get(mine.id), other.id)).rejects.toMatchObject(
      { code: 'not_found' },
    );
    await expect(
      as(
        other.owner,
        () => opportunities.moveStage(mine.id, { stageId: first!.id, version: mine.version }),
        other.id,
      ),
    ).rejects.toMatchObject({ code: 'not_found' });
    const [otherStage] = await stagesOf(other.id);
    const board = await as(
      other.owner,
      () =>
        opportunities.board({
          pipelineId: otherStage!.pipelineId,
          tab: 'all',
          filters: [],
          perStage: 30,
        }),
      other.id,
    );
    expect(board.stages.flatMap((s) => s.items)).toHaveLength(0);
    // Un cliente de otra organización no sirve para crear.
    await expect(
      create(other.owner, { name: 'Robo', partyId: party.id }).then(() => null),
    ).rejects.toBeTruthy();
    expect(await admin.opportunity.count({ where: { organizationId: other.id } })).toBe(0);
  });

  it('el vendedor no fija probabilidad ni reabre; el administrador sí', async () => {
    const party = await as(ana, () => customers.create({ kind: 'company', name: 'Norte SA' }));
    await expect(
      create(ana, { name: 'X', partyId: party.id, probabilityOverride: 50 }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    const o = await create(ana, { name: 'Licencias', partyId: party.id });
    await expect(
      as(ana, () => opportunities.update(o.id, { probabilityOverride: 70, version: o.version })),
    ).rejects.toMatchObject({ code: 'forbidden' });

    const won = await as(ana, () =>
      opportunities.win(o.id, WinOpportunitySchema.parse({ version: o.version })),
    );
    expect(won.status).toBe('won');
    const [first] = await stagesOf();
    await expect(
      as(ana, () => opportunities.reopen(o.id, { stageId: first!.id, version: won.version })),
    ).rejects.toMatchObject({ code: 'forbidden' });
    const reopened = await as(boss, () =>
      opportunities.reopen(o.id, { stageId: first!.id, version: won.version }),
    );
    expect(reopened.status).toBe('open');
  });

  it('registra el tiempo exacto en cada etapa (reloj simulado)', async () => {
    const party = await as(ana, () => customers.create({ kind: 'company', name: 'Norte SA' }));
    const [s1, s2, s3] = await stagesOf();
    let o = await create(ana, { name: 'Licencias', partyId: party.id });
    clock.advance(3 * DAY);
    o = await as(ana, () => opportunities.moveStage(o.id, { stageId: s2!.id, version: o.version }));
    clock.advance(5 * HOUR + 7_000);
    o = await as(ana, () => opportunities.moveStage(o.id, { stageId: s3!.id, version: o.version }));

    const { items } = await as(ana, () => opportunities.stages(o.id));
    const ordered = [...items].sort((a, b) => a.changedAt.localeCompare(b.changedAt));
    expect(ordered.map((h) => [h.fromStageId, h.toStageId, h.secondsInPreviousStage])).toEqual([
      [null, s1!.id, null],
      [s1!.id, s2!.id, 3 * 86_400],
      [s2!.id, s3!.id, 5 * 3_600 + 7],
    ]);

    // K14: la mediana de permanencia en la primera etapa es la misma medida.
    const summary = await as(boss, () =>
      analytics.pipeline({
        pipelineId: s1!.pipelineId,
        from: '2026-03-01',
        to: '2026-03-31',
        filters: [],
      }),
    );
    const first = summary.stages.find((s) => s.stageId === s1!.id)!;
    expect(first.medianSeconds).toBe(3 * 86_400);
    expect(first.entered).toBe(1);
    expect(first.advanced).toBe(1);
  });

  it('ganar congela el importe a la tasa del día de cierre; reabrir lo libera', async () => {
    await rate('USD', '2026-03-01', '1000');
    await rate('USD', '2026-03-10', '1100');
    const party = await as(ana, () =>
      customers.create({ kind: 'company', name: 'Norte SA', relationshipStatus: 'prospect' }),
    );
    const o = await create(ana, {
      name: 'Licencias',
      partyId: party.id,
      amount: '1000',
      currency: 'USD',
    });
    // Abierta: a la tasa vigente.
    expect(o.amountBase).toMatchObject({ value: '1100000.00', missingRate: false });

    const won = await as(ana, () =>
      opportunities.win(
        o.id,
        WinOpportunitySchema.parse({ closedOn: '2026-03-05', version: o.version }),
      ),
    );
    expect(won.amountBase).toMatchObject({ value: '1000000.00' });
    const row = await admin.opportunity.findUniqueOrThrow({ where: { id: o.id } });
    expect(row.amountBase?.toFixed(2)).toBe('1000000.00');
    expect(row.fxRate?.toString()).toBe('1000');
    // D03: el prospecto pasa a cliente.
    expect((await as(ana, () => customers.get(party.id))).relationshipStatus).toBe('customer');

    // Una tasa nueva no cambia lo cerrado.
    await rate('USD', '2026-03-11', '1200');
    expect((await as(ana, () => opportunities.get(o.id))).amountBase).toMatchObject({
      value: '1000000.00',
    });

    const [first] = await stagesOf();
    const reopened = await as(boss, () =>
      opportunities.reopen(o.id, { stageId: first!.id, version: won.version }),
    );
    const after = await admin.opportunity.findUniqueOrThrow({ where: { id: o.id } });
    expect([after.amountBase, after.fxRate, after.closedAt, after.ownerAtCloseId]).toEqual([
      null,
      null,
      null,
      null,
    ]);
    expect(reopened.amountBase).toMatchObject({ value: '1200000.00' });

    // Sin tasa no se asume 1:1: queda fuera de los totales.
    const eur = await create(ana, {
      name: 'Soporte',
      partyId: party.id,
      amount: '10',
      currency: 'EUR',
    });
    expect(eur.amountBase).toMatchObject({ value: null, missingRate: true });

    // Perder exige un motivo de la lista.
    const lost = await as(ana, () =>
      opportunities.lose(
        eur.id,
        LoseOpportunitySchema.parse({ reasonId: lostReason, version: eur.version }),
      ),
    );
    expect(lost.status).toBe('lost');
  });

  it('papelera y purga del cliente se llevan sus oportunidades sin errores', async () => {
    const party = await as(ana, () => customers.create({ kind: 'company', name: 'Norte SA' }));
    const o = await create(ana, { name: 'Licencias', partyId: party.id });
    const activity = await as(ana, () =>
      activities.create({
        type: 'task',
        subject: 'Llamar',
        status: 'planned',
        at: '2026-03-20T15:00:00.000Z',
        opportunityIds: [o.id],
      }),
    );
    await as(boss, () => customers.delete(party.id));
    await expect(as(ana, () => opportunities.get(o.id))).rejects.toMatchObject({
      code: 'not_found',
    });
    await as(boss, () => customers.restore(party.id));
    expect((await as(ana, () => opportunities.get(o.id))).id).toBe(o.id);

    // Una oportunidad borrada antes que su cliente no vuelve con él.
    const alone = await create(ana, { name: 'Soporte', partyId: party.id });
    await as(boss, () => opportunities.delete(alone.id));
    clock.advance(1000);
    await as(boss, () => customers.delete(party.id));
    await as(boss, () => customers.restore(party.id));
    await expect(as(ana, () => opportunities.get(alone.id))).rejects.toMatchObject({
      code: 'not_found',
    });

    await as(boss, () => customers.delete(party.id));
    await as(boss, () => moduleRef.get(CustomersJobs).purgeOne(party.id));
    expect(await admin.opportunity.count({ where: { organizationId: orgId } })).toBe(0);
    expect(await admin.activity.count({ where: { id: activity.id } })).toBe(0);
  });

  it('la conversión de un lead crea la oportunidad en la misma transacción', async () => {
    const lead = await as(ana, () =>
      moduleRef.get(LeadsService).create({ firstName: 'Lucía', lastName: 'Pérez' }),
    );
    const result = await as(ana, () =>
      moduleRef.get(LeadConvertService).convert(lead.id, {
        person: { mode: 'create', firstName: 'Lucía', lastName: 'Pérez' },
        company: { mode: 'create', name: 'Norte SA' },
        opportunity: { name: 'Primera compra', amount: '500' },
        version: lead.version,
      }),
    );
    expect(result.opportunity?.name).toBe('Primera compra');
    const o = await admin.opportunity.findUniqueOrThrow({ where: { id: result.opportunity!.id } });
    expect([o.partyId, o.primaryContactId, o.sourceLeadId, o.currency]).toEqual([
      result.company!.id,
      result.person!.id,
      lead.id,
      'ARS',
    ]);
    const after = await as(ana, () => moduleRef.get(LeadsService).get(lead.id));
    expect(after.convertedOpportunity?.id).toBe(o.id);
  });

  it('el tablero con 500 oportunidades abiertas responde en menos de 1,5 s', async () => {
    const party = await as(ana, () => customers.create({ kind: 'company', name: 'Norte SA' }));
    const open = (await stagesOf()).filter((s) => s.category === 'open');
    const created = new Date(NOW);
    await admin.opportunity.createMany({
      data: Array.from({ length: 500 }, (_, i) => {
        const stage = open[i % open.length]!;
        return {
          id: newId(),
          organizationId: orgId,
          name: `Oportunidad ${i}`,
          nameKey: `oportunidad ${i}`,
          partyId: party.id,
          pipelineId: stage.pipelineId,
          stageId: stage.id,
          status: 'open' as const,
          amount: String(1000 + i),
          currency: i % 3 === 0 ? 'USD' : 'ARS',
          stageEnteredAt: created,
          ownerId: i % 2 === 0 ? ana : bruno,
          createdAt: created,
          updatedAt: created,
        };
      }),
    });
    await rate('USD', '2026-03-01', '1000');
    const query = {
      pipelineId: open[0]!.pipelineId,
      tab: 'open' as const,
      filters: [],
      perStage: 30,
    };
    await as(boss, () => opportunities.board(query));
    const started = performance.now();
    const board = await as(boss, () => opportunities.board(query));
    const elapsed = performance.now() - started;
    // Medición para el informe de la etapa (criterio: < 1,5 s).
    // eslint-disable-next-line no-console
    console.info(`Tablero con 500 oportunidades: ${elapsed.toFixed(0)} ms`);
    expect(board.stages.reduce((n, s) => n + s.totals.count, 0)).toBe(500);
    expect(elapsed).toBeLessThan(1500);
  });
});
