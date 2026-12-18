'use client';

import type {
  ProposalCounts,
  ProposalDto,
  ProposalPage,
  ProposalQuery,
  ProposalTemplateDto,
  TermsTemplateDto,
} from '@crm/contracts';
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { api } from './client-api';
import { knownNames } from './customers';
import { useErrors } from './use-errors';

export type ProposalListQuery = Omit<ProposalQuery, 'cursor' | 'limit'>;

export const proposalHref = (id: string) => `/proposals/${id}`;
export const proposalEditHref = (id: string) => `/proposals/${id}/edit`;

export const useProposals = (query: ProposalListQuery, limit = 50, enabled = true) =>
  useInfiniteQuery({
    queryKey: ['proposals', 'list', query, limit],
    queryFn: async ({ pageParam }) => {
      const page = await api<ProposalPage>('proposals/query', {
        method: 'POST',
        body: { ...query, limit, ...(pageParam ? { cursor: pageParam } : {}) },
      });
      for (const r of page.items) knownNames.set(r.owner.id, r.owner.name);
      return page;
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (previous) => previous,
    enabled,
  });

/** Aprobaciones que esperan a quien consulta (contador de la pestaña). */
export const useProposalCounts = (enabled = true) =>
  useQuery({
    queryKey: ['proposals', 'counts'],
    queryFn: () => api<ProposalCounts>('proposals/counts'),
    enabled,
  });

export const useProposal = (id: string) =>
  useQuery({
    queryKey: ['proposal', id],
    queryFn: () => api<ProposalDto>(`proposals/${id}`),
  });

/** Plantillas y condiciones vigentes: las eligen quienes crean propuestas. */
export const useProposalTemplates = () =>
  useQuery({
    queryKey: ['proposal-templates'],
    queryFn: () => api<{ items: ProposalTemplateDto[] }>('settings/proposals/templates'),
    select: (d) => d.items,
    staleTime: 60_000,
  });

export const useTermsTemplates = () =>
  useQuery({
    queryKey: ['terms-templates'],
    queryFn: () => api<{ items: TermsTemplateDto[] }>('settings/proposals/terms'),
    select: (d) => d.items,
    staleTime: 60_000,
  });

export function refreshProposals(client: QueryClient, id?: string): Promise<unknown> {
  return Promise.all([
    client.invalidateQueries({ queryKey: ['proposals'] }),
    client.invalidateQueries({ queryKey: id ? ['proposal', id] : ['proposal'] }),
    // Aceptar o rechazar puede cerrar la oportunidad.
    client.invalidateQueries({ queryKey: ['opportunities'] }),
    client.invalidateQueries({ queryKey: ['opportunity'] }),
  ]);
}

/** Acción que devuelve la propuesta actualizada. */
export function useProposalAction<B extends object>(
  path: (id: string) => string,
  method: 'POST' | 'PUT' = 'POST',
  { quiet = false } = {},
) {
  const client = useQueryClient();
  const { showError } = useErrors();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string } & B) =>
      api<ProposalDto>(path(id), { method, body }),
    onSuccess: (p) => {
      client.setQueryData(['proposal', p.id], p);
      void refreshProposals(client, p.id);
    },
    onError: (error, { id }) => {
      if (!quiet) showError(error);
      void client.invalidateQueries({ queryKey: ['proposal', id], exact: true });
    },
  });
}

/** HTML del documento (el mismo que imprime el PDF), para mostrarlo en un iframe aislado. */
export async function fetchHtml(
  path: string,
  init: { method?: 'GET' | 'POST'; body?: unknown } = {},
): Promise<string> {
  const { method = 'GET', body } = init;
  const csrf =
    document.cookie
      .split('; ')
      .find((c) => c.startsWith('crm_csrf='))
      ?.slice('crm_csrf='.length) ?? '';
  const response = await fetch(`/api/${path}`, {
    method,
    headers: {
      ...(method === 'GET' ? {} : { 'x-csrf-token': csrf, 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(String(response.status));
  return response.text();
}
