import { Test, type TestingModule } from '@nestjs/testing';
import {
  ADMIN_ROLE_KEY,
  CreateLeadSchema,
  CreateOpportunitySchema,
  SaveAutomationRuleSchema,
} from '@crm/contracts';
import type { PrismaClient } from '@crm/db';
import { FixedClock, newId } from '@crm/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CLOCK } from '../../src/core/clock/clock';
import { requestContext } from '../../src/core/context/request-context';
import { CoreModule } from '../../src/core/core.module';
import { TenantDb } from '../../src/core/db/tenant-db';
import { ConsumerRegistry } from '../../src/core/outbox/consumer-registry';
import { EventConsumerRunner } from '../../src/core/outbox/event-consumer-runner';
import { AccessAdminService } from '../../src/modules/access/access-admin.service';
import { AccessService } from '../../src/modules/access/access.service';
import { AutomationModule } from '../../src/modules/automation/automation.module';
import { RulesService } from '../../src/modules/automation/rules.service';
import { CustomersService } from '../../src/modules/customers/customers.service';
import { IntelligenceModule } from '../../src/modules/intelligence/intelligence.module';
import { IntelligenceService } from '../../src/modules/intelligence/intelligence.service';
import { ensureLeadStatuses } from '../../src/modules/leads/lead-status-defaults';
import { LeadsService } from '../../src/modules/leads/leads.service';
import { OpportunitiesService } from '../../src/modules/sales/opportunities.service';
import { ensurePipeline } from '../../src/modules/sales/pipeline-defaults';
import { adminClient, seedOrganization, useTestEnv } from './helpers';

const NOW = new Date().toISOString();
const REFRESH = 'intelligence.refresh';
const TRIGGERS = 'automation.triggers';
const DAY = 86_400_000;

/**
 * Riesgo alto (E18, D36): la puntuación y el riesgo se escriben fuera de la edición del registro.
 * No deben emitir `*.updated` (bucle con su propio consumidor), sus eventos disparan E11 una vez,
 * y los descartes quedan aislados por organización.
 */
