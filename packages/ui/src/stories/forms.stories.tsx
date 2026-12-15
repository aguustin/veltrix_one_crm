import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { Combobox } from '../components/combobox';
import { Checkbox, Field, Input, Select, Switch, Textarea } from '../components/field';
import { FilterBar, type FilterConditionValue } from '../components/filter-bar';

export default { title: 'Formularios' } satisfies Meta;
type Story = StoryObj;

export const Campos: Story = {
  render: () => (
    <div className="flex max-w-100 flex-col gap-4">
      <Field label="Nombre" required hint="Como aparece en los documentos">
        <Input defaultValue="Acme" />
      </Field>
      <Field label="Correo" error="Escribe un correo válido">
        <Input type="email" defaultValue="ana@" />
      </Field>
      <Field label="Idioma">
        <Select defaultValue="es">
          <option value="es">Español</option>
          <option value="en">English</option>
        </Select>
      </Field>
      <Field label="Descripción">
        <Textarea />
      </Field>
      <Field label="Deshabilitado">
        <Input disabled value="Sólo lectura" />
      </Field>
      <Field label="Activo">
        <Switch defaultChecked />
      </Field>
      <div className="flex items-center gap-2">
        <Checkbox id="terms" defaultChecked />
        <label htmlFor="terms">Incluir inactivos</label>
      </div>
    </div>
  ),
};

const PEOPLE = ['Ana Gómez', 'Bruno Díaz', 'Carla Ruiz', 'Dan Smith'].map((label, i) => ({
  value: String(i),
  label,
  hint: `${label.split(' ')[0]!.toLowerCase()}@acme.test`,
}));

export const SeleccionConBusqueda: Story = {
  name: 'Selección con búsqueda',
  render: function Render() {
    const [value, setValue] = useState<string | null>('1');
    return (
      <div className="max-w-80">
        <Field label="Responsable">
          <Combobox
            options={PEOPLE}
            value={value}
            onChange={setValue}
            clearable
            onCreate={() => {}}
            createLabel={(q) => `Crear «${q}»`}
          />
        </Field>
      </div>
    );
  },
};

export const BarraDeFiltros: Story = {
  name: 'Barra de filtros',
  render: function Render() {
    const [search, setSearch] = useState('');
    const [conditions, setConditions] = useState<FilterConditionValue[]>([
      { field: 'status', op: 'is', value: 'active' },
    ]);
    return (
      <FilterBar
        search={search}
        onSearch={setSearch}
        searchLabel="Buscar en la vista"
        conditions={conditions}
        onChange={setConditions}
        labels={{ field: 'Campo', operator: 'Condición', value: 'Valor' }}
        fields={[
          {
            field: 'status',
            label: 'Estado',
            input: 'select',
            operators: [
              { value: 'is', label: 'es' },
              { value: 'is_not', label: 'no es' },
            ],
            options: [
              { value: 'active', label: 'Activo' },
              { value: 'inactive', label: 'Inactivo' },
            ],
          },
          {
            field: 'city',
            label: 'Ciudad',
            input: 'text',
            operators: [
              { value: 'contains', label: 'contiene' },
              { value: 'empty', label: 'está vacío', noValue: true },
            ],
          },
        ]}
      />
    );
  },
};
