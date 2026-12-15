import globals from 'globals';
import i18next from 'eslint-plugin-i18next';
import reactHooks from 'eslint-plugin-react-hooks';
import base from './base.js';

/**
 * React (web y sistema visual). Regla clave: ningún texto literal en JSX — todo pasa por i18n
 * (docs/arquitectura.md §19).
 */
export default [
  ...base,
  reactHooks.configs['recommended-latest'],
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
  },
  {
    files: ['**/*.tsx'],
    plugins: { i18next },
    rules: {
      'i18next/no-literal-string': ['error', { mode: 'jsx-text-only' }],
    },
  },
];
