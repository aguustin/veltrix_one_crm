import { Test, type TestingModule } from '@nestjs/testing';
import {
  CreateOpportunitySchema,
  CreateServiceSchema,
  LoseOpportunitySchema,
  WinOpportunitySchema,
  type CreateService,
} from '@crm/contracts';
import type { PrismaClient } from '@crm/db';
import { FixedClock, newId } from '@crm/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CLOCK } from '../../src/core/clock/clock';
import { requestContext } from '../../src/core/context/request-context';
import { CoreModule } from '../../src/core/core.module';
import { TenantDb } from '../../src/core/db/tenant-db';
import { AccessAdminService } from '../../src/modules/access/access-admin.service';
import { AccessService } from '../../src/modules/access/access.service';
import { CustomersService } from '../../src/modules/customers/customers.service';
import { ensureLeadStatuses } from '../../src/modules/leads/lead-status-defaults';
import { HealthService } from '../../src/modules/lifecycle/health.service';
import { LifecycleJobs } from '../../src/modules/lifecycle/lifecycle.jobs';
import { LifecycleModule } from '../../src/modules/lifecycle/lifecycle.module';
import { RenewalsService } from '../../src/modules/lifecycle/renewals.service';
import { ServicesService } from '../../src/modules/lifecycle/services.service';
import { OpportunitiesService } from '../../src/modules/sales/opportunities.service';
import { ensurePipeline } from '../../src/modules/sales/pipeline-defaults';
import { adminClient, seedOrganization, useTestEnv } from './helpers';

const NOW = '2026-12-22T15:00:00.000Z';

/**
 * Ciclo de vida (riesgo alto y criterios de E9): alcance de servicios, F08 y F09 (períodos sin
 * superposición, renovación por oportunidad ganada o perdida, automática informativa y su
 * reversión), regla de ex cliente y salud con explicación y override.
 */
