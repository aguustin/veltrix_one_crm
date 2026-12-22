'use client';

import { useRef, useState, type ReactNode } from 'react';
import { cn } from '../cn';
import { useUiLabels } from '../provider';
import { Button } from './button';

/**
 * Atributo de una ficha que se edita en su lugar. Al elegirlo muestra el control; `commit` guarda
 * y cierra. Escape descarta.
 */
export function InlineEdit({
  label,
  children,
  editable = true,
  stacked = false,
  editor,
  help,
}: {
  label: string;
  /** Ayuda contextual (?) junto a la etiqueta. */
  help?: ReactNode;
  /** Valor actual. Vacío: se muestra "Sin datos". */
  children: ReactNode;
  editable?: boolean;
  /** Etiqueta arriba del valor, para textos largos. */
  stacked?: boolean;
  editor: (close: () => void) => ReactNode;
}) {
  const labels = useUiLabels();
  const [editing, setEditing] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => {
    setEditing(false);
    requestAnimationFrame(() => trigger.current?.focus());
  };
  const hasValue = children !== null && children !== undefined && children !== '';
  const value = (
    <span className={cn('min-w-0 break-words', !hasValue && 'text-ink-3')}>
      {hasValue ? children : labels.empty}
    </span>
  );
  return (
    <div className={cn('text-sm', stacked || editing ? 'flex flex-col gap-1' : 'flex gap-2')}>
      <dt className={cn('text-ink-3 shrink-0 py-1', !stacked && !editing && 'w-28')}>
        {label}
        {help ? <> {help}</> : null}
      </dt>
      <dd className="min-w-0 flex-1">
        {editing ? (
          <div
            onKeyDown={(e) => {
              // Un desplegable abierto se queda con su propio Escape.
              if (e.key !== 'Escape' || e.defaultPrevented) return;
              e.stopPropagation();
              close();
            }}
          >
            {editor(close)}
          </div>
        ) : editable ? (
          <button
            ref={trigger}
            type="button"
            onClick={(e) => {
              if (!(e.target as HTMLElement).closest('a')) setEditing(true);
            }}
            className="hover:bg-muted -mx-1.5 flex w-[calc(100%+12px)] rounded-sm px-1.5 py-1 text-left whitespace-pre-wrap"
          >
            {value}
            {/* Sin aria-label: taparía el valor para quien usa un lector de pantalla. */}
            <span className="sr-only"> {labels.editCell(label)}</span>
          </button>
        ) : (
          <div className="py-1 whitespace-pre-wrap">{value}</div>
        )}
      </dd>
    </div>
  );
}

/** Guardar y cancelar de un editor en línea. */
export function InlineActions({
  onSave,
  onCancel,
  loading,
  disabled,
}: {
  onSave: () => void;
  onCancel: () => void;
  loading?: boolean;
  disabled?: boolean;
}) {
  const labels = useUiLabels();
  return (
    <div className="mt-1.5 flex gap-1.5">
      <Button size="sm" variant="primary" loading={loading} disabled={disabled} onClick={onSave}>
        {labels.save}
      </Button>
      <Button size="sm" variant="tertiary" onClick={onCancel}>
        {labels.cancel}
      </Button>
    </div>
  );
}
