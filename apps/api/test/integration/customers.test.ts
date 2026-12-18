import { Test, type TestingModule } from '@nestjs/testing';
import type { CreateCustomer, CustomerQuery, RichTextNode } from '@crm/contracts';
import type { PrismaClient } from '@crm/db';
import { newId } from '@crm/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { requestContext } from '../../src/core/context/request-context';
import { CoreModule } from '../../src/core/core.module';
import { TenantDb } from '../../src/core/db/tenant-db';
import { partyRef } from '../../src/modules/collaboration/record-key';
import { AccessAdminService } from '../../src/modules/access/access-admin.service';
import { AccessModule } from '../../src/modules/access/access.module';
import { AccessService } from '../../src/modules/access/access.service';
import { CollaborationModule } from '../../src/modules/collaboration/collaboration.module';
import { NotesService } from '../../src/modules/collaboration/notes.service';
import { TimelineService } from '../../src/modules/collaboration/timeline.service';
import { CustomersJobs } from '../../src/modules/customers/customers.jobs';
import { CustomersModule } from '../../src/modules/customers/customers.module';
import { CustomersService } from '../../src/modules/customers/customers.service';
import { DuplicatesService } from '../../src/modules/customers/duplicates.service';
import { MergeService } from '../../src/modules/customers/merge.service';
import { RelationsService } from '../../src/modules/customers/relations.service';
import { CustomFieldsService } from '../../src/modules/customization/custom-fields.service';
import { SearchService } from '../../src/modules/search/search.service';
import { adminClient, seedOrganization, useTestEnv } from './helpers';

const ALL: CustomerQuery = { filters: [], sort: [], limit: 50 };
const doc = (text: string): RichTextNode & { type: 'doc' } => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

