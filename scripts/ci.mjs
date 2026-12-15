// Pipeline de CI independiente del proveedor (D31 pospuesta): `pnpm run ci` (`pnpm ci` es un comando reservado de pnpm).
// Requiere dependencias instaladas (`pnpm install --frozen-lockfile`) y Docker para las pruebas de
// integración (Testcontainers) y las imágenes.
// Flags: --skip-integration · --skip-images
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const flags = new Set(process.argv.slice(2));
const shell = process.platform === 'win32';

const steps = [
  ['Formato', 'pnpm', ['format:check']],
  ['Cliente Prisma', 'pnpm', ['--filter', '@crm/db', 'generate']],
  [
    'Lint, tipos, pruebas unitarias y build',
    'pnpm',
    ['exec', 'turbo', 'run', 'lint', 'typecheck', 'test', 'build'],
  ],
  ['Límites de módulos', 'pnpm', ['boundaries']],
];
if (!flags.has('--skip-integration')) {
  steps.push([
    'Integración: aislamiento RLS, outbox, auditoría, plataforma (Testcontainers)',
    'pnpm',
    ['--filter', '@crm/api', 'test:integration'],
  ]);
}
if (!flags.has('--skip-images')) {
  for (const app of ['api', 'web', 'dev-platform']) {
    steps.push([
      `Imagen ${app}`,
      'docker',
      ['build', '-f', `docker/${app}.Dockerfile`, '-t', `veltrix-crm-${app}:ci`, '.'],
    ]);
  }
}

const started = Date.now();
for (const [name, cmd, args] of steps) {
  const t = Date.now();
  console.log(`\n▶ ${name}`);
  const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit', shell });
  const secs = ((Date.now() - t) / 1000).toFixed(1);
  if (r.status !== 0) {
    console.error(`✖ ${name} falló (${secs}s)`);
    process.exit(r.status ?? 1);
  }
  console.log(`✔ ${name} (${secs}s)`);
}
const total = (Date.now() - started) / 1000;
console.log(
  `\nCI OK en ${(total / 60).toFixed(1)} min${total > 15 * 60 ? ' — supera el objetivo de 15 min' : ''}`,
);
