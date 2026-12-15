'use client';

import { X } from 'lucide-react';
import { AlertDialog, Dialog as RDialog } from 'radix-ui';
import { useState, type ReactNode } from 'react';
import { cn } from '../cn';
import { useUiLabels } from '../provider';
import { Button, IconButton } from './button';
import { Field, Input } from './field';

const overlayClass = 'bg-overlay animate-fade fixed inset-0 z-40';

interface OverlayProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  /** Con cambios sin guardar, cerrar pide confirmación. */
  dirty?: boolean;
  footer?: ReactNode;
  children: ReactNode;
}

/** Tareas cortas y enfocadas. Ancho máximo 640 px (asistentes: 880 px). */
export function Dialog({
  size = 'md',
  ...props
}: OverlayProps & { size?: 'sm' | 'md' | 'lg' | 'wizard' }) {
  return (
    <Overlay
      {...props}
      className={cn(
        'animate-pop inset-x-0 top-[8vh] mx-auto max-h-[84vh] w-[calc(100vw-32px)] rounded-lg',
        { sm: 'max-w-100', md: 'max-w-120', lg: 'max-w-160', wizard: 'max-w-220' }[size],
      )}
    />
  );
}

/** Panel lateral: vista previa o edición sin perder el listado. */
export function Drawer({ width = 480, ...props }: OverlayProps & { width?: number }) {
  return (
    <Overlay
      {...props}
      style={{ width, maxWidth: '100vw' }}
      className="animate-slide inset-y-0 right-0 border-y-0 border-r-0"
    />
  );
}

function Overlay({
  open,
  onOpenChange,
  title,
  description,
  dirty,
  footer,
  className,
  style,
  children,
}: OverlayProps & { className: string; style?: React.CSSProperties }) {
  const labels = useUiLabels();
  const [confirming, setConfirming] = useState(false);
  const change = (next: boolean) => {
    if (!next && dirty) setConfirming(true);
    else onOpenChange(next);
  };
  return (
    <RDialog.Root open={open} onOpenChange={change}>
      <RDialog.Portal>
        <RDialog.Overlay className={overlayClass} />
        <RDialog.Content
          {...(description ? {} : { 'aria-describedby': undefined })}
          style={style}
          className={cn(
            'border-line-strong bg-surface shadow-modal fixed z-40 flex flex-col border outline-none',
            className,
          )}
        >
          <header className="border-line flex items-start gap-3 border-b px-5 py-3">
            <div className="min-w-0 flex-1 py-0.5">
              <RDialog.Title className="text-md font-semibold">{title}</RDialog.Title>
              {description ? (
                <RDialog.Description className="text-ink-2 text-sm">
                  {description}
                </RDialog.Description>
              ) : null}
            </div>
            <RDialog.Close asChild>
              <IconButton icon={X} label={labels.close} tooltip={false} />
            </RDialog.Close>
          </header>
          <div className="relative min-h-0 flex-1 overflow-auto px-5 py-4">{children}</div>
          {footer ? (
            <footer className="border-line flex flex-wrap justify-end gap-2 border-t px-5 py-3">
              {footer}
            </footer>
          ) : null}
        </RDialog.Content>
      </RDialog.Portal>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={labels.discardTitle}
        description={labels.discardBody}
        confirmLabel={labels.discard}
        cancelLabel={labels.keepEditing}
        danger
        onConfirm={() => {
          setConfirming(false);
          onOpenChange(false);
        }}
      />
    </RDialog.Root>
  );
}

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Como pregunta. */
  title: ReactNode;
  /** Consecuencia explícita. */
  description: ReactNode;
  /** Verbo concreto: "Eliminar 12 leads". */
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  loading?: boolean;
  /** Exige escribir este texto (acciones irreversibles o masivas). */
  typeToConfirm?: { value: string; label: string };
  onConfirm: () => void;
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel,
  danger,
  loading,
  typeToConfirm,
  onConfirm,
}: ConfirmDialogProps) {
  const labels = useUiLabels();
  const [typed, setTyped] = useState('');
  const change = (next: boolean) => {
    setTyped('');
    onOpenChange(next);
  };
  return (
    <AlertDialog.Root open={open} onOpenChange={change}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className={cn(overlayClass, 'z-50')} />
        <AlertDialog.Content className="border-line-strong bg-surface shadow-modal animate-pop fixed inset-x-0 top-[20vh] z-50 mx-auto w-[calc(100vw-32px)] max-w-110 rounded-lg border p-5 outline-none">
          <AlertDialog.Title className="text-md font-semibold">{title}</AlertDialog.Title>
          <AlertDialog.Description asChild>
            <div className="text-ink-2 mt-1 text-sm">{description}</div>
          </AlertDialog.Description>
          {typeToConfirm ? (
            <Field label={typeToConfirm.label} className="mt-4">
              <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
            </Field>
          ) : null}
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <AlertDialog.Cancel asChild>
              <Button>{cancelLabel ?? labels.cancel}</Button>
            </AlertDialog.Cancel>
            <Button
              variant={danger ? 'danger' : 'primary'}
              loading={loading}
              disabled={typeToConfirm ? typed.trim() !== typeToConfirm.value : false}
              onClick={onConfirm}
            >
              {confirmLabel}
            </Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
