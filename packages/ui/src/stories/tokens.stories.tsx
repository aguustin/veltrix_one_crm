import type { Meta, StoryObj } from '@storybook/react-vite';
import { CATEGORY_COLORS, CategoryBadge } from '../components/display';

export default { title: 'Fundamentos' } satisfies Meta;
type Story = StoryObj;

const GROUPS = {
  Superficies: [
    'surface',
    'surface-sunken',
    'surface-muted',
    'surface-raised',
    'line',
    'line-strong',
  ],
  Texto: ['ink', 'ink-2', 'ink-3'],
  Acento: ['accent', 'accent-hover', 'accent-subtle', 'accent-ink'],
  Estados: ['ok', 'ok-subtle', 'warn', 'warn-subtle', 'danger', 'danger-subtle'],
};

export const Colores: Story = {
  render: () => (
    <div className="flex flex-col gap-6">
      {Object.entries(GROUPS).map(([group, tokens]) => (
        <section key={group}>
          <h2 className="text-md mb-2 font-semibold">{group}</h2>
          <ul className="flex flex-wrap gap-3">
            {tokens.map((t) => (
              <li key={t} className="w-32 text-xs">
                <span
                  className="border-line-strong mb-1 block h-12 rounded-md border"
                  style={{ background: `var(--${t})` }}
                />
                {t}
              </li>
            ))}
          </ul>
        </section>
      ))}
      <section>
        <h2 className="text-md mb-2 font-semibold">Categorías</h2>
        <div className="flex flex-wrap gap-2">
          {CATEGORY_COLORS.map((c) => (
            <CategoryBadge key={c} color={c}>
              {c}
            </CategoryBadge>
          ))}
        </div>
      </section>
    </div>
  ),
};

export const Tipografia: Story = {
  name: 'Tipografía',
  render: () => (
    <div className="flex flex-col gap-2">
      <p className="text-kpi font-semibold tabular-nums">USD 128.450 · KPI 30/36</p>
      <p className="text-xl font-semibold">Título de ficha · 24/32</p>
      <p className="text-lg font-semibold">Título de página · 20/28</p>
      <p className="text-md font-semibold">Título de sección · 16/24</p>
      <p className="text-base">Texto base · 14/20</p>
      <p className="text-sm">Tablas y campos densos · 13/20</p>
      <p className="text-ink-3 text-xs">Meta y etiquetas · 12/16</p>
    </div>
  ),
};
