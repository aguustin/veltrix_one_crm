import { spawn, type ChildProcess } from 'node:child_process';
import { resolve } from 'node:path';
import { Test, type TestingModule } from '@nestjs/testing';
import type { PrismaClient } from '@crm/db';
import { newId } from '@crm/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CoreModule } from '../../src/core/core.module';
import { SystemDb } from '../../src/core/db/system-db';
import { AuditModule } from '../../src/modules/audit/audit.module';
import { DevPlatformClient } from '../../src/modules/platform/adapters/dev/dev-platform.client';
import { PlatformEventReceiver } from '../../src/modules/platform/events/platform-event-receiver';
import { OidcIdentityProvider } from '../../src/modules/platform/identity/oidc-identity-provider';
import { MemberSyncService } from '../../src/modules/platform/members/member-sync.service';
import { PlatformModule } from '../../src/modules/platform/platform.module';
import {
  EntitlementsExpectation,
  MembersPageExpectation,
  PlatformMemberExpectation,
  PlatformOrganizationExpectation,
} from '../contract/platform-expectations';
import { adminClient, useTestEnv } from './helpers';

const ROOT = resolve(__dirname, '../../../..');
const PORT = 4105;
const ISSUER = `http://localhost:${PORT}`;
const API_KEY = 'contract-test-key';

async function waitFor(url: string, timeoutMs = 20_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      /* todavía no */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timeout esperando ${url}`);
}

const admin = (action: string, body: object) =>
  fetch(`${ISSUER}/admin/api/${action}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': API_KEY },
    body: JSON.stringify(body),
  });

const event = (type: string, organizationId: string, userId?: string) => ({
  id: `evt_${newId()}`,
  type,
  specVersion: '1',
  occurredAt: new Date().toISOString(),
  organizationId,
  ...(userId ? { userId } : {}),
  data: {},
});

