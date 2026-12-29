import { Test, type TestingModule } from '@nestjs/testing';
import { ErrorCode, type ApiScope } from '@crm/contracts';
import type { DomainEvent, PrismaClient } from '@crm/db';
import { newId } from '@crm/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { requestContext } from '../../src/core/context/request-context';
import { CoreModule } from '../../src/core/core.module';
import { TenantDb } from '../../src/core/db/tenant-db';
import { AppError } from '../../src/core/errors/app-error';
import { AccessAdminService } from '../../src/modules/access/access-admin.service';
import { AccessService } from '../../src/modules/access/access.service';
import { CustomersModule } from '../../src/modules/customers/customers.module';
import { CustomersService } from '../../src/modules/customers/customers.service';
import { ApiClientAuth } from '../../src/modules/integrations/api-client-auth';
import { ApiClientsService } from '../../src/modules/integrations/api-clients.service';
import { apiRouteAllowed } from '../../src/modules/integrations/api-scopes';
import { IntegrationsModule } from '../../src/modules/integrations/integrations.module';
import {
  assertWebhookUrl,
  isPrivateAddress,
  UnsafeUrlError,
} from '../../src/modules/integrations/safe-http';
import { signWebhook, WebhookDispatcher } from '../../src/modules/integrations/webhook-dispatcher';
import { adminClient, seedOrganization, useTestEnv } from './helpers';

const FULL = { plan: 'scale', features: ['crm.api', 'crm.webhooks'], limits: {} };

const codeOf = async (p: Promise<unknown>): Promise<string | undefined> => {
  try {
    await p;
    return undefined;
  } catch (e) {
    return e instanceof AppError ? e.code : String(e);
  }
};

/**
 * Riesgo muy alto (E14):
 * - un cliente de API no entra a otra organización ni sigue entrando revocado o sin plan;
 * - los límites cortan;
 * - los alcances filtran rutas;
 * - un webhook no revela registros que el rol del cliente no ve;
 * - la URL de un webhook no apunta a la red interna.
 */
