import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { Button } from '../components/button';
import { ConfirmDialog, Dialog, Drawer } from '../components/dialog';
import { Field, Input } from '../components/field';
import { toast } from '../components/toast';

export default { title: 'Capas' } satisfies Meta;
type Story = StoryObj;

export const Modal: Story = {
  render: function Render() {
    const [open, setOpen] = useState(false);
    const [name, setName] = useState('');
    return (
      <>
        <Button onClick={() => setOpen(true)}>Crear equipo</Button>
        <Dialog
          open={open}
          onOpenChange={setOpen}
          title="Crear equipo"
          dirty={name !== ''}
          footer={<Button variant="primary">Crear equipo</Button>}
        >
          <Field label="Nombre" hint="Si escribes y cierras, pide confirmación">
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
        </Dialog>
      </>
    );
  },
};

export const Panel: Story = {
  name: 'Panel lateral',
  render: function Render() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <Button onClick={() => setOpen(true)}>Abrir panel</Button>
        <Drawer open={open} onOpenChange={setOpen} title="Acme Distribución">
          Vista previa del registro
        </Drawer>
      </>
    );
  },
};

export const Confirmacion: Story = {
  name: 'Confirmación',
  render: function Render() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <Button variant="danger" onClick={() => setOpen(true)}>
          Eliminar 120 leads
        </Button>
        <ConfirmDialog
          open={open}
          onOpenChange={setOpen}
          title="¿Eliminar 120 leads?"
          description="Pasan a la papelera durante 30 días."
          confirmLabel="Eliminar 120 leads"
          danger
          typeToConfirm={{ value: '120', label: 'Escribe 120 para confirmar' }}
          onConfirm={() => setOpen(false)}
        />
      </>
    );
  },
};

export const Toasts: Story = {
  render: () => (
    <div className="flex gap-2">
      <Button onClick={() => toast({ title: 'Equipo creado' })}>Éxito</Button>
      <Button
        onClick={() =>
          toast({
            title: 'No se pudo guardar',
            tone: 'error',
            action: { label: 'Reintentar', onClick: () => {} },
          })
        }
      >
        Error
      </Button>
    </div>
  ),
};
