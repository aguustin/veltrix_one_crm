import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';
import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

// Desarrollo: variables del `.env` de la raíz del monorepo. En producción vienen del entorno.
const rootEnv = resolve(__dirname, '../../.env');
if (process.env.NODE_ENV !== 'production' && existsSync(rootEnv))
  loadEnv({ path: rootEnv, quiet: true });

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

const config: NextConfig = {
  // Imagen Docker (Linux): salida autónoma. En Windows requiere permisos de symlink, por eso es opcional.
  output: process.env.NEXT_OUTPUT === 'standalone' ? 'standalone' : undefined,
  poweredByHeader: false,
  reactStrictMode: true,
  // El sistema visual se consume como código fuente (TypeScript y Tailwind).
  transpilePackages: ['@crm/ui'],
  // ioredis y openid-client se ejecutan sólo en el servidor (BFF).
  serverExternalPackages: ['ioredis'],
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
        ],
      },
    ];
  },
};

export default withNextIntl(config);
