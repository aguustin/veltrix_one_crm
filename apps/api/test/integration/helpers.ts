import 'reflect-metadata';
import { Test, type TestingModule } from '@nestjs/testing';
import { createPrismaClient, type PrismaClient } from '@crm/db';
import { newId } from '@crm/shared';
import { inject } from 'vitest';
import { CoreModule } from '../../src/core/core.module';
import { AuditModule } from '../../src/modules/audit/audit.module';

/** Variables mínimas para levantar módulos de Nest contra los contenedores de prueba. */
export function useTestEnv(): void {
  Object.assign(process.env, {
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    DATABASE_URL: inject('databaseUrl'),
    REDIS_URL: inject('redisUrl'),
    PLATFORM_ADAPTER: 'dev',
    OIDC_ISSUER: 'http://localhost:4999',
    OIDC_AUDIENCE: 'veltrix-crm',
    PLATFORM_DIRECTORY_URL: 'http://localhost:4999/directory',
    PLATFORM_API_KEY: 'test-api-key',
    PLATFORM_EVENTS_SECRET: 'test-events-secret-0123456789',
  });
}

export async function createCoreTestingModule(
  extra: { providers?: unknown[] } = {},
): Promise<TestingModule> {
  useTestEnv();
  const moduleRef = await Test.createTestingModule({
    imports: [CoreModule, AuditModule],
    providers: (extra.providers ?? []) as never[],
  }).compile();
  await moduleRef.init();
  return moduleRef;
}

/** Cliente con el rol dueño del esquema (sólo para preparar datos y verificar desde afuera). */
export function adminClient(): PrismaClient {
  return createPrismaClient({ url: inject('adminDatabaseUrl') });
}

/** Crea una organización aprovisionada y un miembro, como lo haría la sincronización. */
export async function seedOrganization(
  admin: PrismaClient,
  label: string,
): Promise<{ orgId: string; memberId: string }> {
  const orgId = newId();
  const memberId = newId();
  const now = new Date();
  await admin.organizationRef.create({
    data: {
      id: orgId,
      platformOrgId: `org_${label}_${orgId.slice(-6)}`,
      name: label,
      status: 'active',
      syncedAt: now,
      provisionedAt: now,
    },
  });
  await admin.orgSettings.create({
    data: { organizationId: orgId, defaultLocale: 'es', timezone: 'UTC' },
  });
  await admin.member.create({
    data: {
      id: memberId,
      organizationId: orgId,
      platformUserId: `usr_${label}`,
      displayName: label,
      email: `${label}@example.test`,
      status: 'active',
      syncedAt: now,
    },
  });
  await admin.userPreference.create({ data: { memberId, organizationId: orgId } });
  await admin.listValue.create({
    data: {
      id: newId(),
      organizationId: orgId,
      listKey: 'source',
      key: 'web',
      label: { es: 'Web' },
    },
  });
  return { orgId, memberId };
}
