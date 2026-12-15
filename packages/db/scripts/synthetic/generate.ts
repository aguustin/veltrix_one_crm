/**
 * Generador de dataset sintético para pruebas de rendimiento (E0). Cada etapa agrega sus entidades
 * (contactos, oportunidades, actividades…) siguiendo el mismo patrón: lotes, semilla determinista
 * y distribución realista por organización.
 *
 *   pnpm db:synthetic -- --orgs 50 --members 40 --audit 20000 --people 2000 --seed 42
 *
 * Escribe con la conexión de migraciones (DATABASE_MIGRATION_URL). Se niega a ejecutar contra
 * hosts que no sean locales salvo con --allow-remote.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { config } from 'dotenv';
import { matchKey, normalizeText } from '@crm/shared';
import { PrismaClient, type Prisma } from '../../src/generated/client';

const rootEnv = resolve(__dirname, '../../../../.env');
if (existsSync(rootEnv)) config({ path: rootEnv, quiet: true });

function arg(name: string, fallback: number): number {
  const i = process.argv.indexOf(`--${name}`);
  const v = i >= 0 ? Number(process.argv[i + 1]) : NaN;
  return Number.isFinite(v) && v >= 0 ? v : fallback;
}

/** PRNG determinista (mulberry32): el mismo seed produce el mismo dataset. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** UUIDv7 con marca de tiempo dada (ordenable como los ids reales) y bits aleatorios del PRNG. */
function uuidv7(ms: number, rand: () => number): string {
  const hex = (n: number, len: number) => Math.floor(n).toString(16).padStart(len, '0');
  const r = () => hex(rand() * 0x10000, 4);
  const time = hex(ms, 12);
  return `${time.slice(0, 8)}-${time.slice(8, 12)}-7${r().slice(1)}-${hex(0x8000 | (rand() * 0x3fff), 4)}-${r()}${r()}${r()}`;
}

const FIRST = [
  'Ana',
  'Bruno',
  'Carla',
  'Diego',
  'Elena',
  'Fabián',
  'Gisela',
  'Hugo',
  'Inés',
  'Julián',
  'Karen',
  'Lucas',
  'Marta',
  'Nico',
  'Olga',
  'Pablo',
];
const LAST = [
  'Gómez',
  'Díaz',
  'Ruiz',
  'Pérez',
  'López',
  'Sosa',
  'Romero',
  'Torres',
  'Álvarez',
  'Benítez',
  'Castro',
  'Molina',
];
const ZONES = [
  'America/Argentina/Buenos_Aires',
  'America/Mexico_City',
  'America/Bogota',
  'Europe/Madrid',
  'America/New_York',
];
const BATCH = 5_000;

async function inBatches<T>(rows: T[], insert: (chunk: T[]) => Promise<unknown>): Promise<void> {
  for (let i = 0; i < rows.length; i += BATCH) await insert(rows.slice(i, i + BATCH));
}

const COMPANY = ['Norte', 'Delta', 'Andina', 'Austral', 'Vértice', 'Pampa', 'Cóndor', 'Litoral'];
const TRADE = ['Textil', 'Logística', 'Foods', 'Software', 'Metal', 'Energía', 'Salud', 'Agro'];
const CITIES = ['Rosario', 'Córdoba', 'Bogotá', 'Madrid', 'Lima', 'Monterrey'];

/** Una empresa cada cinco personas, con correo, teléfono, ciudad, etiquetas e índice de búsqueda. */
async function customers(
  db: PrismaClient,
  ctx: {
    orgId: string;
    people: number;
    members: Prisma.MemberCreateManyInput[];
    rand: () => number;
    pick: <T>(list: readonly T[]) => T;
    now: number;
  },
): Promise<void> {
  const { orgId: organizationId, rand, pick } = ctx;
  const at = () => ctx.now - Math.floor(rand() * 365 * 24 * 3600 * 1000);
  const id = () => uuidv7(at(), rand);
  const status = ['contact', 'prospect', 'customer', 'former_customer'] as const;
  const tags = ['VIP', 'Mayorista', 'Referido', 'Prioridad'].map((name) => ({
    id: id(),
    organizationId,
    name,
  }));
  await db.tag.createMany({ data: tags });
  const companyCount = Math.floor(ctx.people / 5);
  const parties = Array.from({ length: companyCount + ctx.people }, (_, i) => {
    const kind = i < companyCount ? ('company' as const) : ('person' as const);
    const [first, last] = [pick(FIRST), `${pick(LAST)} ${pick(LAST)}`];
    const displayName =
      kind === 'company' ? `${pick(COMPANY)} ${pick(TRADE)} ${i}` : `${first} ${last}`;
    return { id: id(), kind, first, last, displayName, i, owner: pick(ctx.members).id };
  });
  await inBatches(parties, (chunk) =>
    db.party.createMany({
      data: chunk.map((p) => ({
        id: p.id,
        organizationId,
        kind: p.kind,
        displayName: p.displayName,
        nameKey: normalizeText(p.displayName),
        matchKey: matchKey(p.displayName, p.kind),
        relationshipStatus: pick(status),
        ownerId: p.owner,
        createdAt: new Date(at()),
      })),
    }),
  );
  const [companies, people] = [parties.slice(0, companyCount), parties.slice(companyCount)];
  await inBatches(companies, (chunk) =>
    db.company.createMany({
      data: chunk.map((p) => ({ partyId: p.id, organizationId, domain: `empresa${p.i}.test` })),
    }),
  );
  await inBatches(people, (chunk) =>
    db.person.createMany({
      data: chunk.map((p) => ({
        partyId: p.id,
        organizationId,
        firstName: p.first,
        lastName: p.last,
      })),
    }),
  );
  const employed = companyCount > 0 ? people : [];
  await inBatches(employed, (chunk) =>
    db.partyRelationship.createMany({
      data: chunk.map((p) => ({
        id: id(),
        organizationId,
        personId: p.id,
        companyId: pick(companies).id,
        isPrimaryCompany: true,
      })),
    }),
  );
  const email = (p: { i: number }) => `contacto${p.i}@synthetic.test`;
  const phone = (p: { i: number }) => `+54911${String(p.i).padStart(8, '0')}`;
  await inBatches(parties, (chunk) =>
    db.contactPoint.createMany({
      data: chunk.flatMap((p) => [
        {
          id: id(),
          organizationId,
          partyId: p.id,
          type: 'email' as const,
          value: email(p),
          normalizedValue: email(p),
          isPrimary: true,
        },
        {
          id: id(),
          organizationId,
          partyId: p.id,
          type: 'mobile' as const,
          value: phone(p),
          normalizedValue: phone(p),
          isPrimary: true,
        },
      ]),
    }),
  );
  await inBatches(parties, (chunk) =>
    db.address.createMany({
      data: chunk.map((p) => ({
        id: id(),
        organizationId,
        partyId: p.id,
        city: pick(CITIES),
        isPrimary: true,
      })),
    }),
  );
  await inBatches(
    parties.filter(() => rand() < 0.3),
    (chunk) =>
      db.tagAssignment.createMany({
        data: chunk.map((p) => ({ id: id(), organizationId, partyId: p.id, tagId: pick(tags).id })),
      }),
  );
  await inBatches(parties, (chunk) =>
    db.searchDocument.createMany({
      data: chunk.map((p) => ({
        organizationId,
        entityType: 'party',
        entityId: p.id,
        title: p.displayName,
        subtitle: email(p),
        titleKey: normalizeText(p.displayName),
        text: normalizeText(`${p.displayName} ${email(p)} ${phone(p)}`),
        ownerId: p.owner,
        updatedAt: new Date(at()),
      })),
    }),
  );
}

