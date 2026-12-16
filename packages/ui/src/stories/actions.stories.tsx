import type { Meta, StoryObj } from '@storybook/react-vite';
import { Copy, Ellipsis, Moon, Pencil, Plus, Sun, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Button, IconButton } from '../components/button';
import { Menu, MenuCheckItem, MenuItem, MenuRadioGroup, MenuSeparator } from '../components/menu';
import { Segmented, Tabs } from '../components/tabs';
import { CommandPalette } from '../components/command-palette';
import { Breadcrumbs } from '../components/display';

export default { title: 'Acciones y navegación' } satisfies Meta;
type Story = StoryObj;

export const Botones: Story = {
  render: () => (
    <div className="flex flex-col gap-4">
      {(['primary', 'secondary', 'tertiary', 'danger'] as const).map((v) => (
        <div key={v} className="flex flex-wrap items-center gap-2">
          <Button variant={v} size="sm">
            Pequeño
          </Button>
          <Button variant={v} icon={Plus}>
            Crear registro
          </Button>
          <Button variant={v} size="lg">
            Grande
          </Button>
          <Button variant={v} loading>
            Guardando
          </Button>
          <Button variant={v} disabled>
            Deshabilitado
          </Button>
        </div>
      ))}
      <div className="flex gap-2">
        <IconButton icon={Pencil} label="Editar" />
        <IconButton icon={Trash2} label="Eliminar" variant="secondary" />
        <IconButton icon={Plus} label="Crear" variant="primary" />
      </div>
    </div>
  ),
};

export const MenuDeAcciones: Story = {
  name: 'Menú de acciones',
  render: function Render() {
    const [theme, setTheme] = useState<'light' | 'dark'>('light');
    const [on, setOn] = useState(true);
    return (
      <Menu align="start" trigger={<IconButton icon={Ellipsis} label="Más acciones" />}>
        <MenuItem icon={Pencil} shortcut="E">
          Editar
        </MenuItem>
        <MenuItem icon={Copy}>Duplicar</MenuItem>
        <MenuItem disabled>No disponible</MenuItem>
        <MenuCheckItem checked={on} onChange={setOn}>
          Mostrar correo
        </MenuCheckItem>
        <MenuSeparator />
        <MenuRadioGroup
          label="Tema"
          value={theme}
          onChange={setTheme}
          options={[
            { value: 'light', label: 'Claro', icon: Sun },
            { value: 'dark', label: 'Oscuro', icon: Moon },
          ]}
        />
        <MenuSeparator />
        <MenuItem icon={Trash2} danger>
          Eliminar
        </MenuItem>
      </Menu>
    );
  },
};

export const Navegacion: Story = {
  name: 'Pestañas, segmentado y migas',
  render: function Render() {
    const [tab, setTab] = useState('summary');
    const [view, setView] = useState('table');
    return (
      <div className="flex flex-col items-start gap-6">
        <Breadcrumbs label="Ubicación" items={['Configuración', 'Roles', 'Vendedor']} />
        <Segmented
          label="Vista"
          value={view}
          onChange={setView}
          options={[
            { value: 'table', label: 'Tabla' },
            { value: 'kanban', label: 'Kanban' },
          ]}
        />
        <Tabs
          label="Ficha"
          value={tab}
          onChange={setTab}
          items={[
            { value: 'summary', label: 'Resumen', content: 'Contenido del resumen' },
            { value: 'activity', label: 'Actividad', content: 'Línea de tiempo' },
          ]}
        />
      </div>
    );
  },
};

export const Paleta: Story = {
  name: 'Paleta de comandos',
  render: function Render() {
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    return (
      <>
        <Button onClick={() => setOpen(true)}>Abrir paleta</Button>
        <CommandPalette
          open={open}
          onOpenChange={setOpen}
          label="Buscar o ejecutar"
          placeholder="Buscar o ejecutar…"
          query={query}
          onQueryChange={setQuery}
          groups={[
            {
              label: 'Ir a',
              items: [
                { id: 'home', label: 'Inicio', shortcut: 'G H', run: () => {} },
                { id: 'settings', label: 'Configuración', run: () => {} },
              ],
            },
            {
              label: 'Acciones',
              items: [{ id: 'dark', label: 'Usar tema oscuro', icon: Moon, run: () => {} }],
            },
          ]}
        />
      </>
    );
  },
};
