import type { ReactNode } from 'react';
import { BrandMark } from './shell/app-shell';

/** Página fuera de la carcasa: inicio de sesión, acceso denegado o pendiente de rol. */
export function Standalone({ brand, children }: { brand: string; children: ReactNode }) {
  return (
    <main className="bg-sunken grid min-h-dvh place-items-center p-4">
      <div className="border-line-strong bg-surface w-full max-w-110 rounded-lg border p-8">
        <p className="mb-6 flex items-center gap-2 font-semibold">
          <BrandMark />
          {brand}
        </p>
        {children}
      </div>
    </main>
  );
}
