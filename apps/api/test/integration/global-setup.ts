import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
    adminDatabaseUrl: string;
    redisUrl: string;
  }
}

const ROOT = resolve(__dirname, '../../../..');

/**
 * Infraestructura efímera para las pruebas de integración: PostgreSQL 16 con los mismos roles que
 * docker/postgres/init y las migraciones reales (incluye RLS), y Redis 7.
 */
export default async function setup(project: TestProject) {
  const [pg, redis]: [StartedPostgreSqlContainer, StartedRedisContainer] = await Promise.all([
    new PostgreSqlContainer('postgres:16-alpine')
      .withDatabase('crm')
      .withUsername('postgres')
      .withPassword('postgres')
      .withCopyFilesToContainer([
        {
          source: resolve(ROOT, 'docker/postgres/init/01-roles.sql'),
          target: '/docker-entrypoint-initdb.d/01-roles.sql',
        },
      ])
      .start(),
    new RedisContainer('redis:7-alpine').start(),
  ]);

  const host = pg.getHost();
  const port = pg.getPort();
  const adminDatabaseUrl = `postgresql://postgres:postgres@${host}:${port}/crm`;
  const databaseUrl = `postgresql://crm_app_user:crm_app_dev@${host}:${port}/crm`;

  execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
    cwd: resolve(ROOT, 'packages/db'),
    env: { ...process.env, DATABASE_URL: adminDatabaseUrl },
    stdio: 'pipe',
    shell: process.platform === 'win32',
  });

  project.provide('databaseUrl', databaseUrl);
  project.provide('adminDatabaseUrl', adminDatabaseUrl);
  project.provide('redisUrl', redis.getConnectionUrl());

  return async () => {
    await Promise.all([pg.stop(), redis.stop()]);
  };
}
