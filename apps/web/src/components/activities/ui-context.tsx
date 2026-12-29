'use client';

import type { ActivityDto, ActivityRow } from '@crm/contracts';
import { createContext, useContext } from 'react';
import type { Draft, NamedRecord } from './draft';

/** Paneles y diálogos de actividades, disponibles desde cualquier pantalla. */
export interface ActivityUi {
  open: (id: string, tab?: PanelTab) => void;
  /** Sin registros indicados se propone el de la ficha abierta. */
  create: (initial?: Partial<Draft>) => void;
  edit: (activity: ActivityDto) => void;
  /** Completa o vuelve a pendiente. De una llamada o reunión pide el resultado. */
  toggle: (activity: ActivityRow) => void;
  remove: (activity: ActivityRow, onDone?: () => void) => void;
  note: () => void;
  /** Se inició una llamada: al volver, se ofrece registrarla. */
  called: (record: NamedRecord) => void;
}
export type PanelTab = 'details' | 'context' | 'history' | 'comments';

export const ActivityUiContext = createContext<ActivityUi | null>(null);

export function useActivityUi(): ActivityUi {
  const value = useContext(ActivityUiContext);
  if (!value) throw new Error('Falta <ActivityUiProvider>');
  return value;
}
