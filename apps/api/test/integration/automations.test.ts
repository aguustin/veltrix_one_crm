import { Test, type TestingModule } from '@nestjs/testing';
import {
  ADMIN_ROLE_KEY,
  CreateLeadSchema,
  SaveAutomationRuleSchema,
  SavePoolSchema,
} from '@crm/contracts';
import type { PrismaClient } from '@crm/db';
import { FixedClock, newId } from '@crm/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { CLOCK } from '../../src/core/clock/clock';
import { requestContext } from '../../src/core/context/request-context';
import { CoreModule } from '../../src/core/core.module';
import { TenantDb } from '../../src/core/db/tenant-db';
import { ConsumerRegistry } from '../../src/core/outbox/consumer-registry';
import { EventConsumerRunner } from '../../src/core/outbox/event-consumer-runner';
import { AccessAdminService } from '../../src/modules/access/access-admin.service';
import { AccessService } from '../../src/modules/access/access.service';
import { AutomationEngine } from '../../src/modules/automation/automation-engine';
import { AutomationModule } from '../../src/modules/automation/automation.module';
import { PoolsService } from '../../src/modules/automation/pools.service';
import { RulesService } from '../../src/modules/automation/rules.service';
import { ensureLeadStatuses } from '../../src/modules/leads/lead-status-defaults';
import { LeadsService } from '../../src/modules/leads/leads.service';
import { ensurePipeline } from '../../src/modules/sales/pipeline-defaults';
import { adminClient, seedOrganization, useTestEnv } from './helpers';

const NOW = '2026-12-23T15:00:00.000Z';
const CONSUMER = 'automation.triggers';

/** Ejecuta `fn` sobre `items` con a lo sumo `limit` en paralelo (como varios workers). */
async function parallel<T>(items: T[], limit: number, fn: (item: T) => Promise<unknown>) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: limit }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) await fn(item);
    }),
  );
}

/**
 * Automatizaciones (riesgo alto y criterios de E11): una ejecución es idempotente ante reintentos;
 * una cadena de reglas que se disparan entre sí se corta por profundidad y deja la regla "con
 * errores"; el reparto por turnos es justo con 100 leads simultáneos.
 */
