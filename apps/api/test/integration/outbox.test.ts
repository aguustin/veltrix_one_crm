import type { TestingModule } from '@nestjs/testing';
import { DomainEventType } from '@crm/contracts';
import type { PrismaClient } from '@crm/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantDb } from '../../src/core/db/tenant-db';
import { ConsumerRegistry } from '../../src/core/outbox/consumer-registry';
import { EventConsumerRunner } from '../../src/core/outbox/event-consumer-runner';
import { Outbox } from '../../src/core/outbox/outbox';
import { OutboxDispatcher, type ConsumeJobData } from '../../src/core/outbox/outbox-dispatcher';
import { QueueService } from '../../src/core/queue/queue.service';
import { QueueName } from '../../src/core/queue/queues';
import { AuditService } from '../../src/modules/audit/audit.service';
import { adminClient, createCoreTestingModule, seedOrganization } from './helpers';

/** Criterio de E0: evento escrito en la transacción del cambio y consumido exactamente una vez. */
describe('outbox y consumo exactamente una vez', () => {
  let admin: PrismaClient;
  let moduleRef: TestingModule;
  let org: { orgId: string; memberId: string };
  const effects: string[] = [];

  beforeAll(async () => {
    admin = adminClient();
    org = await seedOrganization(admin, 'outbox');
    moduleRef = await createCoreTestingModule({ providers: [OutboxDispatcher] });
    // La prueba controla el despacho manualmente: se detiene el bucle automático.
    await moduleRef.get(OutboxDispatcher).onApplicationShutdown();
    moduleRef.get(ConsumerRegistry).register({
      name: 'test.effect',
      eventTypes: [DomainEventType.memberUpdated],
      handle: async (event, tx) => {
        effects.push(event.id);
        // Efecto en base de datos dentro de la misma transacción que el recibo.
        await tx.listValue.updateMany({
          where: { listKey: 'source' },
          data: { sort: { increment: 1 } },
        });
      },
    });
  });

  afterAll(async () => {
    await moduleRef?.close();
    await admin?.$disconnect();
  });

  it('el evento y la auditoría se revierten junto con la transacción', async () => {
    const tenantDb = moduleRef.get(TenantDb);
    await expect(
      tenantDb.run(
        async (tx) => {
          await moduleRef.get(Outbox).record(tx, {
            eventType: DomainEventType.memberUpdated,
            entityType: 'member',
            entityId: org.memberId,
          });
          await moduleRef
            .get(AuditService)
            .record(tx, { category: 'data', action: 'member.updated', entityType: 'member' });
          throw new Error('rollback');
        },
        { organizationId: org.orgId },
      ),
    ).rejects.toThrow('rollback');
    expect(await admin.domainEvent.count({ where: { organizationId: org.orgId } })).toBe(0);
    expect(await admin.auditLog.count({ where: { organizationId: org.orgId } })).toBe(0);
  });

  it('despacha una vez y el consumidor aplica su efecto una sola vez ante reintentos', async () => {
    // Otros archivos de prueba no levantan el dispatcher y dejan eventos pendientes: se descartan
    // para que el conteo dependa solo del evento de esta prueba, sin importar el orden de ejecución.
    await admin.domainEvent.updateMany({
      where: { dispatchedAt: null },
      data: { dispatchedAt: new Date() },
    });
    const tenantDb = moduleRef.get(TenantDb);
    const eventId = await tenantDb.run(
      (tx) =>
        moduleRef.get(Outbox).record(tx, {
          eventType: DomainEventType.memberUpdated,
          entityType: 'member',
          entityId: org.memberId,
        }),
      { organizationId: org.orgId },
    );

    const dispatcher = moduleRef.get(OutboxDispatcher);
    expect(await dispatcher.dispatchOnce()).toBe(1);
    expect(await dispatcher.dispatchOnce()).toBe(0); // ya despachado

    const queue = moduleRef.get(QueueService).get(QueueName.domainEvents);
    const jobs = await queue.getJobs(['waiting', 'delayed', 'active']);
    const ours = jobs.filter((j) => (j.data as ConsumeJobData).eventId === eventId);
    expect(ours).toHaveLength(1);

    // Entrega repetida del mismo job (p. ej. reintento tras caída) y procesamiento concurrente.
    const runner = moduleRef.get(EventConsumerRunner);
    const data = ours[0]!.data as ConsumeJobData;
    const results = await Promise.allSettled([
      runner.consume(data),
      runner.consume(data),
      runner.consume(data),
    ]);
    const values = results.map((r) => (r.status === 'fulfilled' ? r.value : 'error'));
    expect(values.filter((v) => v === 'processed')).toHaveLength(1);
    expect(await runner.consume(data)).toBe('duplicate');

    expect(effects.filter((e) => e === eventId)).toHaveLength(1);
    const [lv] = await admin.listValue.findMany({ where: { organizationId: org.orgId } });
    expect(lv?.sort).toBe(1);
    expect(await admin.consumerReceipt.count({ where: { eventId } })).toBe(1);
  });

  it('si el dispatcher cae antes de marcar, el evento se reclama al vencer el lease sin duplicar jobs', async () => {
    const tenantDb = moduleRef.get(TenantDb);
    const eventId = await tenantDb.run(
      (tx) =>
        moduleRef.get(Outbox).record(tx, {
          eventType: DomainEventType.memberUpdated,
          entityType: 'member',
          entityId: org.memberId,
        }),
      { organizationId: org.orgId },
    );
    // Simula un reclamo previo cuyo proceso murió: lease vencido y sin marcar.
    await admin.domainEvent.updateMany({
      where: { id: eventId },
      data: { claimedUntil: new Date(Date.now() - 1000) },
    });
    const dispatcher = moduleRef.get(OutboxDispatcher);
    expect(await dispatcher.dispatchOnce()).toBe(1);
    // Re-encolar el mismo evento no crea un segundo job (id determinista).
    await admin.domainEvent.updateMany({
      where: { id: eventId },
      data: { dispatchedAt: null, claimedUntil: null },
    });
    expect(await dispatcher.dispatchOnce()).toBe(1);
    const jobs = await moduleRef
      .get(QueueService)
      .get(QueueName.domainEvents)
      .getJobs(['waiting', 'delayed', 'active']);
    expect(jobs.filter((j) => (j.data as ConsumeJobData).eventId === eventId)).toHaveLength(1);
  });
});
