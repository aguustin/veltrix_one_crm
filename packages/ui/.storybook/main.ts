import type { StorybookConfig } from '@storybook/react-vite';

const config: StorybookConfig = {
  framework: '@storybook/react-vite',
  stories: ['../src/stories/**/*.stories.tsx'],
  addons: ['@storybook/addon-a11y'],
  core: { disableTelemetry: true },
  // Storybook compila este archivo a CommonJS: el plugin, que es ESM, se importa aquí dentro.
  viteFinal: async (vite) => {
    const { default: tailwindcss } = await import('@tailwindcss/postcss');
    return { ...vite, css: { postcss: { plugins: [tailwindcss()] } } };
  },
};
export default config;