async function main(): Promise<void> {
  const orgs = arg('orgs', 20);
  const membersPerOrg = arg('members', 25);
  const auditPerOrg = arg('audit', 5_000);
  const peoplePerOrg = arg('people', 500);
  const rand = rng(arg('seed', 42));
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)]!;

  const url = process.env.DATABASE_MIGRATION_URL;
  if (!url) throw new Error('DATABASE_MIGRATION_URL no definido');
  const host = new URL(url).hostname;
  if (
    !['localhost', '127.0.0.1', '::1', 'postgres'].includes(host) &&
    !process.argv.includes('--allow-remote')
  ) {
    throw new Error(`Host ${host} no es local: usar --allow-remote si es intencional`);
  }

  const db = new PrismaClient({ datasources: { db: { url } } });
  const started = Date.now();
  const now = Date.now();
  const yearMs = 365 * 24 * 3600 * 1000;

  for (let o = 0; o < orgs; o++) {
    const orgId = uuidv7(now - yearMs, rand);
    const zone = pick(ZONES);
    await db.organizationRef.create({
      data: {
        id: orgId,
        platformOrgId: `synthetic_${o}_${orgId.slice(-8)}`,
        name: `Organización sintética ${o + 1}`,
        status: 'active',
        syncedAt: new Date(),
        provisionedAt: new Date(),
        settings: { create: { defaultLocale: rand() < 0.8 ? 'es' : 'en', timezone: zone } },
      },
    });

    const members: Prisma.MemberCreateManyInput[] = Array.from(
      { length: membersPerOrg },
      (_, m) => {
        const name = `${pick(FIRST)} ${pick(LAST)}`;
        return {
          id: uuidv7(now - yearMs + m * 1000, rand),
          organizationId: orgId,
          platformUserId: `synthetic_usr_${o}_${m}`,
          displayName: name,
          email: `user${m}.org${o}@synthetic.test`,
          timezone: zone,
          platformRoles: m === 0 ? ['owner'] : ['member'],
          status: rand() < 0.92 ? 'active' : 'deactivated',
          syncedAt: new Date(),
        };
      },
    );
    await db.member.createMany({ data: members });

    const audit: Prisma.AuditLogCreateManyInput[] = Array.from({ length: auditPerOrg }, () => {
      const at = now - Math.floor(rand() * yearMs);
      const actor = pick(members);
      return {
        id: uuidv7(at, rand),
        occurredAt: new Date(at),
        organizationId: orgId,
        actorType: 'member',
        actorId: actor.id,
        category: rand() < 0.85 ? 'data' : 'administration',
        action: pick(['member.preferences_updated', 'member.updated', 'organization.synced']),
        entityType: 'member',
        entityId: pick(members).id,
        changes: { field: { from: 'a', to: 'b' } },
      };
    });
    await inBatches(audit, (chunk) => db.auditLog.createMany({ data: chunk }));
    await customers(db, { orgId, people: peoplePerOrg, members, rand, pick, now });
    process.stdout.write(`\r  organizaciones: ${o + 1}/${orgs}`);
  }

  await db.$executeRawUnsafe('ANALYZE');
  await db.$disconnect();
  const total = orgs * (1 + membersPerOrg + auditPerOrg + peoplePerOrg);
  console.log(
    `\n✔ ${total.toLocaleString('es')} filas en ${((Date.now() - started) / 1000).toFixed(1)} s`,
  );
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