describe('plataforma simulada: contrato del puerto y ciclo de vida del tenant', () => {
  let child: ChildProcess;
  let client: DevPlatformClient;

  beforeAll(async () => {
    child = spawn(process.execPath, [resolve(ROOT, 'tools/dev-platform/src/server.js')], {
      env: {
        ...process.env,
        DEV_PLATFORM_PORT: String(PORT),
        OIDC_ISSUER: ISSUER,
        PLATFORM_API_KEY: API_KEY,
        // Los eventos se inyectan directamente en el receptor; la entrega HTTP se prueba aparte.
        CRM_PLATFORM_EVENTS_URL: 'http://127.0.0.1:9/discard',
      },
      stdio: 'ignore',
    });
    await waitFor(`${ISSUER}/health`);
    client = new DevPlatformClient({ baseUrl: `${ISSUER}/directory`, apiKey: API_KEY });
  });

  afterAll(() => {
    child?.kill();
  });

  describe('contrato del directorio (C02–C04)', () => {
    it('organización, habilitaciones y miembros cumplen las expectativas del CRM', async () => {
      PlatformOrganizationExpectation.parse(await client.getOrganization('org_acme'));
      EntitlementsExpectation.parse(await client.getEntitlements('org_acme'));
      MembersPageExpectation.parse(await client.listMembers('org_acme'));
      PlatformMemberExpectation.parse(await client.getMember('org_acme', 'usr_ana'));
    });

    it('lo inexistente es null, no un error', async () => {
      expect(await client.getOrganization('org_missing')).toBeNull();
      expect(await client.getMember('org_acme', 'usr_dan')).toBeNull();
      expect(await client.listMembers('org_missing')).toBeNull();
      expect((await client.getEntitlements('org_initech')).enabled).toBe(false);
    });

    it('credenciales inválidas → platform_unavailable (no se filtra el detalle)', async () => {
      const bad = new DevPlatformClient({ baseUrl: `${ISSUER}/directory`, apiKey: 'wrong' });
      await expect(bad.getOrganization('org_acme')).rejects.toMatchObject({
        code: 'platform_unavailable',
      });
    });
  });

  describe('identidad (C01)', () => {
    it('el verificador OIDC acepta el token del emisor y mapea los claims conceptuales', async () => {
      const { login } = (await import(resolve(ROOT, 'tools/dev-platform/scripts/login.mjs'))) as {
        login: (
          u: string,
          o: string,
          opts: { issuer: string },
        ) => Promise<{ access_token: string }>;
      };
      const tokens = await login('usr_ana', 'org_globex', { issuer: ISSUER });
      const idp = new OidcIdentityProvider({ issuer: ISSUER, audience: 'veltrix-crm' });
      const identity = await idp.verifyAccessToken(tokens.access_token);
      expect(identity).toMatchObject({
        subject: 'usr_ana',
        platformOrgId: 'org_globex',
        productAccess: true,
        platformRoles: ['member'],
      });

      const [h, p] = tokens.access_token.split('.');
      await expect(idp.verifyAccessToken(`${h}.${p}.invalidsignature`)).rejects.toMatchObject({
        code: 'invalid_token',
      });
      const wrongAudience = new OidcIdentityProvider({ issuer: ISSUER, audience: 'veltrix-desk' });
      await expect(wrongAudience.verifyAccessToken(tokens.access_token)).rejects.toMatchObject({
        code: 'invalid_token',
      });
    });
  });

  describe('ciclo de vida del tenant (§4) con eventos de plataforma', () => {
    let moduleRef: TestingModule;
    let db: PrismaClient;

    beforeAll(async () => {
      useTestEnv();
      Object.assign(process.env, {
        PLATFORM_DIRECTORY_URL: `${ISSUER}/directory`,
        PLATFORM_API_KEY: API_KEY,
        OIDC_ISSUER: ISSUER,
      });
      moduleRef = await Test.createTestingModule({
        imports: [CoreModule, AuditModule, PlatformModule],
      }).compile();
      db = adminClient();
    });

    afterAll(async () => {
      await moduleRef?.close();
      await db?.$disconnect();
    });

    it('product.enabled aprovisiona una sola vez aunque el evento llegue duplicado o en paralelo', async () => {
      const receiver = moduleRef.get(PlatformEventReceiver);
      expect(await moduleRef.get(SystemDb).resolveOrganization('org_initech')).toBeNull();

      // Antes de habilitar: el evento no crea espejo de una organización sin CRM.
      await receiver.handle(event('organization.updated', 'org_initech'));
      expect(await moduleRef.get(SystemDb).resolveOrganization('org_initech')).toBeNull();

      expect((await admin('crm-enable', { orgId: 'org_initech', plan: 'growth' })).ok).toBe(true);
      const enabled = event('product.enabled', 'org_initech');
      await Promise.all([
        receiver.handle(enabled),
        receiver.handle(enabled),
        receiver.handle(event('product.enabled', 'org_initech')),
      ]);

      const orgs = await db.organizationRef.findMany({
        where: { platformOrgId: 'org_initech' },
        include: { settings: true },
      });
      expect(orgs).toHaveLength(1);
      expect(orgs[0]).toMatchObject({ status: 'active', name: 'Initech Consultores' });
      expect(orgs[0]!.provisionedAt).not.toBeNull();
      expect(orgs[0]!.settings).toMatchObject({
        defaultLocale: 'es',
        timezone: 'America/Mexico_City',
      });
      const orgId = orgs[0]!.id;
      expect(
        await db.auditLog.count({
          where: { organizationId: orgId, action: 'organization.provisioned' },
        }),
      ).toBe(1);
      expect(
        await db.domainEvent.count({
          where: { organizationId: orgId, eventType: 'organization.provisioned' },
        }),
      ).toBe(1);

      // Sincronización inicial de miembros (la dispara el consumidor de organization.provisioned).
      await moduleRef.get(MemberSyncService).reconcile(orgId, 'org_initech');
      const members = await db.member.findMany({ where: { organizationId: orgId } });
      expect(members.map((m) => [m.platformUserId, m.status])).toEqual([['usr_dan', 'active']]);
    });

    it('suspensión y cambios de acceso se reflejan releyendo el estado actual (orden indiferente)', async () => {
      const receiver = moduleRef.get(PlatformEventReceiver);
      const orgId = (await moduleRef.get(SystemDb).resolveOrganization('org_initech'))!.id;

      await admin('org-suspend', { orgId: 'org_initech' });
      await admin('org-reactivate', { orgId: 'org_initech' });
      // Llega primero el evento viejo (suspended) después del nuevo: el estado final es el actual.
      await receiver.handle(event('organization.reactivated', 'org_initech'));
      await receiver.handle(event('organization.suspended', 'org_initech'));
      expect((await db.organizationRef.findUniqueOrThrow({ where: { id: orgId } })).status).toBe(
        'active',
      );

      await admin('access-revoke', { orgId: 'org_initech', userId: 'usr_dan' });
      await receiver.handle(event('product_access.revoked', 'org_initech', 'usr_dan'));
      expect((await db.member.findFirstOrThrow({ where: { organizationId: orgId } })).status).toBe(
        'no_crm_access',
      );

      await admin('membership-remove', { orgId: 'org_initech', userId: 'usr_dan' });
      await receiver.handle(event('membership.removed', 'org_initech', 'usr_dan'));
      const dan = await db.member.findFirstOrThrow({ where: { organizationId: orgId } });
      expect(dan.status).toBe('deactivated'); // se conserva el registro y su historia
    });

    it('los eventos de organizaciones sin CRM o de tipos desconocidos se ignoran', async () => {
      const receiver = moduleRef.get(PlatformEventReceiver);
      expect(await receiver.handle(event('membership.added', 'org_unknown', 'usr_x'))).toBe(
        'ignored',
      );
      expect(await receiver.handle(event('billing.invoice_paid', 'org_acme'))).toBe('ignored');
    });
  });
});
