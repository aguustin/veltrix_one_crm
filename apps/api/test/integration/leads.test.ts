import { Test, type TestingModule } from '@nestjs/testing';
import type { CreateLead, LeadQuery, RichTextNode } from '@crm/contracts';
import type { PrismaClient } from '@crm/db';
import { newId } from '@crm/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { requestContext } from '../../src/core/context/request-context';
import { CoreModule } from '../../src/core/core.module';
import { TenantDb } from '../../src/core/db/tenant-db';
import { AccessAdminService } from '../../src/modules/access/access-admin.service';
import { AccessModule } from '../../src/modules/access/access.module';
import { AccessService } from '../../src/modules/access/access.service';
import { ActivitiesModule } from '../../src/modules/activities/activities.module';
import { ActivitiesService } from '../../src/modules/activities/activities.service';
import { CollaborationModule } from '../../src/modules/collaboration/collaboration.module';
import { NotesService } from '../../src/modules/collaboration/notes.service';
import { leadRef, partyRef } from '../../src/modules/collaboration/record-key';
import { TimelineService } from '../../src/modules/collaboration/timeline.service';
import { CustomersJobs } from '../../src/modules/customers/customers.jobs';
import { CustomersService } from '../../src/modules/customers/customers.service';
import { LeadConvertService } from '../../src/modules/leads/lead-convert.service';
import { ensureLeadStatuses } from '../../src/modules/leads/lead-status-defaults';
import { LeadsModule } from '../../src/modules/leads/leads.module';
import { LeadsService } from '../../src/modules/leads/leads.service';
import { SearchService } from '../../src/modules/search/search.service';
import { adminClient, seedOrganization, useTestEnv } from './helpers';

const ALL: LeadQuery = { tab: 'all', filters: [], sort: [], limit: 50 };
const doc = (text: string): RichTextNode & { type: 'doc' } => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

