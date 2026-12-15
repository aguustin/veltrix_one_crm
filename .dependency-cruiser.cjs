/**
 * Límites de módulos de la API (docs/arquitectura.md §5). `pnpm boundaries` falla si se violan.
 * @type {import('dependency-cruiser').IConfiguration}
 */
const API = '^apps/api/src';

module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'Los ciclos entre archivos impiden razonar sobre los módulos.',
      from: { path: API },
      to: { circular: true },
    },
    {
      name: 'core-is-domain-agnostic',
      severity: 'error',
      comment: 'core es infraestructura transversal: no conoce módulos de dominio.',
      from: { path: `${API}/core/` },
      to: { path: `${API}/modules/` },
    },
    {
      name: 'adapters-only-in-platform',
      severity: 'error',
      comment:
        'Ningún módulo de dominio importa un adaptador concreto de la plataforma (integracion-plataforma.md §7).',
      from: { path: API, pathNot: `${API}/modules/platform/` },
      to: { path: `${API}/modules/platform/adapters/` },
    },
    {
      name: 'domain-does-not-depend-on-platform',
      severity: 'error',
      comment:
        'Los módulos de dominio no dependen del módulo platform; reciben el contexto ya resuelto.',
      from: { path: `${API}/modules/`, pathNot: [`${API}/modules/platform/`] },
      to: { path: `${API}/modules/platform/` },
    },
    {
      name: 'no-test-code-in-src',
      severity: 'error',
      from: { path: API, pathNot: '\\.test\\.ts$' },
      to: { path: '(^apps/api/test/|\\.test\\.ts$)' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(\\.test\\.ts$|/dist/)' },
    tsPreCompilationDeps: true,
  },
};
