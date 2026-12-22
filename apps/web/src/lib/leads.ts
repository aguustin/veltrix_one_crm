'use client';

import type { LeadDto, LeadPage, LeadQuery, LeadStatusDto } from '@crm/contracts';
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { useWithRequirements } from '@/components/requirements-gate';
import { api } from './client-api';
import { knownNames, useLookups } from './customers';
import { useErrors } from './use-errors';

export type LeadListQuery = Omit<LeadQuery, 'cursor' | 'limit'>;

export const useLeads = (query: LeadListQuery, limit = 50, enabled = true) =>
  useInfiniteQuery({
    queryKey: ['leads', query, limit],
    enabled,
    queryFn: async ({ pageParam }) => {
      const page = await api<LeadPage>('leads/query', {
        method: 'POST',
        body: { ...query, limit, ...(pageParam ? { cursor: pageParam } : {}) },
      });
      for (const r of page.items) {
        knownNames.set(r.id, r.name);
        knownNames.set(r.owner.id, r.owner.name);
      }
      return page;
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (previous) => previous,
  });

export const useLead = (id: string) =>
  useQuery({
    queryKey: ['lead', id],
    queryFn: async () => {
      const lead = await api<LeadDto>(`leads/${id}`);
      knownNames.set(lead.id, lead.name);
      return lead;
    },
  });

/** Estados del ciclo de vida, en su orden. */
export function useLeadStatuses(): LeadStatusDto[] {
  const { data } = useLookups();
  return data?.leadStatuses ?? [];
}

/** Vuelve a pedir listados y todo lo de una ficha (o de todas). */
export function refreshLeads(client: QueryClient, id?: string): Promise<unknown> {
  return Promise.all([
    client.invalidateQueries({ queryKey: ['leads'] }),
    client.invalidateQueries({ queryKey: id ? ['lead', id] : ['lead'] }),
    client.invalidateQueries({ queryKey: ['search'] }),
  ]);
}

/**
 * Una acción sobre un lead que devuelve el lead actualizado (editar, cambiar de estado, descartar,
 * reabrir). Quien la llama recibe el error si falla.
 */
export function useLeadAction<B extends object>(
  path: (id: string) => string,
  method: 'POST' | 'PATCH' = 'POST',
) {
  const client = useQueryClient();
  const withRequirements = useWithRequirements();
  const { showError } = useErrors();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string } & B) =>
      method === 'PATCH'
        ? api<LeadDto>(path(id), { method, body })
        : withRequirements('lead', id, (version) =>
            api<LeadDto>(path(id), { method, body: version ? { ...body, version } : body }),
          ),
    onSuccess: (lead) => {
      client.setQueryData(['lead', lead.id], lead);
      void refreshLeads(client, lead.id);
    },
    onError: (error, { id }) => {
      showError(error);
      void client.invalidateQueries({ queryKey: ['lead', id], exact: true });
    },
  });
}

export const leadHref = (id: string) => `/leads/${id}`;
