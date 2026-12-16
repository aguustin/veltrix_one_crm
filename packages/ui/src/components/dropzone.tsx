'use client';

import { Upload } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { cn } from '../cn';

/** Zona para arrastrar archivos o elegirlos. Validar y subir es tarea de quien la usa. */
export function Dropzone({
  label,
  hint,
  accept,
  disabled = false,
  onFiles,
}: {
  label: ReactNode;
  hint?: ReactNode;
  /** Extensiones admitidas, como en `<input accept>`. */
  accept?: string;
  disabled?: boolean;
  onFiles: (files: File[]) => void;
}) {
  const id = useId();
  const [over, setOver] = useState(false);
  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const files = [...e.dataTransfer.files];
        if (!disabled && files.length > 0) onFiles(files);
      }}
      className={cn(
        'rounded-md border border-dashed transition-colors duration-120',
        over ? 'border-accent bg-accent-subtle' : 'border-line-control',
        disabled && 'opacity-60',
      )}
    >
      <label
        htmlFor={id}
        className="has-focus-visible:outline-accent flex cursor-pointer flex-col items-center gap-1 rounded-md px-4 py-5 text-center text-sm has-focus-visible:outline-2"
      >
        <Upload size={20} strokeWidth={1.5} aria-hidden className="text-ink-3" />
        <span className="font-medium">{label}</span>
        {hint ? <span className="text-ink-3 text-xs">{hint}</span> : null}
        <input
          id={id}
          type="file"
          multiple
          accept={accept}
          disabled={disabled}
          className="sr-only"
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = '';
            if (files.length > 0) onFiles(files);
          }}
        />
      </label>
    </div>
  );
}