describe('API pública y webhooks (E14)', () => {
  let admin: PrismaClient;
  let moduleRef: TestingModule;
  let access: AccessService;

  const as = <T>(organizationId: string, memberId: string, fn: () => Promise<T>): Promise<T> =>
    requestContext.run(
      { requestId: 't', organizationId, memberId, actorType: 'member', actorId: memberId },
      async () => {
        access.invalidate();
        await access.prepare();
        return fn();
      },
    );

  const authAs = (organizationId: string, clientId: string) =>
    requestContext.run({ requestId: 't', actorType: 'member' }, async () => {
      await moduleRef.get(ApiClientAuth).authenticate(organizationId, 'org_x', clientId);
      return requestContext.require();
    });

  const seed = async (label: string, entitlements: object = FULL) => {
    const { orgId, memberId: boss } = await seedOrganization(admin, label);
    await moduleRef
      .get(TenantDb)
      .run((tx) => moduleRef.get(AccessAdminService).ensureTemplates(tx), {
        organizationId: orgId,
      });
    await admin.organizationRef.update({ where: { id: orgId }, data: { entitlements } });
    const roles = Object.fromEntries(
      (await admin.role.findMany({ where: { organizationId: orgId } })).map((r) => [r.key, r.id]),
    );
    await admin.member.update({ where: { id: boss }, data: { roleId: roles.crm_admin! } });
    const client = (clientId: string, role: string, scopes: ApiScope[]) =>
      as(orgId, boss, () =>
        moduleRef
          .get(ApiClientsService)
          .create({ name: clientId, clientId, roleId: roles[role]!, scopes }),
      );
    return { orgId, boss, roles, client };
  };

  beforeAll(async () => {
    useTestEnv();
    admin = adminClient();
    moduleRef = await Test.createTestingModule({
      imports: [CoreModule, CustomersModule, IntegrationsModule],
    }).compile();
    await moduleRef.init();
    access = moduleRef.get(AccessService);
  });

  afterAll(async () => {
    await moduleRef?.close();
    await admin?.$disconnect();
  });

  it('el cliente sólo entra a su organización, activo y con plan', async () => {
    const a = await seed('api-a');
    const b = await seed('api-b');
    const tag = newId().slice(-8);
    const created = await a.client(`acme-${tag}`, 'crm_admin', ['customers.read']);

    const ctx = await authAs(a.orgId, `acme-${tag}`);
    expect(ctx.actorType).toBe('api');
    expect(ctx.apiClient).toEqual({ id: created.id, scopes: ['customers.read'] });
    // La cuenta técnica carga sus permisos aunque no sea un miembro "activo".
    const loaded = await moduleRef
      .get(TenantDb)
      .run((tx) => access.load(tx, ctx.memberId!), { organizationId: a.orgId });
    expect(loaded.permissions['customers.view'].scope).toBe('org');

    // Otra organización no lo encuentra (RLS).
    expect(await codeOf(authAs(b.orgId, `acme-${tag}`))).toBe(ErrorCode.crmAccessRequired);

    // No aparece entre los miembros de la organización.
    const members = await as(a.orgId, a.boss, () =>
      moduleRef.get(AccessAdminService).listMembers({ limit: 100 }),
    );
    expect(members.items.some((m) => m.id === ctx.memberId)).toBe(false);

    // Sin la función en el plan.
    await admin.organizationRef.update({
      where: { id: a.orgId },
      data: { entitlements: { plan: 'free', features: [], limits: {} } },
    });
    moduleRef.get(ApiClientAuth).invalidate(a.orgId, `acme-${tag}`);
    expect(await codeOf(authAs(a.orgId, `acme-${tag}`))).toBe(ErrorCode.featureNotAvailable);

    // Revocado.
    await admin.organizationRef.update({ where: { id: a.orgId }, data: { entitlements: FULL } });
    await as(a.orgId, a.boss, () => moduleRef.get(ApiClientsService).revoke(created.id));
    expect(await codeOf(authAs(a.orgId, `acme-${tag}`))).toBe(ErrorCode.crmAccessRequired);
  });

  it('la cuota diaria corta con 429', async () => {
    const o = await seed('api-quota', { ...FULL, limits: { 'crm.api_requests_day': 3 } });
    const id = `quota-${newId().slice(-8)}`;
    await o.client(id, 'crm_admin', ['customers.read']);
    for (let i = 0; i < 3; i++) await authAs(o.orgId, id);
    expect(await codeOf(authAs(o.orgId, id))).toBe(ErrorCode.rateLimited);
  });

  it('la ráfaga por minuto corta con 429', async () => {
    const o = await seed('api-burst');
    const id = `burst-${newId().slice(-8)}`;
    await o.client(id, 'crm_admin', ['customers.read']);
    let rejected = 0;
    for (let i = 0; i < 125; i++) {
      if ((await codeOf(authAs(o.orgId, id))) === ErrorCode.rateLimited) rejected++;
    }
    expect(rejected).toBeGreaterThan(0);
  });

  it('los alcances filtran las rutas', () => {
    const view = { anyOf: ['customers.view' as const] };
    const r = (
      rule: Parameters<typeof apiRouteAllowed>[0]['rule'],
      method: string,
      scopes: string[],
      mark?: 'read' | 'read-action',
    ) => apiRouteAllowed({ rule, method, scopes, mark });
    expect(r(view, 'GET', ['customers.read'])).toBe(true);
    expect(r(view, 'GET', ['leads.write'])).toBe(false);
    expect(r({ anyOf: ['customers.create'] }, 'POST', ['customers.read'])).toBe(false);
    expect(r({ anyOf: ['customers.create'] }, 'POST', ['customers.write'])).toBe(true);
    expect(r(view, 'POST', ['customers.read'], 'read-action')).toBe(true);
    expect(r({ anyOf: ['customers.export'] }, 'POST', ['customers.write'])).toBe(false);
    expect(r({ anyOf: ['settings.integrations.manage'] }, 'GET', ['customers.write'])).toBe(false);
    expect(r('any-member', 'GET', ['customers.read'])).toBe(false);
    expect(r('any-member', 'GET', ['customers.read'], 'read')).toBe(true);
  });

  it('un webhook sólo avisa de lo que el rol del cliente ve', async () => {
    const o = await seed('webhooks');
    const ana = newId();
    await admin.member.create({
      data: {
        id: ana,
        organizationId: o.orgId,
        platformUserId: `usr_ana_${ana}`,
        displayName: 'Ana',
        email: 'ana@example.test',
        status: 'active',
        roleId: o.roles.seller!,
        syncedAt: new Date(),
      },
    });
    const tag = newId().slice(-8);
    const all = await o.client(`all-${tag}`, 'crm_admin', ['customers.read']);
    const own = await o.client(`own-${tag}`, 'seller', ['customers.read']);
    const noScope = await o.client(`noscope-${tag}`, 'crm_admin', ['leads.read']);
    const subs: Record<string, string> = {};
    for (const c of [all, own, noScope]) {
      subs[c.id] = newId();
      await admin.webhookSubscription.create({
        data: {
          id: subs[c.id]!,
          organizationId: o.orgId,
          apiClientId: c.id,
          url: 'https://hooks.example.com/x',
          events: ['customer.created', 'customer.deleted'],
          secretCiphertext: 'x',
          secretHint: 'x',
          createdBy: o.boss,
        },
      });
    }
    const party = await as(o.orgId, ana, () =>
      moduleRef.get(CustomersService, { strict: false }).create({
        kind: 'company',
        name: 'Cliente de Ana SA',
      }),
    );
    const event = (eventType: string): DomainEvent =>
      ({
        id: newId(),
        organizationId: o.orgId,
        eventType,
        entityType: 'party',
        entityId: party.id,
        payload: { fields: ['name'] },
        schemaVersion: 1,
        occurredAt: new Date(),
      }) as unknown as DomainEvent;
    const fan = (e: DomainEvent) =>
      moduleRef
        .get(TenantDb)
        .run((tx) => moduleRef.get(WebhookDispatcher).fanOut(e, tx), { organizationId: o.orgId });
    const receivers = async (eventId: string) =>
      (await admin.webhookDelivery.findMany({ where: { eventId } })).map((d) => d.subscriptionId);

    const created = event('party.created');
    await fan(created);
    expect(await receivers(created.id)).toEqual([subs[all.id]]);
    const delivery = await admin.webhookDelivery.findFirstOrThrow({
      where: { eventId: created.id },
    });
    expect(delivery.payload).toMatchObject({
      type: 'customer.created',
      apiVersion: 'v1',
      data: { object: 'customer', id: party.id, fields: ['name'] },
    });
    // Repetir el evento no duplica entregas.
    await fan(created);
    expect(await receivers(created.id)).toHaveLength(1);

    // Un vendedor (alcance propio) tampoco recibe la eliminación.
    const deleted = event('party.deleted');
    await fan(deleted);
    expect(await receivers(deleted.id)).toEqual([subs[all.id]]);

    // Sin la función de webhooks en el plan, no hay entregas.
    await admin.organizationRef.update({
      where: { id: o.orgId },
      data: { entitlements: { ...FULL, features: ['crm.api'] } },
    });
    const later = event('party.created');
    await fan(later);
    expect(await receivers(later.id)).toEqual([]);
  });

  it('firma y protección contra direcciones internas', () => {
    expect(signWebhook('whsec_test', 1700000000, '{"a":1}')).toMatch(
      /^t=1700000000,v1=[0-9a-f]{64}$/,
    );
    expect(signWebhook('whsec_test', 1700000000, '{"a":1}')).not.toBe(
      signWebhook('whsec_other', 1700000000, '{"a":1}'),
    );

    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '172.16.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '::1',
      'fc00::1',
      'fe80::1',
      '::ffff:127.0.0.1',
      '0.0.0.0',
      '100.64.0.1',
    ]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    expect(isPrivateAddress('8.8.8.8')).toBe(false);
    expect(isPrivateAddress('2606:4700:4700::1111')).toBe(false);

    const bad = (url: string, allowPrivate = false) => {
      try {
        assertWebhookUrl(url, allowPrivate);
        return null;
      } catch (e) {
        return e instanceof UnsafeUrlError ? e.message : 'other';
      }
    };
    expect(bad('http://hooks.example.com')).toBe('https_required');
    expect(bad('https://user:pw@hooks.example.com')).toBe('credentials_in_url');
    expect(bad('https://localhost/x')).not.toBeNull();
    expect(bad('https://169.254.169.254/latest')).not.toBeNull();
    expect(bad('https://[::1]/x')).not.toBeNull();
    expect(bad('https://hooks.example.com/x')).toBeNull();
    expect(bad('http://localhost:4000/x', true)).toBeNull();
  });
});
