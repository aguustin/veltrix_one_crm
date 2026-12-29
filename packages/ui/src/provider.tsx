'use client';

import { Tooltip } from 'radix-ui';
import { createContext, useContext, type ReactNode } from 'react';
import { Toaster } from './components/toast';

/** Textos internos de los componentes. La aplicación los traduce: este paquete no tiene idioma. */
export interface UiLabels {
  close: string;
  cancel: string;
  clear: string;
  remove: string;
  search: string;
  noResults: string;
  loading: string;
  loadMore: string;
  selectAll: string;
  selectRow: string;
  selected: (count: number) => string;
  columns: string;
  required: string;
  select: string;
  discardTitle: string;
  discardBody: string;
  discard: string;
  keepEditing: string;
  addFilter: string;
  /** Une las alternativas de un grupo: "A o B". */
  or: string;
  /** Agrega otra alternativa al filtro. */
  addAlternative: (filter: string) => string;
  apply: string;
  notifications: string;
  editCell: (column: string) => string;
  moveUp: (name: string) => string;
  moveDown: (name: string) => string;
  edit: string;
  save: string;
  empty: string;
  bold: string;
  italic: string;
  bulletList: string;
  orderedList: string;
  link: string;
  linkUrl: string;
  /** E13: lista de personas para mencionar. */
  mention: string;
}

const LabelsContext = createContext<UiLabels | null>(null);

export function useUiLabels(): UiLabels {
  const labels = useContext(LabelsContext);
  if (!labels) throw new Error('Falta <UiProvider>');
  return labels;
}

export function UiProvider({ labels, children }: { labels: UiLabels; children: ReactNode }) {
  return (
    <LabelsContext.Provider value={labels}>
      <Tooltip.Provider delayDuration={400}>
        {children}
        <Toaster />
      </Tooltip.Provider>
    </LabelsContext.Provider>
  );
}