describe('automatizaciones', () => {
  const clock = new FixedClock(NOW);
  let admin: PrismaClient;
  let moduleRef: TestingModule;
  let tenantDb: TenantDb;
  let access: AccessService;
  let engine: AutomationEngine;
  let orgId: string;
  let ana: string;
  let sellers: string[];
  const consumed = new Set<string>();

  const as = <T>(memberId: string, fn: () => Promise<T>): Promise<T> =>
    requestContext.run(
      { requestId: 't', organizationId: orgId, memberId, actorType: 'member', actorId: memberId },
      async () => {
        await access.prepare();
        return fn();
      },
    );

  /** Entrega al motor los eventos todavía no consumidos; `times` simula reintentos de la cola. */
  const deliver = async (times = 1, concurrency = 1) => {
    const events = await admin.domainEvent.findMany({
      where: { organizationId: orgId },
      orderBy: { occurredAt: 'asc' },
      select: { id: true, eventType: true },
    });
    const registry = moduleRef.get(ConsumerRegistry);
    const runner = moduleRef.get(EventConsumerRunner);
    const pending = events.filter(
      (e) => !consumed.has(e.id) && registry.forEvent(e.eventType).some((c) => c.name === CONSUMER),
    );
    for (const e of pending) consumed.add(e.id);
    await parallel(pending, concurrency, async (e) => {
      for (let i = 0; i < times; i++) {
        await runner.consume({ eventId: e.id, organizationId: orgId, consumer: CONSUMER });
      }
    });
    return pending.length;
  };

  /** Corre las ejecuciones en cola como lo haría el worker. */
  const runQueued = async (concurrency = 1) => {
    const runs = await admin.automationRun.findMany({
      where: { organizationId: orgId, status: 'queued' },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    await parallel(runs, concurrency, (r) => engine.processRun(orgId, r.id));
    return runs.length;
  };

  const saveRule = (input: Omit<z.input<typeof SaveAutomationRuleSchema>, 'entityType'>) =>
    as(ana, async () => {
      const rules = moduleRef.get(RulesService);
      const rule = await rules.create(
        SaveAutomationRuleSchema.parse({ entityType: 'lead', ...input }),
      );
      return rules.activate(rule.id, rule.version);
    });

  const createLead = (name: string) =>
    as(ana, () => moduleRef.get(LeadsService).create(CreateLeadSchema.parse({ firstName: name })));

  beforeAll(async () => {
    useTestEnv();
    admin = adminClient();
    moduleRef = await Test.createTestingModule({ imports: [CoreModule, AutomationModule] })
      .overrideProvider(CLOCK)
      .useValue(clock)
      .compile();
    await moduleRef.init();
    tenantDb = moduleRef.get(TenantDb);
    access = moduleRef.get(AccessService);
    engine = moduleRef.get(AutomationEngine);
  });

  beforeEach(async () => {
    clock.set(NOW);
    access.invalidate();
    consumed.clear();
    const seeded = await seedOrganization(admin, 'auto');
    orgId = seeded.orgId;
    await admin.organizationRef.update({
      where: { id: orgId },
      data: { entitlements: { features: ['crm.automations', 'crm.communication'] } },
    });
    await tenantDb.run(
      async (tx) => {
        await moduleRef.get(AccessAdminService).ensureTemplates(tx);
        await ensureLeadStatuses(tx);
        await ensurePipeline(tx);
      },
      { organizationId: orgId },
    );
    const roles = Object.fromEntries(
      (await admin.role.findMany({ where: { organizationId: orgId } })).map((r) => [r.key, r.id]),
    );
    const member = async (name: string, roleId: string) => {
      const id = newId();
      await admin.member.create({
        data: {
          id,
          organizationId: orgId,
          platformUserId: `usr_${name}_${id}`,
          displayName: name,
          email: `${name.toLowerCase()}-${id.slice(0, 6)}@example.test`,
          status: 'active',
          roleId,
          syncedAt: new Date(),
        },
      });
      return id;
    };
    ana = await member('Ana', roles[ADMIN_ROLE_KEY]!);
    sellers = [];
    for (const name of ['Bruno', 'Carla', 'Diego', 'Eva', 'Fede']) {
      sellers.push(await member(name, roles.seller!));
    }
  });

  afterAll(async () => {
    await moduleRef?.close();
    await admin?.$disconnect();
  });

  it('una ejecución reintentada no repite sus acciones', async () => {
    await saveRule({
      name: 'Tarea al crear',
      trigger: { type: 'created' },
      actions: [{ type: 'create_task', subject: 'Llamar al lead nuevo', dueInDays: 1 }],
    });
    const lead = await createLead('Lucía');

    // El evento llega dos veces (reintento de la cola) y además el consumidor se invoca de nuevo
    // fuera del recibo: la ejecución es única por (versión, disparo, registro).
    await deliver(2);
    const event = await admin.domainEvent.findFirstOrThrow({
      where: { organizationId: orgId, eventType: 'lead.created', entityId: lead.id },
    });
    await requestContext.run({ requestId: 't', actorType: 'system', organizationId: orgId }, () =>
      tenantDb.run((tx) => moduleRef.get(ConsumerRegistry).get(CONSUMER)!.handle(event, tx), {
        organizationId: orgId,
      }),
    );
    const runs = await admin.automationRun.findMany({ where: { organizationId: orgId } });
    expect(runs).toHaveLength(1);

    // El job de la ejecución corre varias veces, también a la vez.
    const runId = runs[0]!.id;
    await Promise.all([1, 2, 3].map(() => engine.processRun(orgId, runId)));
    await engine.processRun(orgId, runId);
    await engine.runStep(
      orgId,
      (await admin.automationRunStep.findFirstOrThrow({ where: { runId } })).id,
    );

    const tasks = await admin.activity.findMany({
      where: { organizationId: orgId, subject: 'Llamar al lead nuevo' },
    });
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.source).toBe('automation');
    const steps = await admin.automationRunStep.findMany({ where: { runId } });
    expect(steps.map((s) => [s.status, s.attempts])).toEqual([['succeeded', 1]]);
    expect((await admin.automationRun.findUniqueOrThrow({ where: { id: runId } })).status).toBe(
      'succeeded',
    );
  });

  it('una cadena de reglas que se disparan entre sí se corta por profundidad', async () => {
    const tag = await admin.tag.create({
      data: { id: newId(), organizationId: orgId, name: `vip-${newId().slice(0, 6)}` },
    });
    const pool = await as(ana, () =>
      moduleRef.get(PoolsService).save(
        null,
        SavePoolSchema.parse({
          name: 'Ventas',
          strategy: 'round_robin',
          members: sellers.slice(0, 2).map((memberId) => ({ memberId })),
        }),
      ),
    );
    // A: cambian las etiquetas → reasignar (siempre cambia de persona: turnos entre dos).
    // B: cambia el responsable → quitar y volver a poner la etiqueta (siempre cambia las etiquetas).
    const a = await saveRule({
      name: 'A · reasignar',
      trigger: { type: 'field_changed', field: 'tagIds' },
      actions: [{ type: 'assign_owner', mode: 'pool', poolId: pool.id }],
    });
    const b = await saveRule({
      name: 'B · reetiquetar',
      trigger: { type: 'owner_changed' },
      actions: [
        { type: 'remove_tag', tagId: tag.id },
        { type: 'add_tag', tagId: tag.id },
      ],
    });
    const lead = await createLead('Mateo');
    await deliver();
    await runQueued();
    // Lo inicia una persona: profundidad 0.
    await as(ana, () =>
      tenantDb.run(
        (tx) => moduleRef.get(LeadsService).setTags(tx, access.current(), lead.id, [tag.id], []),
        { organizationId: orgId },
      ),
    );

    let rounds = 0;
    while (rounds < 20) {
      const delivered = await deliver();
      const ran = await runQueued();
      if (delivered === 0 && ran === 0) break;
      rounds++;
    }
    expect(rounds).toBeLessThan(20);

    const rules = await admin.automationRule.findMany({ where: { organizationId: orgId } });
    const errored = rules.filter((r) => r.status === 'errored');
    expect(errored.map((r) => r.pausedReason)).toEqual(['depth']);
    expect([a.id, b.id]).toContain(errored[0]!.id);
    const failed = await admin.automationRun.findMany({
      where: { organizationId: orgId, status: 'failed' },
    });
    expect(failed.length).toBeGreaterThan(0);
    expect(
      failed.every((r) => r.depth >= 3 && (r.error as { code?: string }).code === 'depth'),
    ).toBe(true);
    // Nada corrió más allá del límite.
    const succeeded = await admin.automationRun.findMany({
      where: { organizationId: orgId, status: 'succeeded' },
    });
    expect(Math.max(...succeeded.map((r) => r.depth))).toBeLessThan(3);
    // Su responsable recibe el aviso.
    const notice = await admin.notification.findFirst({
      where: { organizationId: orgId, recipientId: ana, type: 'automation_errored' },
    });
    expect(notice?.automationRuleId).toBe(errored[0]!.id);
  });

  it('reparte 100 leads simultáneos por turnos, en partes iguales y sólo entre activos', async () => {
    const pool = await as(ana, () =>
      moduleRef.get(PoolsService).save(
        null,
        SavePoolSchema.parse({
          name: 'Leads entrantes',
          strategy: 'round_robin',
          members: [
            ...sellers.slice(0, 4).map((memberId) => ({ memberId })),
            { memberId: sellers[4], active: false },
          ],
        }),
      ),
    );
    await saveRule({
      name: 'Repartir',
      trigger: { type: 'created' },
      actions: [{ type: 'assign_owner', mode: 'pool', poolId: pool.id }],
    });
    await parallel(
      Array.from({ length: 100 }, (_, i) => i),
      10,
      (i) => createLead(`Lead ${i}`),
    );
    // Eventos y ejecuciones a la vez, con más paralelismo que el worker real (5).
    await deliver(1, 10);
    await runQueued(10);

    const runs = await admin.automationRun.groupBy({
      by: ['status'],
      where: { organizationId: orgId },
      _count: { _all: true },
    });
    expect(runs).toEqual([{ status: 'succeeded', _count: { _all: 100 } }]);
    const leads = await admin.lead.groupBy({
      by: ['ownerId'],
      where: { organizationId: orgId },
      _count: { _all: true },
    });
    const byOwner = Object.fromEntries(leads.map((l) => [l.ownerId, l._count._all]));
    expect(sellers.slice(0, 4).map((id) => byOwner[id])).toEqual([25, 25, 25, 25]);
    expect(byOwner[sellers[4]!]).toBeUndefined();
    expect(byOwner[ana]).toBeUndefined();
  });
});
