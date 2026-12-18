import { Test, type TestingModule } from '@nestjs/testing';
import type { ActivityRow, CreateActivity } from '@crm/contracts';
import type { PrismaClient } from '@crm/db';
import { FixedClock, localTime, newId } from '@crm/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CLOCK } from '../../src/core/clock/clock';
import { requestContext } from '../../src/core/context/request-context';
import { CoreModule } from '../../src/core/core.module';
import { TenantDb } from '../../src/core/db/tenant-db';
import { ConsumerRegistry } from '../../src/core/outbox/consumer-registry';
import { EventConsumerRunner } from '../../src/core/outbox/event-consumer-runner';
import { partyRef } from '../../src/modules/collaboration/record-key';
import { AccessAdminService } from '../../src/modules/access/access-admin.service';
import { AccessService } from '../../src/modules/access/access.service';
import { ActivitiesJobs } from '../../src/modules/activities/activities.jobs';
import { ActivitiesModule } from '../../src/modules/activities/activities.module';
import { ActivitiesService } from '../../src/modules/activities/activities.service';
import { AgendaService } from '../../src/modules/activities/agenda.service';
import { CollaborationModule } from '../../src/modules/collaboration/collaboration.module';
import { TimelineService } from '../../src/modules/collaboration/timeline.service';
import { CustomersJobs } from '../../src/modules/customers/customers.jobs';
import { CustomersService } from '../../src/modules/customers/customers.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { adminClient, seedOrganization, useTestEnv } from './helpers';

const NOW = '2026-03-02T15:00:00.000Z';
const ZONE = 'America/New_York';

/**
 * Actividades y avisos (riesgo muy alto): quién ve cada una, que un aviso no se emita dos veces y
 * que una serie conserve la hora al cambiar el horario.
 */
