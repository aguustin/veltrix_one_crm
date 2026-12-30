'use client';

import { UiProvider, type UiLabels } from '@crm/ui';
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useMemo, useState, type ReactNode } from 'react';
import { ApiError } from '@/lib/client-api';

function createClient(): QueryClient {
  // Un 403 puede deberse a un cambio de rol: se vuelven a pedir los permisos para ajustar la UI.
  const onError = (error: Error) => {
    if (error instanceof ApiError && error.status === 403)
      void client.invalidateQueries({ queryKey: ['me', 'permissions'] });
  };
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: {
      queries: {
        // Sin conexión se intenta igual: el service worker responde con lo guardado (D17).
        networkMode: 'offlineFirst',
        staleTime: 30_000,
        retry: (count, error) =>
          count < 2 && !(error instanceof ApiError && error.status >= 400 && error.status < 500),
      },
    },
  });
  return client;
}

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(createClient);
  const t = useTranslations('ui');
  const labels = useMemo<UiLabels>(
    () => ({
      close: t('close'),
      cancel: t('cancel'),
      clear: t('clear'),
      remove: t('remove'),
      search: t('search'),
      noResults: t('noResults'),
      loading: t('loading'),
      loadMore: t('loadMore'),
      selectAll: t('selectAll'),
      selectRow: t('selectRow'),
      selected: (count) => t('selected', { count }),
      columns: t('columns'),
      required: t('required'),
      select: t('select'),
      discardTitle: t('discardTitle'),
      discardBody: t('discardBody'),
      discard: t('discard'),
      keepEditing: t('keepEditing'),
      addFilter: t('addFilter'),
      or: t('or'),
      addAlternative: (filter) => t('addAlternative', { filter }),
      apply: t('apply'),
      notifications: t('notifications'),
      editCell: (column) => t('editCell', { column }),
      moveUp: (name) => t('moveUp', { name }),
      moveDown: (name) => t('moveDown', { name }),
      edit: t('edit'),
      save: t('save'),
      empty: t('empty'),
      bold: t('bold'),
      italic: t('italic'),
      bulletList: t('bulletList'),
      orderedList: t('orderedList'),
      link: t('link'),
      linkUrl: t('linkUrl'),
      mention: t('mention'),
    }),
    [t],
  );
  return (
    <QueryClientProvider client={client}>
      <UiProvider labels={labels}>{children}</UiProvider>
    </QueryClientProvider>
  );
}