/** Leads (riesgo muy alto): aislamiento, alcance y conversión atómica (F01). */
describe('leads', () => {
  let admin: PrismaClient;
  let moduleRef: TestingModule;
  let tenantDb: TenantDb;
  let access: AccessService;
  let leads: LeadsService;
  let conversion: LeadConvertService;
  let customers: CustomersService;
  let activities: ActivitiesService;
  let notes: NotesService;
  let timeline: TimelineService;
  let search: SearchService;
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
  const create = (memberId: string, input: CreateLead) => as(memberId, () => leads.create(input));
  const names = async (memberId: string, query: Partial<LeadQuery> = {}) =>
    (await as(memberId, () => leads.query({ ...ALL, ...query }))).items.map((i) => i.name).sort();
  const statusOf = async (category: string) =>
    admin.leadStatus.findFirstOrThrow({
      where: { organizationId: orgId, category: category as never },
      orderBy: { sort: 'asc' },
    });

  /** Organización con estados de leads, roles y dos vendedores. */
  const seed = async (label: string) => {
    const { orgId: id, memberId: owner } = await seedOrganization(admin, label);
    await tenantDb.run(
      async (tx) => {
        await moduleRef.get(AccessAdminService).ensureTemplates(tx);
        await ensureLeadStatuses(tx);
      },
      { organizationId: id },
    );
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
    return { id, owner, ana: await member('Ana'), bruno: await member('Bruno') };
  };

  beforeAll(async () => {
    useTestEnv();
    admin = adminClient();
    moduleRef = await Test.createTestingModule({
      imports: [CoreModule, AccessModule, LeadsModule, ActivitiesModule, CollaborationModule],
    }).compile();
    await moduleRef.init();
    tenantDb = moduleRef.get(TenantDb);
    access = moduleRef.get(AccessService);
    leads = moduleRef.get(LeadsService);
    conversion = moduleRef.get(LeadConvertService);
    customers = moduleRef.get(CustomersService);
    activities = moduleRef.get(ActivitiesService);
    notes = moduleRef.get(NotesService);
    timeline = moduleRef.get(TimelineService);
    search = moduleRef.get(SearchService);
  });

  beforeEach(async () => {
    ({ id: orgId, owner: boss, ana, bruno } = await seed('lea'));
  });

  afterAll(async () => {
    await moduleRef?.close();
    await admin?.$disconnect();
  });

  it('con alcance propio y entre organizaciones, ningún acceso muestra ni modifica leads ajenos', async () => {
    await create(ana, { firstName: 'Lucía', companyName: 'Norte SA' });
    const hidden = await create(bruno, {
      firstName: 'Lucas',
      companyName: 'Sur SA',
      contactPoints: [{ type: 'email', label: 'work', value: 'lucas@sur.test', isPrimary: true }],
    });

    expect(await names(ana)).toEqual(['Lucía']);
    expect(await names(ana, { q: 'lu' })).toEqual(['Lucía']);
    expect(await names(boss)).toEqual(['Lucas', 'Lucía']);
    expect((await as(ana, () => search.search('sur'))).items).toEqual([]);
    expect(await names(ana, { filters: [{ field: 'ownerId', op: 'eq', value: bruno }] })).toEqual(
      [],
    );

    const { id, version } = hidden;
    const qualified = await statusOf('qualified');
    const attempts: (() => Promise<unknown>)[] = [
      () => leads.get(id),
      () => leads.update(id, { version, firstName: 'x' }),
      () => leads.setStatus(id, qualified.id, version),
      () => leads.delete(id),
      () =>
        conversion.convert(id, {
          person: { mode: 'create', firstName: 'x' },
          company: null,
          opportunity: null,
          version,
        }),
      () => timeline.list(leadRef(id), { limit: 10 }),
      () => notes.create(leadRef(id), { body: doc('x'), visibility: 'shared', isPinned: false }),
      () =>
        activities.create({
          type: 'call',
          subject: 'Llamar',
          status: 'planned',
          at: '2026-03-03T15:00:00.000Z',
          leadIds: [id],
        }),
    ];
    for (const attempt of attempts) {
      await expect(as(ana, attempt)).rejects.toMatchObject({
        code: expect.stringMatching(/not_found|validation_failed/),
      });
    }
    // Sin permiso de auditoría el historial se niega antes de buscar el lead.
    await expect(as(ana, () => leads.history(id, undefined, 10))).rejects.toMatchObject({
      code: 'forbidden',
    });
    // Las acciones masivas tampoco alcanzan registros fuera del alcance.
    const bulk = await as(ana, () =>
      leads.bulk({ ids: [id], action: { type: 'status', statusId: qualified.id } }),
    );
    expect(bulk.done).toEqual([]);

    // Otra organización: ni siquiera su administrador ve los leads de ésta.
    const other = await seed('lea2');
    expect((await as(other.owner, () => leads.query(ALL), other.id)).items).toEqual([]);
    // Un miembro de otra organización no entra a ésta.
    await expect(as(other.owner, () => leads.get(id))).rejects.toMatchObject({
      code: 'crm_access_required',
    });
    await expect(as(other.owner, () => leads.get(id), other.id)).rejects.toMatchObject({
      code: 'not_found',
    });
    const foreign = await as(other.ana, () => leads.create({ firstName: 'Ajeno' }), other.id);
    await expect(as(boss, () => leads.get(foreign.id))).rejects.toMatchObject({
      code: 'not_found',
    });
    expect(await names(boss)).toEqual(['Lucas', 'Lucía']);
  });

  it('un vendedor no reasigna ni elimina sin permiso, y no puede crear leads a nombre de otro', async () => {
    const lead = await create(ana, { firstName: 'Lucía' });
    await expect(
      as(ana, () => leads.transfer(lead.id, { ownerId: bruno, version: lead.version })),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(as(ana, () => leads.delete(lead.id))).rejects.toMatchObject({
      code: 'forbidden',
    });
    await expect(create(ana, { firstName: 'Otro', ownerId: bruno })).rejects.toMatchObject({
      code: 'forbidden',
    });
    // Gerencia sí, y el reparto equitativo alterna entre los elegidos.
    const more = [
      lead,
      await create(ana, { firstName: 'B' }),
      await create(ana, { firstName: 'C' }),
    ];
    const result = await as(boss, () =>
      leads.bulk({
        ids: more.map((l) => l.id),
        action: { type: 'distribute', memberIds: [ana, bruno] },
      }),
    );
    expect(result.failed).toEqual([]);
    const owners = await admin.lead.findMany({
      where: { id: { in: more.map((l) => l.id) } },
      select: { id: true, ownerId: true },
    });
    expect(more.map((l) => owners.find((o) => o.id === l.id)?.ownerId)).toEqual([ana, bruno, ana]);
  });

  it('una conversión que falla a mitad de camino no deja ningún efecto', async () => {
    const lead = await create(ana, {
      firstName: 'Lucía',
      lastName: 'Pérez',
      companyName: 'Norte SA',
      contactPoints: [{ type: 'email', label: 'work', value: 'lucia@norte.test', isPrimary: true }],
    });
    await as(ana, () =>
      activities.create({
        type: 'call',
        subject: 'Primer llamado',
        status: 'completed',
        at: '2026-03-03T15:00:00.000Z',
        leadIds: [lead.id],
      }),
    );
    // La empresa elegida es de otro vendedor: la persona ya se creó cuando esto falla.
    const foreign = await as(bruno, () => customers.create({ kind: 'company', name: 'Sur SA' }));
    const snapshot = async () => ({
      parties: await admin.party.count({ where: { organizationId: orgId } }),
      contacts: await admin.contactPoint.count({ where: { organizationId: orgId } }),
      relations: await admin.partyRelationship.count({ where: { organizationId: orgId } }),
      links: await admin.activityLink.count({ where: { organizationId: orgId } }),
      timeline: await admin.timelineEntryLink.count({ where: { organizationId: orgId } }),
      audit: await admin.auditLog.count({ where: { organizationId: orgId } }),
      events: await admin.domainEvent.count({ where: { organizationId: orgId } }),
      lead: await admin.lead.findUniqueOrThrow({ where: { id: lead.id } }),
    });
    const before = await snapshot();
    const current = await admin.lead.findUniqueOrThrow({ where: { id: lead.id } });
    await expect(
      as(ana, () =>
        conversion.convert(lead.id, {
          person: { mode: 'create', firstName: 'Lucía', lastName: 'Pérez' },
          company: { mode: 'link', id: foreign.id },
          opportunity: null,
          version: current.version,
        }),
      ),
    ).rejects.toMatchObject({ code: 'not_found' });
    expect(await snapshot()).toEqual(before);
    expect(before.lead.convertedAt).toBeNull();
  });

  it('F01: primer contacto, calificación y conversión con traspaso del historial', async () => {
    const lead = await create(ana, {
      firstName: 'Lucía',
      lastName: 'Pérez',
      companyName: 'Norte SA',
      city: 'Córdoba',
      countryCode: 'AR',
      contactPoints: [{ type: 'email', label: 'work', value: 'lucia@norte.test', isPrimary: true }],
      note: 'Pidió una demo',
    });
    expect(lead.statusId).toBe((await statusOf('open')).id);
    expect(lead.firstContactedAt).toBeNull();

    await as(ana, () =>
      activities.create({
        type: 'call',
        subject: 'Primer llamado',
        status: 'completed',
        at: '2026-03-03T15:00:00.000Z',
        leadIds: [lead.id],
      }),
    );
    const contacted = await as(ana, () => leads.get(lead.id));
    expect(contacted.firstContactedAt).toBe('2026-03-03T15:00:00.000Z');

    const qualified = await statusOf('qualified');
    const ready = await as(ana, () => leads.setStatus(lead.id, qualified.id, contacted.version));
    expect(ready.statusId).toBe(qualified.id);
    expect(ready.qualifiedAt).not.toBeNull();

    const result = await as(ana, () =>
      conversion.convert(lead.id, {
        person: { mode: 'create', firstName: 'Lucía', lastName: 'Pérez', jobTitle: 'Compras' },
        company: { mode: 'create', name: 'Norte SA' },
        opportunity: null,
        version: ready.version,
      }),
    );
    const personId = result.person!.id;
    const companyId = result.company!.id;

    const converted = await as(ana, () => leads.get(lead.id));
    expect(converted.statusId).toBe((await statusOf('converted')).id);
    expect(converted.convertedPerson?.id).toBe(personId);
    expect(converted.can).toMatchObject({ edit: false, delete: false, assign: false });

    const person = await as(ana, () => customers.get(personId));
    expect(person.relationshipStatus).toBe('prospect');
    expect(person.contactPoints.map((c) => c.value)).toEqual(['lucia@norte.test']);
    const company = await as(ana, () => customers.get(companyId));
    expect(company.relationshipStatus).toBe('prospect');
    expect(
      await admin.partyRelationship.count({ where: { personId, companyId, status: 'current' } }),
    ).toBe(1);
    expect(
      await admin.party.count({
        where: { id: { in: [personId, companyId] }, sourceLeadId: lead.id },
      }),
    ).toBe(2);

    // La actividad, la nota y la línea de tiempo del lead se ven desde la persona.
    const entries = await as(ana, () => timeline.list(partyRef(personId), { limit: 50 }));
    const types = entries.items.map((e) => e.type);
    expect(types).toEqual(
      expect.arrayContaining(['activity_logged', 'note_added', 'created_from_lead']),
    );
    const personAfter = await admin.party.findUniqueOrThrow({ where: { id: personId } });
    expect(personAfter.lastInteractionAt?.toISOString()).toBe('2026-03-03T15:00:00.000Z');

    // Convertido: sólo lectura, aunque admite notas.
    await expect(
      as(ana, () => leads.update(lead.id, { version: converted.version, firstName: 'x' })),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(as(boss, () => leads.delete(lead.id))).rejects.toMatchObject({
      code: 'conflict',
    });
    await expect(
      as(ana, () =>
        conversion.convert(lead.id, {
          person: { mode: 'link', id: personId },
          company: null,
          opportunity: null,
          version: converted.version,
        }),
      ),
    ).rejects.toMatchObject({ code: 'conflict' });
    await as(ana, () =>
      notes.create(leadRef(lead.id), {
        body: doc('Seguimiento'),
        visibility: 'shared',
        isPinned: false,
      }),
    );

    // Purgar lo creado no queda trabado por el lead de origen: éste sigue convertido, sin vínculo.
    const jobs = moduleRef.get(CustomersJobs);
    for (const id of [personId, companyId]) {
      await as(boss, () => customers.delete(id));
      await as(boss, () => jobs.purgeOne(id));
    }
    expect(await admin.party.count({ where: { id: { in: [personId, companyId] } } })).toBe(0);
    const orphan = await admin.lead.findUniqueOrThrow({ where: { id: lead.id } });
    expect(orphan).toMatchObject({ convertedPersonId: null, convertedCompanyId: null });
    expect(orphan.convertedAt).not.toBeNull();
    expect((await as(ana, () => leads.get(lead.id))).statusId).toBe(
      (await statusOf('converted')).id,
    );
  });

  it('vincular un contacto existente lo pasa a prospecto; un cliente conserva su estado', async () => {
    const contact = await as(ana, () =>
      customers.create({ kind: 'person', firstName: 'Lucía', relationshipStatus: 'contact' }),
    );
    const client = await as(ana, () =>
      customers.create({ kind: 'company', name: 'Norte SA', relationshipStatus: 'customer' }),
    );
    const lead = await create(ana, { firstName: 'Lucía', companyName: 'Norte SA' });
    await as(ana, () =>
      conversion.convert(lead.id, {
        person: { mode: 'link', id: contact.id },
        company: { mode: 'link', id: client.id },
        opportunity: null,
        version: lead.version,
      }),
    );
    expect((await as(ana, () => customers.get(contact.id))).relationshipStatus).toBe('prospect');
    expect((await as(ana, () => customers.get(client.id))).relationshipStatus).toBe('customer');
  });
});
