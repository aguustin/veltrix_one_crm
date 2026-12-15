import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ColumnDef } from '@tanstack/react-table';
import { Ellipsis, Users } from 'lucide-react';
import { Button, IconButton } from '../components/button';
import { DataTable } from '../components/data-table';
import {
  Avatar,
  Badge,
  Banner,
  Card,
  CATEGORY_COLORS,
  CategoryBadge,
  EmptyState,
  PageHeader,
  Skeleton,
  UserChip,
} from '../components/display';
import { Menu, MenuItem } from '../components/menu';

export default { title: 'Datos y estado' } satisfies Meta;
type Story = StoryObj;

interface Row {
  id: string;
  name: string;
  owner: string;
  amount: number;
}
const ROWS: Row[] = [
  { id: '1', name: 'Acme Distribución', owner: 'Ana Gómez', amount: 12400 },
  { id: '2', name: 'Globex Services', owner: 'Bruno Díaz', amount: 8300 },
  { id: '3', name: 'Initech Consultores', owner: 'Carla Ruiz', amount: 23100 },
];
const COLUMNS: ColumnDef<Row>[] = [
  { accessorKey: 'name', header: 'Cliente', enableHiding: false, meta: { label: 'Cliente' } },
  {
    accessorKey: 'owner',
    header: 'Responsable',
    meta: { label: 'Responsable' },
    cell: ({ row }) => <UserChip name={row.original.owner} />,
  },
  {
    accessorKey: 'amount',
    header: 'Importe (USD)',
    meta: { label: 'Importe (USD)', align: 'right' },
    cell: ({ row }) => row.original.amount.toLocaleString('es-AR'),
  },
  {
    id: 'actions',
    header: 'Acciones',
    enableSorting: false,
    meta: { actions: true },
    cell: () => (
      <Menu trigger={<IconButton icon={Ellipsis} label="Más acciones" size="sm" />}>
        <MenuItem>Abrir</MenuItem>
      </Menu>
    ),
  },
];
const empty = (
  <EmptyState
    icon={Users}
    title="Todavía no hay clientes"
    description="Crea el primero o impórtalos desde una planilla."
    actions={<Button variant="primary">Crear cliente</Button>}
  />
);

export const Tabla: Story = {
  render: () => (
    <DataTable
      caption="Clientes"
      columns={COLUMNS}
      data={ROWS}
      getRowId={(r) => r.id}
      empty={empty}
      columnMenu
      hasMore
      onLoadMore={() => {}}
      onRowClick={() => {}}
      bulkActions={() => <Button size="sm">Asignar responsable</Button>}
    />
  ),
};
export const TablaCargando: Story = {
  name: 'Tabla: cargando',
  render: () => (
    <DataTable
      caption="Clientes"
      columns={COLUMNS}
      data={[]}
      getRowId={(r) => r.id}
      empty={empty}
      loading
    />
  ),
};
export const TablaVacia: Story = {
  name: 'Tabla: vacía',
  render: () => (
    <DataTable
      caption="Clientes"
      columns={COLUMNS}
      data={[]}
      getRowId={(r) => r.id}
      empty={empty}
    />
  ),
};

export const Insignias: Story = {
  render: () => (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2">
        <Badge>Borrador</Badge>
        <Badge tone="accent">Enviada</Badge>
        <Badge tone="ok">Ganada</Badge>
        <Badge tone="warn">En riesgo</Badge>
        <Badge tone="danger">Vencida</Badge>
      </div>
      <div className="flex flex-wrap gap-2">
        {CATEGORY_COLORS.map((c) => (
          <CategoryBadge key={c} color={c}>
            {c}
          </CategoryBadge>
        ))}
      </div>
      <div className="flex items-center gap-4">
        <Avatar name="Ana Gómez" size={32} />
        <UserChip name="Bruno Díaz" detail="bruno@acme.test" />
      </div>
    </div>
  ),
};

export const Avisos: Story = {
  name: 'Avisos, tarjeta y esqueleto',
  render: () => (
    <div className="flex flex-col gap-3">
      <PageHeader
        title="Clientes"
        description="Empresas y personas"
        actions={<Button variant="primary">Crear cliente</Button>}
      />
      <Banner>Estás viendo datos de demostración.</Banner>
      <Banner tone="ok">La importación terminó.</Banner>
      <Banner tone="warn" action={<Button size="sm">Transferir</Button>}>
        12 registros siguen a cargo de un usuario sin acceso.
      </Banner>
      <Banner tone="danger">No se pudo completar la exportación.</Banner>
      <Card title="Próximas actividades" footer={<Button size="sm">Ver todas</Button>}>
        <Skeleton className="w-2/3" />
      </Card>
    </div>
  ),
};