describe('actividades y notificaciones', () => {
  const clock = new FixedClock(NOW);
  let admin: PrismaClient;
  let moduleRef: TestingModule;
  let tenantDb: TenantDb;
  let access: AccessService;
  let activities: ActivitiesService;
  let agenda: AgendaService;
  let customers: CustomersService;
  let inbox: NotificationsService;
  let timeline: TimelineService;
  let jobs: ActivitiesJobs;
  let orgId: string;
  let boss: string;
  let ana: string;
  let bruno: string;

  const as = <T>(memberId: string, fn: () => Promise<T>, organizationId = orgId): Promise<T> =>
    requestContext.run(
      { requestId: 't', organizationId, memberId, actorType: 'member', actorId: memberId },
      async () => {
        await access.prepare();
        return fn();
      },
    );
  const company = async (memberId: string, name: string) =>
    (await as(memberId, () => customers.create({ kind: 'company', name }))).id;
  const create = (memberId: string, input: Partial<CreateActivity> & { customerIds: string[] }) =>
    as(memberId, () =>
      activities.create({
        type: 'call',
        subject: 'Llamar',
        status: 'planned',
        at: '2026-03-03T15:00:00.000Z',
        ...input,
      }),
    );
  const subjects = async (memberId: string) =>
    (
      await as(memberId, () => agenda.query({ tab: 'all', filters: [], sort: [], limit: 200 }))
    ).items
      .map((a: ActivityRow) => a.subject)
      .sort();
  const notifications = (memberId: string) =>
    as(memberId, () => inbox.list({ filter: 'all', limit: 50 }));
  /** Entrega los eventos pendientes; `times` simula reintentos de la cola. */
  const deliverEvents = async (times = 1) => {
    const events = await admin.domainEvent.findMany({
      where: { organizationId: orgId },
      orderBy: { occurredAt: 'asc' },
    });
    const registry = moduleRef.get(ConsumerRegistry);
    const runner = moduleRef.get(EventConsumerRunner);
    for (const e of events) {
      for (const c of registry
        .forEvent(e.eventType)
        .filter((x) => x.name.includes('notif') || x.name.includes('notify'))) {
        for (let i = 0; i < times; i++) {
          await runner.consume({ eventId: e.id, organizationId: orgId, consumer: c.name });
        }
      }
    }
  };

  beforeAll(async () => {
    useTestEnv();
    admin = adminClient();
    moduleRef = await Test.createTestingModule({
      imports: [CoreModule, ActivitiesModule, CollaborationModule],
    })
      .overrideProvider(CLOCK)
      .useValue(clock)
      .compile();
    await moduleRef.init();
    tenantDb = moduleRef.get(TenantDb);
    access = moduleRef.get(AccessService);
    activities = moduleRef.get(ActivitiesService);
    agenda = moduleRef.get(AgendaService);
    customers = moduleRef.get(CustomersService);
    inbox = moduleRef.get(NotificationsService);
    timeline = moduleRef.get(TimelineService);
    jobs = moduleRef.get(ActivitiesJobs);
  });

  beforeEach(async () => {
    clock.set(NOW);
    access.invalidate();
    ({ orgId, memberId: boss } = await seedOrganization(admin, 'act'));
    await tenantDb.run((tx) => moduleRef.get(AccessAdminService).ensureTemplates(tx), {
      organizationId: orgId,
    });
    const rows = await admin.role.findMany({ where: { organizationId: orgId } });
    const roles = Object.fromEntries(rows.map((r) => [r.key, r.id]));
    await admin.member.update({ where: { id: boss }, data: { roleId: roles.crm_admin! } });
    const member = async (label: string) => {
      const id = newId();
      await admin.member.create({
        data: {
          id,
          organizationId: orgId,
          platformUserId: `usr_${label}_${id}`,
          displayName: label,
          email: `${label}@example.test`,
          timezone: ZONE,
          status: 'active',
          roleId: roles.seller!,
          syncedAt: new Date(),
        },
      });
      return id;
    };
    ana = await member('Ana');
    bruno = await member('Bruno');
  });

  afterAll(async () => {
    await moduleRef?.close();
    await admin?.$disconnect();
  });

  it('cada quien ve lo propio, aquello en lo que participa y lo de los registros que puede ver', async () => {
    const acme = await company(ana, 'Acme');
    const sur = await company(bruno, 'Sur');
    await create(ana, { subject: 'De Ana', customerIds: [acme] });
    const hidden = await create(bruno, { subject: 'De Bruno', customerIds: [sur] });
    await create(bruno, {
      subject: 'Reunión con Ana',
      type: 'meeting',
      customerIds: [sur],
      participants: [{ memberId: ana }],
    });
    await create(boss, { subject: 'Del jefe en Acme', customerIds: [acme] });
    await create(boss, { type: 'task', subject: 'Personal', customerIds: [] });

    expect(await subjects(ana)).toEqual(['De Ana', 'Del jefe en Acme', 'Reunión con Ana']);
    expect(await subjects(bruno)).toEqual(['De Bruno', 'Reunión con Ana']);
    // Ni el administrador ve las tareas personales de otros, ni otros las de él.
    expect(await subjects(boss)).toEqual([
      'De Ana',
      'De Bruno',
      'Del jefe en Acme',
      'Personal',
      'Reunión con Ana',
    ]);
    await create(ana, { type: 'task', subject: 'Personal de Ana', customerIds: [] });
    expect(await subjects(boss)).not.toContain('Personal de Ana');

    const attempts: (() => Promise<unknown>)[] = [
      () => activities.get(hidden.id),
      () => activities.update(hidden.id, { version: 1, scope: 'this', subject: 'x' }),
      () => activities.setStatus(hidden.id, { status: 'completed' }),
      () => activities.delete(hidden.id, 'this'),
      () => activities.restore(hidden.id),
      () => create(ana, { customerIds: [sur] }),
    ];
    for (const attempt of attempts) {
      await expect(as(ana, attempt)).rejects.toMatchObject({
        code: expect.stringMatching(/not_found|validation_failed/) as string,
      });
    }
    // El nombre del cliente ajeno se muestra, sin enlace; participar no permite editar.
    const meeting = (
      await as(ana, () =>
        agenda.query({ tab: 'all', q: 'reunión', filters: [], sort: [], limit: 10 }),
      )
    ).items[0]!;
    expect(meeting.customers[0]).toMatchObject({ name: 'Sur', restricted: true });
    expect(meeting.can).toEqual({ edit: false, delete: false, assign: false });
    await expect(
      as(ana, () => activities.setStatus(meeting.id, { status: 'completed' })),
    ).rejects.toMatchObject({ code: 'forbidden' });
    // Un vendedor no asigna a otros.
    await expect(create(ana, { customerIds: [acme], ownerId: bruno })).rejects.toMatchObject({
      code: 'forbidden',
    });
  });

  it('otra organización no accede ni a actividades ni a notificaciones', async () => {
    const acme = await company(boss, 'Acme');
    const own = await create(boss, { customerIds: [acme], ownerId: ana });
    await deliverEvents();
    const [notice] = (await notifications(ana)).items;
    const other = await seedOrganization(admin, 'otra');
    await tenantDb.run((tx) => moduleRef.get(AccessAdminService).ensureTemplates(tx), {
      organizationId: other.orgId,
    });
    const role = await admin.role.findFirstOrThrow({
      where: { organizationId: other.orgId, key: 'crm_admin' },
    });
    await admin.member.update({ where: { id: other.memberId }, data: { roleId: role.id } });
    const outside = <T>(fn: () => Promise<T>) => as(other.memberId, fn, other.orgId);

    await expect(outside(() => activities.get(own.id))).rejects.toMatchObject({
      code: 'not_found',
    });
    await expect(outside(() => inbox.mark(notice!.id, true))).rejects.toMatchObject({
      code: 'not_found',
    });
    expect((await outside(() => inbox.list({ filter: 'all', limit: 50 }))).items).toEqual([]);
    // Tampoco otro usuario de la misma organización.
    await expect(as(bruno, () => inbox.mark(notice!.id, true))).rejects.toMatchObject({
      code: 'not_found',
    });
  });

  it('un mismo hecho se avisa una sola vez y varios se agrupan', async () => {
    const acme = await company(boss, 'Acme');
    for (const subject of ['Uno', 'Dos', 'Tres']) {
      await create(boss, { subject, customerIds: [acme], ownerId: ana, reminders: [60] });
    }
    await deliverEvents(3);
    const { items } = await notifications(ana);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ type: 'activity_assigned', count: 3 });
    expect((await as(ana, () => inbox.unread())).unread).toBe(1);

    // Recordatorio: antes de la hora no sale; a la hora, una vez aunque la tarea se solape.
    clock.set('2026-03-03T13:59:30.000Z');
    expect(await jobs.reminders()).toBe(0);
    clock.set('2026-03-03T14:00:10.000Z');
    const runs = await Promise.all([jobs.reminders(), jobs.reminders(), jobs.reminders()]);
    expect(runs.reduce((a, b) => a + b)).toBe(3);
    expect(await jobs.reminders()).toBe(0);

    // Vencimiento: igual, y reprogramar lo vuelve a habilitar.
    clock.set('2026-03-03T15:01:00.000Z');
    await Promise.all([jobs.overdue(), jobs.overdue()]);
    await jobs.overdue();
    const overdue = async () =>
      (await notifications(ana)).items
        .filter((n) => n.type === 'activity_overdue')
        .reduce((total, n) => total + n.count, 0);
    expect(await overdue()).toBe(3);
    const row = await admin.activity.findFirstOrThrow({
      where: { organizationId: orgId, subject: 'Uno' },
    });
    await as(ana, () =>
      activities.update(row.id, {
        version: row.version,
        scope: 'this',
        at: '2026-03-03T16:00:00.000Z',
      }),
    );
    clock.set('2026-03-03T16:01:00.000Z');
    await jobs.overdue();
    expect(await overdue()).toBe(4);
  });

  it('una notificación deja de mostrar el registro si se pierde el acceso', async () => {
    const sur = await company(boss, 'Confidencial');
    await as(boss, () => customers.transfer(sur, { ownerId: ana }));
    await deliverEvents();
    expect((await notifications(ana)).items[0]?.subject).toMatchObject({ kind: 'customer' });
    await as(boss, () => customers.transfer(sur, { ownerId: bruno }));
    const after = await notifications(ana);
    expect(after.items[0]?.subject).toBeNull();
    expect(JSON.stringify(after)).not.toContain('Confidencial');
  });

  it('una serie conserva la hora local, se edita por partes y no se repite al extenderla', async () => {
    const acme = await company(ana, 'Acme');
    // Martes 10:00 en Nueva York; el 8 de marzo cambia el horario.
    const first = await create(ana, {
      subject: 'Semanal',
      customerIds: [acme],
      reminders: [15],
      recurrence: { freq: 'weekly', interval: 1, weekdays: [], monthlyBy: 'day' },
    });
    const live = () =>
      admin.activity.findMany({
        where: { organizationId: orgId, deletedAt: null },
        orderBy: { dueAt: 'asc' },
      });
    const rows = await live();
    expect(rows).toHaveLength(13);
    expect(new Set(rows.map((a) => localTime(a.dueAt as Date, ZONE)))).toEqual(new Set(['10:00']));
    expect(new Set(rows.map((a) => a.dueAt!.toISOString().slice(11, 16)))).toEqual(
      new Set(['15:00', '14:00']),
    );

    await as(ana, () => activities.setStatus(first.id, { status: 'completed', completedAt: NOW }));
    const third = rows[2]!;
    await as(ana, () =>
      activities.update(third.id, {
        version: third.version,
        scope: 'following',
        subject: 'Nuevo tema',
        // Del martes a las 10 al jueves a las 11.
        at: '2026-03-19T15:00:00.000Z',
      }),
    );
    const changed = await live();
    expect(changed.slice(0, 2).map((a) => a.subject)).toEqual(['Semanal', 'Semanal']);
    const moved = changed.slice(2);
    expect(moved[0]!.id).toBe(third.id);
    expect(
      new Set(
        moved.map(
          (a) => `${a.subject} ${a.dueAt!.getUTCDay()} ${localTime(a.dueAt as Date, ZONE)}`,
        ),
      ),
    ).toEqual(new Set(['Nuevo tema 4 11:00']));
    expect(changed[0]).toMatchObject({ status: 'completed' });

    const count = changed.length;
    expect(await jobs.daily(orgId)).toMatchObject({ created: 0 });
    clock.advance(14 * 24 * 60 * 60 * 1000);
    expect(await jobs.daily(orgId)).toMatchObject({ created: 2 });
    expect(await jobs.daily(orgId)).toMatchObject({ created: 0 });
    expect(await live()).toHaveLength(count + 2);

    // Eliminar la serie deja lo completado y se puede deshacer.
    await admin.member.update({
      where: { id: ana },
      data: { roleId: (await admin.member.findFirstOrThrow({ where: { id: boss } })).roleId },
    });
    access.invalidate();
    await as(ana, () => activities.delete(third.id, 'all'));
    expect((await live()).map((a) => a.subject)).toEqual(['Semanal', 'Semanal']);
    await as(ana, () => activities.restore(third.id));
    expect(await live()).toHaveLength(count + 2);
  });

  it('completar actualiza las fechas del cliente y su línea de tiempo; purgarlo no deja restos', async () => {
    const acme = await company(ana, 'Acme');
    const planned = await create(ana, { customerIds: [acme] });
    const read = () => as(ana, () => customers.get(acme));
    expect(await read()).toMatchObject({
      nextActivityAt: '2026-03-03T15:00:00.000Z',
      lastInteractionAt: null,
    });
    const types = async () =>
      (
        await as(ana, () => timeline.list(partyRef(acme), { limit: 30, group: 'activities' }))
      ).items.map((e) => e.type);
    await as(ana, () => activities.setStatus(planned.id, { status: 'completed' }));
    expect(await read()).toMatchObject({ nextActivityAt: null, lastInteractionAt: NOW });
    expect(await types()).toEqual(['activity_completed']);
    await as(ana, () => activities.setStatus(planned.id, { status: 'planned' }));
    expect(await read()).toMatchObject({ lastInteractionAt: null });
    expect(await types()).toEqual([]);

    await as(boss, () => customers.delete(acme));
    expect(await subjects(ana)).toEqual([]);
    await as(boss, () => moduleRef.get(CustomersJobs).purgeOne(acme));
    expect(await admin.activity.count({ where: { organizationId: orgId } })).toBe(0);
  });
});
