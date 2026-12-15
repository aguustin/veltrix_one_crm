// Ejecuta `prisma migrate <comando>` con la conexión de migraciones (dueño del esquema),
// nunca con la conexión de la aplicación.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoEnv = join(root, '..', '..', '.env');
if (existsSync(repoEnv)) dotenv.config({ path: repoEnv });

const command = process.argv[2] ?? 'deploy';
const url = process.env.DATABASE_MIGRATION_URL ?? process.env.DATABASE_URL;
if (!url) {
  console.error('Falta DATABASE_MIGRATION_URL (o DATABASE_URL).');
  process.exit(1);
}

const result = spawnSync('pnpm', ['exec', 'prisma', 'migrate', command], {
  cwd: root,
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, DATABASE_URL: url },
});
process.exit(result.status ?? 1);
