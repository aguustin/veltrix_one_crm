import node from '@crm/config/eslint/node';

export default [
  ...node,
  {
    files: ['scripts/**/*.{mjs,ts}'],
    rules: { 'no-console': 'off' },
  },
];