describe('ciclo de vida y renovaciones', () => {
  const clock = new FixedClock(NOW);
  let admin: PrismaClient;
  let moduleRef: TestingModule;
  let tenantDb: TenantDb;
  let access: AccessService;
  let services: ServicesService;
  let renewals: RenewalsService;
  let health: HealthService;
  let jobs: LifecycleJobs;
  let opportunities: OpportunitiesService;
  let customers: CustomersService;
  let orgId: string;
  let boss: string;
  let ana: string;
  let bruno: string;
  let reasons: { notRenewed: string; cancel: string; lost: string };

  const as = <T>(memberId: string, fn: () => Promise<T>): Promise<T> =>
    requestContext.run(
      { requestId: 't', organizationId: orgId, memberId, actorType: 'member', actorId: memberId },
      async () => {
        await access.prepare();
        return fn();
      },
    );

  const list = (key: string, listKey: string) =>
    admin.listValue
      .create({
        data: { id: newId(), organizationId: orgId, listKey, key, label: { es: key } },
      })
      .then((v) => v.id);

  beforeAll(async () => {
    useTestEnv();
    admin = adminClient();
    moduleRef = await Test.createTestingModule({ imports: [CoreModule, LifecycleModule] })
      .overrideProvider(CLOCK)
      .useValue(clock)
      .compile();
    await moduleRef.init();
    tenantDb = moduleRef.get(TenantDb);
    access = moduleRef.get(AccessService);
    services = moduleRef.get(ServicesService);
    renewals = moduleRef.get(RenewalsService);
    health = moduleRef.get(HealthService);
    jobs = moduleRef.get(LifecycleJobs);
    opportunities = moduleRef.get(OpportunitiesService);
    customers = moduleRef.get(CustomersService);
  });

  beforeEach(async () => {
    clock.set(NOW);
    access.invalidate();
    const seeded = await seedOrganization(admin, 'life');
    orgId = seeded.orgId;
    boss = seeded.memberId;
    await admin.organizationRef.update({
      where: { id: orgId },
      data: { entitlements: { features: ['crm.renewals'] } },
    });
    await tenantDb.run(
      async (tx) => {
        await moduleRef.get(AccessAdminService).ensureTemplates(tx);
        await ensureLeadStatuses(tx);
        await ensurePipeline(tx);
      },
      { organizationId: orgId },
    );
    await admin.orgSettings.update({
      where: { organizationId: orgId },
      data: { baseCurrency: 'USD' },
    });
    const roles = Object.fromEntries(
      (await admin.role.findMany({ where: { organizationId: orgId } })).map((r) => [r.key, r.id]),
    );
    await admin.member.update({ where: { id: boss }, data: { roleId: roles.crm_admin! } });
    const member = async (name: string) => {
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
    ana = await member('Ana');
    bruno = await member('Bruno');
    reasons = {
      notRenewed: await list('price', 'service_not_renewed_reason'),
      cancel: await list('closed', 'service_cancel_reason'),
      lost: await list('competitor', 'lost_reason'),
    };
  });

  afterAll(async () => {
    await moduleRef?.close();
    await admin?.$disconnect();
  });

  const customer = (memberId: string, name: string) =>
    as(memberId, () => customers.create({ kind: 'company', name }));

  const service = (memberId: string, input: Partial<CreateService> & { partyId: string }) =>
    as(memberId, () =>
      services.create(
        CreateServiceSchema.parse({
          name: 'Soporte',
          startDate: '2026-01-01',
          termMonths: 12,
          recurrence: 'monthly',
          recurringAmount: '100',
          currency: 'USD',
          ...input,
        }),
      ),
    );

  const party = (id: string) => admin.party.findUniqueOrThrow({ where: { id } });

  it('F08 desde un cierre ganado: cliente, alcance y salud explicada', async () => {
    const acme = await customer(ana, 'Acme');
    const o = await as(ana, () =>
      opportunities.create(
        CreateOpportunitySchema.parse({
          name: 'Soporte anual',
          partyId: acme.id,
          amount: '1200',
          currency: 'USD',
        }),
      ),
    );
    await as(ana, () =>
      opportunities.win(o.id, WinOpportunitySchema.parse({ markCustomer: false, version: o.version })),
    );
    const candidates = await as(ana, () => services.candidates(o.id));
    expect(candidates.candidates).toHaveLength(1);
    expect(candidates.candidates[0]).toMatchObject({ recurringAmount: '1200.00', selected: true });

    const { ids } = await as(ana, () =>
      services.createMany({
        services: [
          CreateServiceSchema.parse({
            partyId: acme.id,
            originOpportunityId: o.id,
            name: 'Soporte',
            startDate: '2026-01-01',
            termMonths: 12,
            recurrence: 'monthly',
            recurringAmount: '100',
            currency: 'USD',
          }),
        ],
      }),
    );
    const s = await as(ana, () => services.get(ids[0]!));
    // 12 meses de 100 mensuales; vence en 9 días: por vencer (aviso de 30 días).
    expect(s.currentTerm).toMatchObject({ endDate: '2026-12-31', amount: '1200.00' });
    expect(s.status).toBe('expiring');
    expect(s.renewal?.status).toBe('upcoming');
    expect((await party(acme.id)).relationshipStatus).toBe('customer');

    // Bruno (vendedor, alcance propio) no ve el servicio de Ana.
    expect((await as(bruno, () => services.list({ limit: 50 }))).items).toHaveLength(0);
    await expect(as(bruno, () => services.get(s.id))).rejects.toMatchObject({
      code: 'not_found',
    });
    await expect(
      as(bruno, () => renewals.start(s.renewal!.id, { version: 1 })),
    ).rejects.toMatchObject({ code: 'not_found' });

    // Servicio vigente sin interacciones: en riesgo, con la explicación.
    const h = await as(ana, () => health.get(acme.id));
    expect(h.status).toBe('at_risk');
    expect(h.reasons).toEqual([{ code: 'no_interaction', days: null }]);

    // Override manual con motivo; el cálculo sigue a la vista.
    const manual = await as(ana, () =>
      health.set(acme.id, { mode: 'manual', status: 'active', reason: 'Reunión presencial' }),
    );
    expect(manual).toMatchObject({ status: 'active', isManual: true, auto: 'at_risk' });
    const auto = await as(ana, () => health.set(acme.id, { mode: 'auto' }));
    expect(auto).toMatchObject({ status: 'at_risk', isManual: false });
    expect(await admin.partyHealthHistory.count({ where: { partyId: acme.id } })).toBe(3);
  });

  it('F09 por oportunidad: ganada abre el período nuevo; perdida, no renovado', async () => {
    const acme = await customer(ana, 'Acme');
    const s = await service(ana, { partyId: acme.id });
    const started = await as(ana, () => renewals.start(s.renewal!.id, { version: 1 }));
    expect(started.renewal?.status).toBe('in_progress');
    const oppId = started.renewal!.opportunity!.id;
    const opp = await as(ana, () => opportunities.get(oppId));
    expect(opp).toMatchObject({ dealType: 'renewal', amount: '1200.00' });
    expect(opp.renewal).toMatchObject({ serviceId: s.id, dueDate: '2026-12-31' });

    const won = await as(ana, () =>
      opportunities.win(oppId, WinOpportunitySchema.parse({ amount: '1500', version: opp.version })),
    );
    const after = await as(ana, () => services.get(s.id));
    expect(after.currentTerm).toMatchObject({
      termNumber: 2,
      startDate: '2027-01-01',
      endDate: '2027-12-31',
      amount: '1500.00',
    });
    expect(after.recurringAmount).toBe('125.00');
    const decided = after.renewals.find((r) => r.status === 'renewed');
    expect(decided).toMatchObject({ variationPct: '25.0', to: { amount: '1500.00' } });
    // La renovación ya cambió el servicio: la oportunidad no se reabre.
    const stage = await admin.pipelineStage.findFirstOrThrow({
      where: { pipelineId: opp.pipelineId, category: 'open' },
      orderBy: { sort: 'asc' },
    });
    await expect(
      as(boss, () => opportunities.reopen(oppId, { stageId: stage.id, version: won.version })),
    ).rejects.toMatchObject({ code: 'conflict' });

    // Período siguiente: se pierde la renovación.
    const next = after.renewals.find((r) => r.status === 'upcoming')!;
    const again = await as(ana, () => renewals.start(next.id, { version: next.version }));
    const lostOpp = await as(ana, () => opportunities.get(again.renewal!.opportunity!.id));
    await as(ana, () =>
      opportunities.lose(
        lostOpp.id,
        LoseOpportunitySchema.parse({ reasonId: reasons.lost, version: lostOpp.version }),
      ),
    );
    const final = await as(ana, () => services.get(s.id));
    expect(final.status).toBe('not_renewed');
    expect(final.renewals.find((r) => r.id === next.id)?.status).toBe('not_renewed');
  });

  it('renovación directa sin superposición y automática que se puede deshacer', async () => {
    const acme = await customer(ana, 'Acme');
    const s = await service(ana, { partyId: acme.id });
    const direct = await as(ana, () =>
      renewals.direct(s.renewal!.id, { recurringAmount: '110', version: 1 }),
    );
    expect(direct.currentTerm).toMatchObject({ startDate: '2027-01-01', amount: '1320.00' });
    // Corregir el fin del período anterior para que se superponga lo impide la base.
    await expect(
      admin.serviceTerm.updateMany({
        where: { contractedServiceId: s.id, termNumber: 1 },
        data: { endDate: new Date('2027-02-01T00:00:00Z') },
      }),
    ).rejects.toBeTruthy();

    // Automática informativa vencida el 20/12: el CRM registra el período nuevo y avisa.
    const auto = await service(ana, {
      partyId: acme.id,
      name: 'Hosting',
      startDate: '2025-12-21',
      renewalMode: 'automatic_informative',
    });
    expect(auto.status).toBe('expired');
    await requestContext.run(
      { requestId: 'job', organizationId: orgId, actorType: 'system' },
      () => jobs.daily(orgId),
    );
    const renewed = await as(ana, () => services.get(auto.id));
    expect(renewed.currentTerm).toMatchObject({ startDate: '2026-12-21', endDate: '2027-12-20' });
    const first = renewed.renewals.find((r) => r.status === 'renewed')!;
    expect(first.isAutomatic).toBe(true);
    expect(
      await admin.notification.count({ where: { serviceId: auto.id, type: 'renewal_auto_renewed' } }),
    ).toBe(1);
    // El aviso de vencimiento de "Soporte" ya salió y no se repite.
    await requestContext.run(
      { requestId: 'job', organizationId: orgId, actorType: 'system' },
      () => jobs.daily(orgId),
    );
    expect(await admin.notification.count({ where: { type: 'renewal_due' } })).toBeLessThanOrEqual(1);

    // No renovado después: se deshace el período automático.
    const undone = await as(ana, () =>
      renewals.notRenewed(first.id, { reasonId: reasons.notRenewed, version: first.version }),
    );
    expect(undone.status).toBe('not_renewed');
    expect(undone.terms).toHaveLength(1);
  });

  it('ex cliente sin servicios vigentes ni ventas; vuelve a cliente con un servicio', async () => {
    const beta = await customer(ana, 'Beta');
    const s = await service(ana, { partyId: beta.id });
    expect((await party(beta.id)).relationshipStatus).toBe('customer');
    await as(ana, () => services.cancel(s.id, { reasonId: reasons.cancel, version: s.version }));
    const gone = await party(beta.id);
    expect(gone.relationshipStatus).toBe('former_customer');
    expect(gone.healthStatus).toBeNull();
    const audit = await admin.auditLog.findMany({
      where: { entityType: 'party', entityId: beta.id, action: 'party.updated' },
    });
    expect(audit.map((a) => (a.context as { rule?: string } | null)?.rule)).toContain(
      'no_live_services',
    );

    await service(ana, { partyId: beta.id, name: 'Nuevo', startDate: '2026-12-01' });
    const back = await party(beta.id);
    expect(back.relationshipStatus).toBe('customer');
    expect(back.healthStatus).toBe('at_risk');
  });
});
