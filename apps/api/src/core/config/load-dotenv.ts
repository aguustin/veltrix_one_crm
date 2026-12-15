import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { config } from 'dotenv';

/** En desarrollo carga el `.env` de la raíz del monorepo. En producción las variables vienen del entorno. */
export function loadDotenv(): void {
  if (process.env.NODE_ENV === 'production') return;
  const candidates = [resolve(process.cwd(), '.env'), resolve(__dirname, '../../../../../.env')];
  const file = candidates.find((p) => existsSync(p));
  if (file) config({ path: file, quiet: true });
}
