// Copia el cliente Prisma generado (JS + binarios) a dist/, ya que tsc no copia archivos JS.
// Omite archivos idénticos: en Windows el motor (.dll.node) queda bloqueado mientras la API corre.
import { cpSync, existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const from = join(root, 'src', 'generated');
const to = join(root, 'dist', 'generated');

if (!existsSync(from)) {
  console.error('No existe src/generated: ejecuta `pnpm --filter @crm/db generate` primero.');
  process.exit(1);
}

function unchanged(src, dest) {
  if (!existsSync(dest)) return false;
  const a = statSync(src);
  const b = statSync(dest);
  if (a.isDirectory() || a.size !== b.size) return false;
  return readFileSync(src).equals(readFileSync(dest));
}

cpSync(from, to, { recursive: true, filter: (src, dest) => !unchanged(src, dest) });
