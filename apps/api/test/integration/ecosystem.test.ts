import { Test, type TestingModule } from '@nestjs/testing';
import { CreateCustomerSchema } from '@crm/contracts';
import type { PrismaClient } from '@crm/db';
import { newId } from '@crm/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { requestContext } from '../../src/core/context/request-context';
import { CoreModule } from '../../src/core/core.module';
import { TenantDb } from '../../src/core/db/tenant-db';
import { AppError } from '../../src/core/errors/app-error';
import { AccessAdminService } from '../../src/modules/access/access-admin.service';
import { AccessService } from '../../src/modules/access/access.service';
import { CustomersService } from '../../src/modules/customers/customers.service';
import { EcosystemModule } from '../../src/modules/ecosystem/ecosystem.module';
import { EcosystemService } from '../../src/modules/ecosystem/ecosystem.service';
import { PlatformEventReceiver } from '../../src/modules/platform/events/platform-event-receiver';
import {
  GLOBAL_IDENTITY_SERVICE,
  PRODUCT_GATEWAY,
  SHARING_POLICY_SERVICE,
  SubjectLinkConflict,
  type GlobalIdentityService,
  type ProductGateway,
  type SharingPolicyService,
  type SubjectKindPort,
} from '../../src/modules/platform/ports';
import { ensurePipeline } from '../../src/modules/sales/pipeline-defaults';
import { adminClient, seedOrganization, useTestEnv } from './helpers';

const codeOf = async (p: Promise<unknown>): Promise<string | undefined> => {
  try {
    await p;
    return undefined;
  } catch (e) {
    return e instanceof AppError ? e.code : String(e);
  }
};

/** Plataforma y productos en memoria (las formas son las conceptuales de los puertos). */
const platform = {
  subjects: new Map<string, { org: string; kind: SubjectKindPort; crm: Set<string> }>(),
  /** `${org}:${purpose}` → campos permitidos. Sin entrada: denegado. */
  policies: new Map<string, string[]>(),
  handoffs: new Map<string, { target: string; payload: unknown }>(),
};

const identity: GlobalIdentityService = {
  enabled: true,
  search: () =>
    Promise.resolve([
      { subjectId: 's_clinic', kind: 'person', displayName: 'Paciente', products: ['clinic'] },
      { subjectId: 's_mixed', kind: 'person', displayName: 'Mixto', products: ['desk', 'clinic'] },
      { subjectId: 's_org', kind: 'organization', displayName: 'Empresa', products: ['commerce'] },
    ]),
  create: (org, kind) => {
    const id = `s_${newId()}`;
    platform.subjects.set(id, { org, kind, crm: new Set() });
    return Promise.resolve(id);
  },
  link: (org, { subjectId, localEntityId }) => {
    const s = platform.subjects.get(subjectId);
    if (!s || s.org !== org) return Promise.reject(new Error('subject not found'));
    if (s.crm.size > 0 && !s.crm.has(localEntityId))
      return Promise.reject(new SubjectLinkConflict(subjectId));
    s.crm.add(localEntityId);
    return Promise.resolve();
  },
  unlink: (_org, { subjectId, localEntityId }) => {
    platform.subjects.get(subjectId)?.crm.delete(localEntityId);
    return Promise.resolve();
  },
  resolve: (org, subjectId) => {
    const s = platform.subjects.get(subjectId);
    return Promise.resolve(s && s.org === org ? { subjectId, kind: s.kind } : null);
  },
};

const policies: SharingPolicyService = {
  decide: ({ platformOrgId, purpose }) => {
    const fields = platform.policies.get(`${platformOrgId}:${purpose}`);
    return Promise.resolve(
      fields
        ? { allowed: true, ref: `pol_${purpose}`, fields }
        : { allowed: false, reason: 'none' },
    );
  },
};

const products: ProductGateway = {
  enabled: true,
  deskSupport: () =>
    Promise.resolve({
      openTickets: 3,
      criticalTickets: 1,
      tickets: [
        {
          id: 'T1',
          subject: 'Caída',
          status: 'open',
          priority: 'critical',
          updatedAt: '2026-12-30T10:00:00Z',
        },
      ],
    }),
  commercePurchases: () =>
    Promise.resolve({
      currency: 'ARS',
      periods: [{ period: '2026-Q4', total: '100.00', orders: 1 }],
    }),
  commerceHandoff: (_org, payload) => {
    platform.handoffs.set(payload.idempotencyKey, { target: 'commerce', payload });
    return Promise.resolve({ orderId: `ord_${payload.idempotencyKey}`, number: 'PED-0001' });
  },
  projectsHandoff: (_org, payload) => {
    platform.handoffs.set(payload.idempotencyKey, { target: 'projects', payload });
    return Promise.resolve({ projectId: `prj_${payload.idempotencyKey}`, name: 'Proyecto' });
  },
};