/** Clientes (riesgo muy alto): qué puede ver cada quien y que una fusión no pierda datos. */
describe('clientes y contactos', () => {
  let admin: PrismaClient;
  let moduleRef: TestingModule;
  let tenantDb: TenantDb;
  let access: AccessService;
  let customers: CustomersService;
  let relations: RelationsService;
  let merges: MergeService;
  let notes: NotesService;
  let timeline: TimelineService;
  let search: SearchService;
  let jobs: CustomersJobs;
  let orgId: string;
  let roles: Record<string, string>;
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
  const create = (memberId: string, input: CreateCustomer) =>
    as(memberId, () => customers.create(input));
  const names = async (memberId: string, query: Partial<CustomerQuery> = {}) =>
    (await as(memberId, () => customers.query({ ...ALL, ...query }))).items.map((i) => i.name);
  const found = async (memberId: string, q: string) =>
    (await as(memberId, () => search.search(q))).items.map((i) => i.title);

  beforeAll(async () => {
    useTestEnv();
    admin = adminClient();
    moduleRef = await Test.createTestingModule({
      imports: [CoreModule, AccessModule, CustomersModule, CollaborationModule],
    }).compile();
    await moduleRef.init();
    tenantDb = moduleRef.get(TenantDb);
    access = moduleRef.get(AccessService);
    customers = moduleRef.get(CustomersService);
    relations = moduleRef.get(RelationsService);
    merges = moduleRef.get(MergeService);
    notes = moduleRef.get(NotesService);
    timeline = moduleRef.get(TimelineService);
    search = moduleRef.get(SearchService);
    jobs = moduleRef.get(CustomersJobs);
  });

  beforeEach(async () => {
    ({ orgId, memberId: boss } = await seedOrganization(admin, 'cus'));
    await tenantDb.run((tx) => moduleRef.get(AccessAdminService).ensureTemplates(tx), {
      organizationId: orgId,
    });
    const rows = await admin.role.findMany({ where: { organizationId: orgId } });
    roles = Object.fromEntries(rows.map((r) => [r.key, r.id]));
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

  it('con alcance propio, listado, ficha, búsqueda y vínculos no muestran registros ajenos', async () => {
    const mine = await create(ana, { kind: 'company', name: 'Acme Norte' });
    const hidden = await create(bruno, {
      kind: 'company',
      name: 'Acme Sur',
      contactPoints: [{ type: 'email', label: 'work', value: 'info@sur.test', isPrimary: true }],
    });
    await jobs.reindex(orgId);

    expect(await names(ana)).toEqual(['Acme Norte']);
    expect(await names(ana, { q: 'acme' })).toEqual(['Acme Norte']);
    expect(await names(boss)).toEqual(['Acme Norte', 'Acme Sur']);
    expect(await found(ana, 'acme')).toEqual(['Acme Norte']);
    expect(await found(ana, 'info@sur')).toEqual([]);
    expect(await found(boss, 'ACMÉ sur')).toEqual(['Acme Sur']);
    // Un filtro del usuario no amplía su alcance.
    expect(await names(ana, { filters: [{ field: 'ownerId', op: 'eq', value: bruno }] })).toEqual(
      [],
    );

    const { id } = hidden;
    const attempts: (() => Promise<unknown>)[] = [
      () => customers.get(id),
      () => customers.update(id, { version: 1, name: 'x' }),
      () => customers.delete(id),
      () => relations.list(id),
      () => relations.structure(id),
      () => relations.shares(id),
      () => timeline.list(partyRef(id), { limit: 10 }),
      () => notes.create(partyRef(id), { body: doc('x'), visibility: 'shared', isPinned: false }),
      () => relations.add(id, { partyId: mine.id }),
    ];
    for (const attempt of attempts) {
      await expect(as(ana, attempt)).rejects.toMatchObject({
        code: expect.stringMatching(/not_found|forbidden/),
      });
    }
    // Referencia a un registro fuera de alcance: sólo el nombre (D25).
    await as(boss, () => customers.update(mine.id, { version: 1, parentCompanyId: id }));
    const seen = await as(ana, () => customers.get(mine.id));
    expect(seen.company?.parent).toEqual({
      id,
      kind: 'company',
      name: 'Acme Sur',
      restricted: true,
    });
  });

  it('compartir da exactamente el acceso indicado y vence', async () => {
    const { id } = await create(bruno, { kind: 'company', name: 'Compartida' });
    await jobs.reindex(orgId);
    await as(bruno, () => relations.share(id, { memberId: ana, access: 'read' }));
    expect(await names(ana)).toEqual(['Compartida']);
    expect(await found(ana, 'compartida')).toEqual(['Compartida']);
    await expect(
      as(ana, () => customers.update(id, { version: 1, name: 'Otra' })),
    ).rejects.toMatchObject({ code: 'forbidden' });
    // Quien recibió el acceso no puede extenderlo a otros.
    await expect(
      as(ana, () => relations.share(id, { memberId: ana, access: 'edit' })),
    ).rejects.toMatchObject({ code: 'forbidden' });

    await as(bruno, () => relations.share(id, { memberId: ana, access: 'edit' }));
    await as(ana, () => customers.update(id, { version: 1, name: 'Otra' }));

    await admin.recordShare.updateMany({
      where: { partyId: id },
      data: { expiresAt: new Date(0) },
    });
    expect(await names(ana)).toEqual([]);
    expect(await found(ana, 'compartida')).toEqual([]);
  });

  it('una nota privada sólo la ve su autor, y un campo sensible sólo quien tiene permiso', async () => {
    await as(boss, () =>
      moduleRef.get(CustomFieldsService).create('company', {
        label: { es: 'Deuda' },
        fieldType: 'number',
        isSensitive: true,
        isFilterable: true,
        isSearchable: true,
      }),
    );
    const { id } = await create(ana, { kind: 'company', name: 'Reservada' });
    const note = await as(ana, () =>
      notes.create(partyRef(id), { body: doc('secreto'), visibility: 'private', isPinned: true }),
    );
    for (const viewer of [boss]) {
      const entries = await as(viewer, () => timeline.list(partyRef(id), { limit: 50 }));
      expect(entries.items.some((e) => e.type === 'note_added')).toBe(false);
      expect((await as(viewer, () => notes.pinned(partyRef(id)))).items).toEqual([]);
      await expect(
        as(viewer, () => notes.update(note.id, { version: 1, isPinned: false })),
      ).rejects.toMatchObject({ code: 'not_found' });
    }
    const own = await as(ana, () => timeline.list(partyRef(id), { limit: 50 }));
    expect(own.items.some((e) => e.note?.id === note.id)).toBe(true);

    const current = await as(boss, () => customers.get(id));
    await as(boss, () =>
      customers.update(id, { version: current.version, customFields: { deuda: 998877 } }),
    );
    await jobs.reindex(orgId);
    expect((await as(ana, () => customers.get(id))).customFields).toEqual({});
    expect(await found(ana, '998877')).toEqual([]);
    await expect(
      names(ana, { filters: [{ field: 'cf:deuda', op: 'gte', value: '1' }] }),
    ).rejects.toMatchObject({ code: 'validation_failed' });
    expect(
      await names(boss, { filters: [{ field: 'cf:deuda', op: 'gte', value: '1000' }] }),
    ).toEqual(['Reservada']);
    // Editar sin ver el campo sensible no lo borra.
    const version = (await as(ana, () => customers.get(id))).version;
    await as(ana, () => customers.update(id, { version, commercialConditions: 'x' }));
    expect((await as(boss, () => customers.get(id))).customFields).toEqual({ deuda: 998877 });
  });

  it('fusionar traslada todo y deshacer devuelve ambos registros a su estado', async () => {
    const tag = async (name: string) => {
      const id = newId();
      await admin.tag.create({ data: { id, organizationId: orgId, name } });
      return id;
    };
    const [vip, shared] = [await tag('vip'), await tag('shared')];
    const a = await create(boss, {
      kind: 'company',
      name: 'Globex',
      taxId: '30-1',
      tagIds: [shared],
      contactPoints: [{ type: 'email', label: 'work', value: 'a@globex.test', isPrimary: true }],
    });
    const b = await create(boss, {
      kind: 'company',
      name: 'Globex S.A.',
      taxId: '30-2',
      domain: 'globex.test',
      tagIds: [shared, vip],
      contactPoints: [
        { type: 'email', label: 'work', value: 'A@globex.test', isPrimary: true },
        { type: 'phone', label: 'work', value: '+54 11 5555 0000', isPrimary: true },
      ],
      addresses: [{ type: 'office', city: 'Rosario', isPrimary: true }],
    });
    const person = await create(boss, {
      kind: 'person',
      firstName: 'Inés',
      link: { partyId: b.id, jobTitle: 'CEO', isPrimaryContact: true },
    });
    const both = await create(boss, {
      kind: 'person',
      firstName: 'Omar',
      link: { partyId: a.id },
    });
    await as(boss, () => relations.add(both.id, { partyId: b.id }));
    const child = await create(boss, {
      kind: 'company',
      name: 'Filial',
      parentCompanyId: b.id,
    });
    await as(boss, () =>
      notes.create(partyRef(b.id), { body: doc('nota'), visibility: 'shared', isPinned: true }),
    );

    const state = async () => ({
      a: await as(boss, () => customers.get(a.id)),
      b: await as(boss, () => customers.get(b.id)),
      linksA: (await as(boss, () => relations.list(a.id))).items,
      linksB: (await as(boss, () => relations.list(b.id))).items,
      notesB: (await as(boss, () => notes.pinned(partyRef(b.id)))).items,
      child: (await as(boss, () => customers.get(child.id))).company?.parent?.id,
    });
    const strip = (s: Awaited<ReturnType<typeof state>>) =>
      JSON.parse(
        JSON.stringify(s, (k, v: unknown) =>
          ['version', 'updatedAt', 'updatedBy'].includes(k) ? undefined : v,
        ),
      ) as unknown;
    const before = await state();

    const merged = await as(boss, () =>
      merges.merge({
        survivorId: a.id,
        mergedId: b.id,
        survivorVersion: before.a.version,
        mergedVersion: before.b.version,
        takeFromMerged: ['taxId', 'domain'],
      }),
    );
    expect(merged.name).toBe('Globex');
    expect(merged.company).toMatchObject({ taxId: '30-2', domain: 'globex.test' });
    expect(merged.phone).toBe('+54 11 5555 0000');
    expect(merged.contactPoints).toHaveLength(2);
    expect(merged.city).toBe('Rosario');
    expect([...merged.tagIds].sort()).toEqual([vip, shared].sort());
    const links = (await as(boss, () => relations.list(a.id))).items.map((l) => l.party.name);
    expect(links.sort()).toEqual(['Inés', 'Omar']);
    expect((await as(boss, () => customers.get(child.id))).company?.parent?.id).toBe(a.id);
    expect((await as(boss, () => notes.pinned(partyRef(a.id)))).items).toHaveLength(1);
    expect((await as(boss, () => customers.get(person.id))).primaryCompany?.name).toBe('Globex');
    await expect(as(boss, () => customers.get(b.id))).rejects.toMatchObject({ code: 'not_found' });

    const [record] = (await as(boss, () => merges.list())).items;
    await as(boss, () => merges.undo(record!.id));
    expect(strip(await state())).toEqual(strip(before));
    const timelineB = await as(boss, () => timeline.list(partyRef(b.id), { limit: 50 }));
    expect(timelineB.items.some((e) => e.type === 'note_added')).toBe(true);
    // No puede deshacerse dos veces.
    await expect(as(boss, () => merges.undo(record!.id))).rejects.toMatchObject({
      code: 'not_found',
    });
  });

  it('un vendedor no puede fusionar, y la estructura no admite ciclos', async () => {
    const a = await create(ana, { kind: 'company', name: 'Uno' });
    const b = await create(ana, { kind: 'company', name: 'Dos', parentCompanyId: a.id });
    await expect(
      as(ana, () =>
        merges.merge({
          survivorId: a.id,
          mergedId: b.id,
          survivorVersion: 1,
          mergedVersion: 1,
          takeFromMerged: [],
        }),
      ),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      as(ana, () => customers.update(a.id, { version: 1, parentCompanyId: b.id })),
    ).rejects.toMatchObject({ fieldErrors: [{ code: 'hierarchy_cycle' }] });
  });

  it('la purga sólo elimina lo que superó el plazo y no toca al resto del grupo', async () => {
    const parent = await create(boss, { kind: 'company', name: 'Matriz' });
    const child = await create(boss, {
      kind: 'company',
      name: 'Sucursal',
      parentCompanyId: parent.id,
    });
    const recent = await create(boss, { kind: 'company', name: 'Reciente' });
    await as(boss, () => customers.delete(parent.id));
    await as(boss, () => customers.delete(recent.id));
    await admin.party.update({ where: { id: parent.id }, data: { deletedAt: new Date(0) } });
    const limit = new Date(Date.now() - 1000 * 60 * 60 * 24 * 30);
    const purged = await tenantDb.run((tx) => jobs.purge(tx, limit), { organizationId: orgId });
    expect(purged).toBe(1);
    await as(boss, () => customers.restore(recent.id));
    expect(await names(boss)).toEqual(['Reciente', 'Sucursal']);
    expect((await as(boss, () => customers.get(child.id))).company?.parent).toBeNull();
  });

  it('detecta duplicados y no vuelve a proponer un par descartado', async () => {
    const duplicates = moduleRef.get(DuplicatesService);
    await create(boss, { kind: 'company', name: 'Initech S.R.L.' });
    await create(boss, { kind: 'company', name: 'INITECH' });
    const detect = () => tenantDb.run((tx) => duplicates.detectAll(tx), { organizationId: orgId });
    await detect();
    const { items } = await as(boss, () => duplicates.list());
    expect(items).toHaveLength(1);
    expect((await as(ana, () => duplicates.list())).items).toEqual([]);
    await as(boss, () => duplicates.dismiss(items[0]!.id));
    await detect();
    expect((await as(boss, () => duplicates.list())).items).toEqual([]);
  });
});
