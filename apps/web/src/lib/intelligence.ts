'use client';

import type {
  DismissSuggestion,
  IntelligenceSettings,
  NextActionDto,
  SuggestionEntity,
} from '@crm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client-api';

/** E18: próxima acción sugerida. `version` cambia con el registro y fuerza la consulta. */
export const useNextActions = (entity: SuggestionEntity, id: string, version: string) =>
  useQuery({
    queryKey: ['suggestions', entity, id, version],
    queryFn: () =>
      api<{ items: NextActionDto[] }>(`suggestions/next-actions?entity=${entity}&id=${id}`),
  });

export function useDismissSuggestion() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: DismissSuggestion) =>
      api('suggestions/dismissals', { method: 'POST', body }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['suggestions'] }),
  });
}

export const useIntelligenceSettings = () =>
  useQuery({
    queryKey: ['settings', 'intelligence'],
    queryFn: () => api<IntelligenceSettings>('settings/intelligence'),
  });

export function useSaveIntelligenceSettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: IntelligenceSettings) =>
      api<IntelligenceSettings>('settings/intelligence', { method: 'PUT', body }),
    onSuccess: (data) => client.setQueryData(['settings', 'intelligence'], data),
  });
}
