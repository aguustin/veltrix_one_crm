import type { Preview } from '@storybook/react-vite';
import { useEffect } from 'react';
import { UiProvider } from '../src';
import { labels } from '../src/stories/labels';
import '../src/styles/index.css';

const preview: Preview = {
  // El panel de accesibilidad (axe) marca como error toda violación.
  parameters: { a11y: { test: 'error' }, controls: { expanded: true } },
  globalTypes: {
    theme: {
      description: 'Tema',
      toolbar: {
        icon: 'contrast',
        items: [
          { value: 'light', title: 'Claro' },
          { value: 'dark', title: 'Oscuro' },
          { value: 'system', title: 'Automático' },
        ],
        dynamicTitle: true,
      },
    },
    density: {
      description: 'Densidad',
      toolbar: {
        icon: 'component',
        items: [
          { value: 'comfortable', title: 'Cómoda' },
          { value: 'compact', title: 'Compacta' },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { theme: 'light', density: 'comfortable' },
  decorators: [
    function WithSystem(Story, { globals }) {
      useEffect(() => {
        const { dataset } = document.documentElement;
        if (globals.theme === 'system') delete dataset.theme;
        else dataset.theme = globals.theme as string;
        dataset.density = globals.density as string;
      }, [globals.theme, globals.density]);
      return (
        <UiProvider labels={labels}>
          <Story />
        </UiProvider>
      );
    },
  ],
};
export default preview;
