// Arranque local en un comando: `pnpm dev`.
// 1) crea .env desde .env.example si falta · 2) levanta PostgreSQL, Redis, almacenamiento y Mailpit
// 3) migra y prepara el almacenamiento · 4) inicia dev-platform (4000), API + worker (3001) y web (3000) con recarga.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

if (!existsSync(resolve(root, '.env'))) {
  copyFileSync(resolve(root, '.env.example'), resolve(root, '.env'));
  console.log('› .env creado desde .env.example');
}

console.log('› Infraestructura local (Docker Compose)…');
run('docker', ['compose', '-f', 'docker/docker-compose.dev.yml', 'up', '-d', '--wait']);

console.log('› Migraciones…');
run('pnpm', ['--filter', '@crm/db', 'generate']);
run('pnpm', ['db:migrate']);

console.log('› Almacenamiento de archivos…');
run('pnpm', ['--filter', '@crm/api', 'storage:setup']);

console.log(
  '› Servicios: web http://localhost:3000 · api http://localhost:3001 · plataforma simulada http://localhost:4000/admin',
);
run('pnpm', [
  'exec',
  'turbo',
  'run',
  'dev',
  '--filter=@crm/api',
  '--filter=@crm/web',
  '--filter=@crm/dev-platform',
  '--ui=stream',
]);