describe('automatizaciones inteligentes', () => {
  const clock = new FixedClock(NOW);
  let admin: PrismaClient;
  let moduleRef: TestingModule;
  let tenantDb: TenantDb;
  let access: AccessService;
  let intelligence: IntelligenceService;
  let orgId: string;
  let ana: string;
  let seller: string;
  let other: string;
  const consumed = new Set<string>();

  const as = <T>(memberId: string, fn: () => Promise<T>, organizationId = orgId): Promise<T> =>
    requestContext.run(
      { requestId: 't', organizationId, memberId, actorType: 'member', actorId: memberId },
      async () => {
        await access.prepare();
        return fn();
      },
    );

  /** Entrega a `consumer` los eventos que todavía no recibió; `times` simula reintentos. */
  const deliver = async (consumer: string, times = 1) => {
    const events = await admin.domainEvent.findMany({
      where: { organizationId: orgId },
      orderBy: { occurredAt: 'asc' },
      select: { id: true, eventType: true },
    });
    const registry = moduleRef.get(ConsumerRegistry);
    const runner = moduleRef.get(EventConsumerRunner);
    const pending = events.filter(
      (e) =>
        !consumed.has(`${consumer}:${e.id}`) &&
        registry.forEvent(e.eventType).some((c) => c.name === consumer),
    );
    for (const e of pending) {
      consumed.add(`${consumer}:${e.id}`);
      for (let i = 0; i < times; i++)
        await runner.consume({ eventId: e.id, organizationId: orgId, consumer });
    }
    return pending.map((e) => e.eventType);
  };

  const eventsOf = (entityId: string) =>
    admin.domainEvent
      .findMany({ where: { organizationId: orgId, entityId }, select: { eventType: true } })
      .then((rows) => rows.map((r) => r.eventType));

  const seed = async (label: string) => {
    const seeded = await seedOrganization(admin, label);
    await admin.organizationRef.update({
      where: { id: seeded.orgId },
      data: { entitlements: { features: ['crm.automations'] } },
    });
    await tenantDb.run(
      async (tx) => {
        await moduleRef.get(AccessAdminService).ensureTemplates(tx);
        await ensureLeadStatuses(tx);
        await ensurePipeline(tx);
      },
      { organizationId: seeded.orgId },
    );
    const roles = Object.fromEntries(
      (await admin.role.findMany({ where: { organizationId: seeded.orgId } })).map((r) => [
        r.key,
        r.id,
      ]),
    );
    await admin.member.update({
      where: { id: seeded.memberId },
      data: { roleId: roles[ADMIN_ROLE_KEY]! },
    });
    const id = newId();
    await admin.member.create({
      data: {
        id,
        organizationId: seeded.orgId,
        platformUserId: `usr_seller_${id}`,
        displayName: 'Vendedor',
        email: `seller-${id.slice(0, 6)}@example.test`,
        status: 'active',
        roleId: roles.seller!,
        syncedAt: new Date(),
      },
    });
    return { orgId: seeded.orgId, admin: seeded.memberId, seller: id };
  };

  beforeAll(async () => {
    useTestEnv();
    admin = adminClient();
    moduleRef = await Test.createTestingModule({
      imports: [CoreModule, AutomationModule, IntelligenceModule],
    })
      .overrideProvider(CLOCK)
      .useValue(clock)
      .compile();
    await moduleRef.init();
    tenantDb = moduleRef.get(TenantDb);
    access = moduleRef.get(AccessService);
    intelligence = moduleRef.get(IntelligenceService);
  });

  beforeEach(async () => {
    clock.set(NOW);
    access.invalidate();
    consumed.clear();
    ({ orgId, admin: ana, seller } = await seed('intel'));
    ({ seller: other } = await seed('intel-b'));
  });

  afterAll(async () => {
    await moduleRef?.close();
    await admin?.$disconnect();
  });

  it('la prioridad no edita el lead, no se realimenta y dispara E11 una vez', async () => {
    const rules = moduleRef.get(RulesService);
    await as(ana, async () => {
      const rule = await rules.create(
        SaveAutomationRuleSchema.parse({
          name: 'Prioridad media',
          entityType: 'lead',
          trigger: { type: 'priority_changed', to: ['medium'] },
          actions: [{ type: 'create_task', subject: 'Revisar lead', dueInDays: 1 }],
        }),
      );
      await rules.activate(rule.id, rule.version);
    });
    const lead = await as(ana, () =>
      moduleRef.get(LeadsService).create(CreateLeadSchema.parse({ firstName: 'Lucía' })),
    );
    const before = await admin.lead.findUniqueOrThrow({ where: { id: lead.id } });

    // El consumidor recibe el alta dos veces (reintento): una sola puntuación y un solo evento.
    await deliver(REFRESH, 2);
    const scored = await admin.lead.findUniqueOrThrow({ where: { id: lead.id } });
    expect(scored.priority).toBe('medium');
    expect(scored.score).toBe(40);
    expect(scored.updatedAt).toEqual(before.updatedAt);
    expect(scored.version).toBe(before.version);
    expect(await eventsOf(lead.id)).toEqual(['lead.created', 'lead.priority_changed']);

    // Recalcular sin cambios no emite nada; el consumidor no reacciona a su propio evento.
    await requestContext.run({ requestId: 't', actorType: 'system', organizationId: orgId }, () =>
      intelligence.refreshAll(orgId),
    );
    expect(await deliver(REFRESH)).toEqual([]);
    expect(await eventsOf(lead.id)).toHaveLength(2);

    // E11 reacciona una vez, aunque el evento llegue repetido.
    await deliver(TRIGGERS, 3);
    const runs = await admin.automationRun.findMany({
      where: { organizationId: orgId, entityId: lead.id },
    });
    expect(runs).toHaveLength(1);
  });

  it('el riesgo se marca una vez y sin tocar la oportunidad', async () => {
    const party = await as(ana, () =>
      moduleRef.get(CustomersService).create({ kind: 'company', name: 'Norte SA' }),
    );
    const past = new Date(Date.parse(NOW) - 10 * DAY).toISOString().slice(0, 10);
    const opp = await as(ana, () =>
      moduleRef.get(OpportunitiesService).create(
        CreateOpportunitySchema.parse({
          name: 'Licencias',
          partyId: party.id,
          expectedCloseDate: past,
        }),
      ),
    );
    const before = await admin.opportunity.findUniqueOrThrow({ where: { id: opp.id } });
    await deliver(REFRESH, 2);
    const flagged = await admin.opportunity.findUniqueOrThrow({ where: { id: opp.id } });
    expect(flagged.atRisk).toBe(true);
    expect(flagged.riskReasons).toEqual([{ key: 'close_date_passed', params: { days: 10 } }]);
    expect(flagged.updatedAt).toEqual(before.updatedAt);
    expect(flagged.version).toBe(before.version);

    clock.set(new Date(Date.parse(NOW) + DAY).toISOString());
    await requestContext.run({ requestId: 't', actorType: 'system', organizationId: orgId }, () =>
      intelligence.refreshAll(orgId),
    );
    const later = await admin.opportunity.findUniqueOrThrow({ where: { id: opp.id } });
    expect(later.riskReasons).toEqual([{ key: 'close_date_passed', params: { days: 11 } }]);
    expect(later.riskSince).toEqual(flagged.riskSince);
    const events = (await eventsOf(opp.id)).filter((e) => e === 'opportunity.risk_flagged');
    expect(events).toHaveLength(1);
  });

  it('los descartes respetan el acceso y quedan aislados por organización', async () => {
    const lead = await as(seller, () =>
      moduleRef.get(LeadsService).create(CreateLeadSchema.parse({ firstName: 'Mara' })),
    );
    const first = await as(seller, () => intelligence.nextActions('lead', lead.id));
    expect(first.items.map((i) => i.action)).toEqual(['first_contact']);

    // Otra organización no ve el lead ni puede descartar sus sugerencias.
    await expect(
      as(other, () => intelligence.nextActions('lead', lead.id), (await orgOf(other))!),
    ).rejects.toMatchObject({ code: 'not_found' });
    await expect(
      as(
        other,
        () => intelligence.dismiss({ entity: 'lead', id: lead.id, key: 'first_contact' }),
        (await orgOf(other))!,
      ),
    ).rejects.toMatchObject({ code: 'not_found' });

    await as(seller, () =>
      intelligence.dismiss({ entity: 'lead', id: lead.id, key: 'first_contact' }),
    );
    expect((await as(seller, () => intelligence.nextActions('lead', lead.id))).items).toEqual([]);

    // RLS: desde la otra organización la fila no existe.
    const seen = await tenantDb.run((tx) => tx.suggestionDismissal.count(), {
      organizationId: (await orgOf(other))!,
    });
    expect(seen).toBe(0);
    expect(
      await tenantDb.run((tx) => tx.suggestionDismissal.count(), { organizationId: orgId }),
    ).toBe(1);

    // Pasado el plazo, la sugerencia vuelve.
    clock.set(new Date(Date.parse(NOW) + 15 * DAY).toISOString());
    const back = await as(seller, () => intelligence.nextActions('lead', lead.id));
    expect(back.items.map((i) => i.action)).toContain('first_contact');
  });

  const orgOf = (memberId: string) =>
    admin.member.findUniqueOrThrow({ where: { id: memberId } }).then((m) => m.organizationId);
});
