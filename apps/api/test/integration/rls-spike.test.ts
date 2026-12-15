import type { TestingModule } from '@nestjs/testing';
import type { PrismaClient } from '@crm/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../src/core/db/prisma.service';
import { TenantDb } from '../../src/core/db/tenant-db';
import { adminClient, createCoreTestingModule, seedOrganization } from './helpers';

/**
 * Spike R03: costo de RLS + transacción por operación con Prisma, y corrección de SET LOCAL con
 * pool de conexiones bajo concurrencia. Los resultados se documentan en docs/arquitectura.md §7.
 */
const ITERATIONS = 300;

function stats(samples: number[]) {
  const s = [...samples].sort((x, y) => x - y);
  const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))]!;
  return { p50: +q(0.5).toFixed(2), p95: +q(0.95).toFixed(2), p99: +q(0.99).toFixed(2) };
}

async function measure(fn: () => Promise<unknown>): Promise<ReturnType<typeof stats>> {
  for (let i = 0; i < 20; i++) await fn(); // calentamiento
  const samples: number[] = [];
  for (let i = 0; i < ITERATIONS; i++) {
    const t = performance.now();
    await fn();
    samples.push(performance.now() - t);
  }
  return stats(samples);
}

describe('spike RLS + Prisma (R03)', () => {
  let admin: PrismaClient;
  let moduleRef: TestingModule;
  let orgs: { orgId: string; memberId: string }[];

  beforeAll(async () => {
    admin = adminClient();
    orgs = await Promise.all(
      ['s1', 's2', 's3', 's4'].map((l) => seedOrganization(admin, `spike-${l}`)),
    );
    moduleRef = await createCoreTestingModule();
  });

  afterAll(async () => {
    await moduleRef?.close();
    await admin?.$disconnect();
  });

  it('mide la sobrecarga de la transacción de tenant', async () => {
    const prisma = moduleRef.get(PrismaService).client;
    const tenantDb = moduleRef.get(TenantDb);
    const org = orgs[0]!;

    const baseline = await measure(
      () => prisma.$queryRaw`SELECT id FROM member WHERE organization_id = ${org.orgId}::uuid`,
    );
    const tenantTx = await measure(() =>
      tenantDb.run((tx) => tx.member.findMany(), { organizationId: org.orgId }),
    );
    const tenantTx3 = await measure(() =>
      tenantDb.run(
        async (tx) => {
          await tx.member.findMany();
          await tx.orgSettings.findFirst();
          await tx.listValue.findMany();
        },
        { organizationId: org.orgId },
      ),
    );

    const report = {
      iterations: ITERATIONS,
      unitMs: 'ms',
      baselineSingleQueryNoTx: baseline,
      tenantTxOneQuery: tenantTx,
      tenantTxThreeQueries: tenantTx3,
    };
    // eslint-disable-next-line no-console -- el reporte del spike es la salida esperada
    console.log('[spike R03]', JSON.stringify(report));
    // Umbral generoso: detectar regresiones graves, no medir el hardware de CI.
    expect(tenantTx.p95).toBeLessThan(50);
  });

  it('SET LOCAL no se filtra entre transacciones concurrentes del pool', async () => {
    const tenantDb = moduleRef.get(TenantDb);
    const runs = Array.from({ length: 200 }, (_, i) => orgs[i % orgs.length]!);
    const results = await Promise.all(
      runs.map((org) =>
        tenantDb.run(
          async (tx) => {
            const rows = await tx.$queryRaw<
              { org: string }[]
            >`SELECT organization_id::text AS org FROM member`;
            const setting = await tx.$queryRaw<
              { v: string }[]
            >`SELECT current_setting('app.org_id', true) AS v`;
            return { expected: org.orgId, seen: rows.map((r) => r.org), setting: setting[0]?.v };
          },
          { organizationId: org.orgId },
        ),
      ),
    );
    for (const r of results) {
      expect(r.setting).toBe(r.expected);
      expect(r.seen).toEqual([r.expected]);
    }

    // Fuera de una transacción de tenant la conexión reutilizada no conserva el contexto.
    const prisma = moduleRef.get(PrismaService).client;
    const after = await Promise.all(
      Array.from(
        { length: 20 },
        () =>
          prisma.$queryRaw<{ v: string | null }[]>`SELECT current_setting('app.org_id', true) AS v`,
      ),
    );
    for (const [row] of after) expect(row?.v ?? '').toBe('');
  });
});
