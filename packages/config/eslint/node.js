import globals from 'globals';
import base from './base.js';

/** Servicios Node (API, worker, herramientas). */
export default [
  ...base,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      // NestJS usa inyección por tipo: los imports de clases inyectadas deben ser imports de valor.
      '@typescript-eslint/consistent-type-imports': 'off',
    },
  },
];