/**
 * Riesgo muy alto (E17, D06/DP11): datos que cruzan productos.
 * - Los vínculos y las proyecciones no cruzan organizaciones (RLS) y son únicos por cliente y sujeto.
 * - Sin política no fluye nada; con política, sólo sus campos.
 * - Clinic nunca aparece como candidato ni se acepta como origen.
 * - Desvincular o revocar la política borra lo recibido.
 * - La creación dirigida exige ganada, edición y política, y no duplica.
 */
describe('Ecosistema (E17)', () => {
  let admin: PrismaClient;
  let moduleRef: TestingModule;
  let access: AccessService;

  type Org = { id: string; platformOrgId: string; ana: string; gerente: string; reader: string };
  let a: Org;
  let b: Org;

  const as = <T>(org: Org, memberId: string, fn: () => Promise<T>): Promise<T> =>
    requestContext.run(
      {
        requestId: 't',
        organizationId: org.id,
        platformOrgId: org.platformOrgId,
        memberId,
        actorType: 'member',
        actorId: memberId,
      },
      async () => {
        access.invalidate();
        await access.prepare();
        return fn();
      },
    );
  const eco = () => moduleRef.get(EcosystemService);
  const customer = (org: Org, memberId: string, firstName: string) =>
    as(org, memberId, () =>
      moduleRef
        .get(CustomersService)
        .create(CreateCustomerSchema.parse({ kind: 'person', firstName })),
    );
  const subject = (org: Org, kind: SubjectKindPort = 'person') => {
    const id = `s_${newId()}`;
    platform.subjects.set(id, { org: org.platformOrgId, kind, crm: new Set() });
    return id;
  };
  const event = (org: Org, type: string, data: Record<string, unknown>) =>
    requestContext.run({ requestId: 'job', actorType: 'platform' }, () =>
      moduleRef.get(PlatformEventReceiver).handle({
        id: `evt_${newId()}`,
        type,
        specVersion: '1',
        occurredAt: new Date().toISOString(),
        organizationId: org.platformOrgId,
        data,
      }),
    );

  const seed = async (label: string): Promise<Org> => {
    const { orgId: id } = await seedOrganization(admin, label);
    const ref = await admin.organizationRef.findUniqueOrThrow({ where: { id } });
    await moduleRef.get(TenantDb).run(
      async (tx) => {
        await moduleRef.get(AccessAdminService).ensureTemplates(tx);
        await ensurePipeline(tx);
      },
      { organizationId: id },
    );
    const roles = Object.fromEntries(
      (await admin.role.findMany({ where: { organizationId: id } })).map((r) => [r.key, r.id]),
    );
    const member = async (name: string, role: string) => {
      const m = newId();
      await admin.member.create({
        data: {
          id: m,
          organizationId: id,
          platformUserId: `usr_${name}_${m}`,
          displayName: name,
          email: `${name}-${m.slice(-6)}@empresa.test`,
          status: 'active',
          roleId: roles[role]!,
          syncedAt: new Date(),
        },
      });
      return m;
    };
    return {
      id,
      platformOrgId: ref.platformOrgId,
      ana: await member('Ana', 'seller'),
      gerente: await member('Gerente', 'management'),
      reader: await member('Lector', 'read_only'),
    };
  };

  beforeAll(async () => {
    useTestEnv();
    admin = adminClient();
    moduleRef = await Test.createTestingModule({ imports: [CoreModule, EcosystemModule] })
      .overrideProvider(GLOBAL_IDENTITY_SERVICE)
      .useValue(identity)
      .overrideProvider(SHARING_POLICY_SERVICE)
      .useValue(policies)
      .overrideProvider(PRODUCT_GATEWAY)
      .useValue(products)
      .compile();
    await moduleRef.init();
    access = moduleRef.get(AccessService);
  });

  beforeEach(async () => {
    platform.policies.clear();
    platform.handoffs.clear();
    a = await seed('eco_a');
    b = await seed('eco_b');
  });

  afterAll(async () => {
    await moduleRef?.close();
    await admin?.$disconnect();
  });

  it('vincula sin cruzar organizaciones, sin duplicados y sin mostrar Clinic', async () => {
    // De la vendedora: lo ve, pero no tiene `identity.link`.
    const pedro = await customer(a, a.ana, 'Pedro');
    const otro = await customer(a, a.gerente, 'Otro');
    const ajeno = await customer(b, b.gerente, 'Ajeno');
    const s1 = subject(a);

    // Candidatos: sólo personas, sin Clinic (ni el sujeto que sólo existe allí ni el producto).
    const found = await as(a, a.gerente, () => eco().candidates(pedro.id, 'pe'));
    expect(found.items).toEqual([
      { subjectId: 's_mixed', kind: 'person', displayName: 'Mixto', products: ['desk'] },
    ]);

    // La vendedora no tiene `identity.link`; el lector no puede ni desvincular.
    expect(await codeOf(as(a, a.ana, () => eco().link(pedro.id, s1)))).toBe('forbidden');
    const linked = await as(a, a.gerente, () => eco().link(pedro.id, s1));
    expect(linked.link?.subjectId).toBe(s1);
    expect(platform.subjects.get(s1)?.crm.has(pedro.id)).toBe(true);
    expect(await codeOf(as(a, a.reader, () => eco().unlink(pedro.id)))).toBe('forbidden');

    // Un sujeto, un cliente; un cliente, un sujeto.
    expect(await codeOf(as(a, a.gerente, () => eco().link(otro.id, s1)))).toBe(
      'identity_link_conflict',
    );
    expect(await codeOf(as(a, a.gerente, () => eco().link(pedro.id, subject(a))))).toBe(
      'identity_link_conflict',
    );
    // El sujeto de otra organización no existe para B, y B no ve el vínculo de A.
    expect(await codeOf(as(b, b.gerente, () => eco().link(ajeno.id, s1)))).toBe(
      'validation_failed',
    );
    await as(b, b.gerente, () =>
      moduleRef.get(TenantDb).run(async (tx) => {
        expect(await tx.identityLink.count()).toBe(0);
      }),
    );
    // Tipo distinto: una persona no se vincula con una organización.
    expect(
      await codeOf(as(a, a.gerente, () => eco().link(otro.id, subject(a, 'organization')))),
    ).toBe('validation_failed');
  });

  it('sin política no fluye nada y con política sólo sus campos', async () => {
    const pedro = await customer(a, a.ana, 'Pedro');
    const s1 = subject(a);
    await as(a, a.gerente, () => eco().link(pedro.id, s1));

    expect(await as(a, a.ana, () => eco().support(pedro.id))).toEqual({
      available: false,
      reason: 'not_shared',
    });
    platform.policies.set(`${a.platformOrgId}:support_summary`, ['openTickets']);
    expect(await as(a, a.ana, () => eco().support(pedro.id))).toEqual({
      available: true,
      openTickets: 3,
      criticalTickets: 0,
      tickets: [],
    });
    // La política de A no vale para B.
    const ajeno = await customer(b, b.gerente, 'Ajeno');
    await as(b, b.gerente, () => eco().link(ajeno.id, subject(b)));
    expect(await as(b, b.gerente, () => eco().support(ajeno.id))).toEqual({
      available: false,
      reason: 'not_shared',
    });
    // Sin el permiso del CRM, aunque haya política.
    expect(await codeOf(as(a, a.reader, () => eco().support(pedro.id)))).toBe('forbidden');
  });

  it('las señales de Desk se guardan con la política, nunca desde Clinic, y se borran al revocar o desvincular', async () => {
    const pedro = await customer(a, a.gerente, 'Pedro');
    const s1 = subject(a);
    await as(a, a.gerente, () => eco().link(pedro.id, s1));
    const signal = (source: string, critical: number, updatedAt: string) =>
      event(a, 'desk.support_summary.changed', {
        source,
        subjectId: s1,
        openTickets: 2,
        criticalTickets: critical,
        updatedAt,
      });
    const projections = () =>
      admin.sharedProjection.findMany({ where: { organizationId: a.id, partyId: pedro.id } });

    expect(await signal('desk', 1, '2026-12-30T10:00:00Z')).toBe('ignored'); // sin política
    platform.policies.set(`${a.platformOrgId}:support_summary`, ['openTickets', 'criticalTickets']);
    expect(await signal('clinic', 1, '2026-12-30T10:00:00Z')).toBe('ignored');
    expect(await projections()).toHaveLength(0);

    expect(await signal('desk', 1, '2026-12-30T10:00:00Z')).toBe('processed');
    expect(await signal('desk', 0, '2026-12-30T09:00:00Z')).toBe('ignored'); // más vieja
    const [p] = await projections();
    expect(p?.payload).toEqual({ openTickets: 2, criticalTickets: 1 });
    const view = await as(a, a.gerente, () => eco().customer(pedro.id));
    expect(view.support?.criticalTickets).toBe(1);

    // Revocar la política borra lo recibido.
    platform.policies.delete(`${a.platformOrgId}:support_summary`);
    expect(await event(a, 'sharing_policy.changed', {})).toBe('processed');
    expect(await projections()).toHaveLength(0);

    // Desvincular también, y queda en la auditoría.
    platform.policies.set(`${a.platformOrgId}:support_summary`, ['openTickets', 'criticalTickets']);
    await signal('desk', 1, '2026-12-30T11:00:00Z');
    expect(await projections()).toHaveLength(1);
    // Sólo el administrador desvincula en las plantillas: se le da el permiso al gerente.
    const adminRole = await admin.role.findFirstOrThrow({
      where: { organizationId: a.id, key: 'crm_admin' },
    });
    await admin.member.update({ where: { id: a.gerente }, data: { roleId: adminRole.id } });
    await as(a, a.gerente, () => eco().unlink(pedro.id));
    expect(await projections()).toHaveLength(0);
    expect(platform.subjects.get(s1)?.crm.size).toBe(0);
    const audit = await admin.auditLog.findMany({
      where: {
        organizationId: a.id,
        entityId: pedro.id,
        action: { startsWith: 'party.identity_' },
      },
      orderBy: { occurredAt: 'asc' },
    });
    expect(audit.map((x) => x.action)).toEqual([
      'party.identity_linked',
      'party.identity_unlinked',
    ]);
  });

  it('la creación dirigida exige ganada, edición y política, y no se repite', async () => {
    const pedro = await customer(a, a.ana, 'Pedro');
    const stage = await admin.pipelineStage.findFirstOrThrow({
      where: { organizationId: a.id, category: 'won' },
    });
    const opportunity = async (status: 'open' | 'won') => {
      const id = newId();
      await admin.opportunity.create({
        data: {
          id,
          organizationId: a.id,
          name: 'Implementación',
          nameKey: 'implementacion',
          partyId: pedro.id,
          pipelineId: stage.pipelineId,
          stageId: stage.id,
          status,
          stageEnteredAt: new Date(),
          ownerId: a.ana,
          ...(status === 'won' ? { closedAt: new Date() } : {}),
        },
      });
      return id;
    };
    const open = await opportunity('open');
    const won = await opportunity('won');

    platform.policies.set(`${a.platformOrgId}:customer_handoff`, ['name', 'email']);
    expect(await codeOf(as(a, a.ana, () => eco().handoff(open, 'commerce')))).toBe(
      'validation_failed',
    );
    expect(await codeOf(as(a, a.ana, () => eco().handoff(won, 'projects')))).toBe(
      'sharing_not_allowed',
    );
    expect(await codeOf(as(a, a.reader, () => eco().handoff(won, 'commerce')))).toBe('forbidden');

    // Commerce necesita el sujeto: se crea y el cliente queda vinculado (created_from).
    const result = await as(a, a.ana, () => eco().handoff(won, 'commerce'));
    expect(result.items.find((h) => h.target === 'commerce')?.reference?.label).toBe('PED-0001');
    const link = await admin.identityLink.findFirstOrThrow({
      where: { organizationId: a.id, partyId: pedro.id, status: 'active' },
    });
    expect(link.linkMethod).toBe('created_from');
    // Sólo los campos de la política.
    const [sent] = [...platform.handoffs.values()];
    expect(sent?.payload).toMatchObject({ subjectId: link.globalSubjectId, lines: [] });
    expect(Object.keys((sent?.payload as { customer: object }).customer).sort()).toEqual([
      'email',
      'name',
    ]);

    expect(await codeOf(as(a, a.ana, () => eco().handoff(won, 'commerce')))).toBe('handoff_exists');
    expect(platform.handoffs.size).toBe(1);
  });
});
