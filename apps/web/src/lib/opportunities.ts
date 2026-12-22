'use client';

import type {
  OpportunityBoard,
  OpportunityBoardQuery,
  OpportunityDto,
  OpportunityPage,
  OpportunityQuery,
  PipelineDto,
  PipelineStageDto,
} from '@crm/contracts';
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

export type OpportunityListQuery = Omit<OpportunityQuery, 'cursor' | 'limit'>;

const remember = (page: { items: OpportunityPage['items'] }) => {
  for (const r of page.items) {
    knownNames.set(r.id, r.name);
    knownNames.set(r.owner.id, r.owner.name);
  }
};

export const useOpportunities = (query: OpportunityListQuery, limit = 50, enabled = true) =>
  useInfiniteQuery({
    queryKey: ['opportunities', 'list', query, limit],
    queryFn: async ({ pageParam }) => {
      const page = await api<OpportunityPage>('opportunities/query', {
        method: 'POST',
        body: { ...query, limit, ...(pageParam ? { cursor: pageParam } : {}) },
      });
      remember(page);
      return page;
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (previous) => previous,
    enabled,
  });

export type BoardQuery = Omit<OpportunityBoardQuery, 'perStage'>;

export const boardKey = (query: BoardQuery) => ['opportunities', 'board', query];

export const useBoard = (query: BoardQuery | null) =>
  useQuery({
    queryKey: boardKey(query ?? ({} as BoardQuery)),
    queryFn: async () => {
      const board = await api<OpportunityBoard>('opportunities/board', {
        method: 'POST',
        body: query,
      });
      for (const s of board.stages) remember(s);
      return board;
    },
    enabled: query !== null,
    placeholderData: (previous) => previous,
  });

export const useOpportunity = (id: string) =>
  useQuery({
    queryKey: ['opportunity', id],
    queryFn: async () => {
      const o = await api<OpportunityDto>(`opportunities/${id}`);
      knownNames.set(o.id, o.name);
      return o;
    },
  });

/** Pipelines en orden, con sus etapas; incluye los archivados. */
export function usePipelines(): PipelineDto[] {
  const { data } = useLookups();
  return data?.pipelines ?? [];
}

/** Etapa por id, en cualquier pipeline. */
export function useStageOf(): (id: string | null | undefined) => PipelineStageDto | undefined {
  const pipelines = usePipelines();
  return (id) => {
    for (const p of pipelines) {
      const found = p.stages.find((s) => s.id === id);
      if (found) return found;
    }
    return undefined;
  };
}

/** Etapas abiertas vigentes de un pipeline (más la actual, si está archivada). */
export const openStages = (pipeline: PipelineDto | undefined, current?: string) =>
  (pipeline?.stages ?? []).filter(
    (s) => s.category === 'open' && (!s.isArchived || s.id === current),
  );

/** Vuelve a pedir listados, tableros, resúmenes y la ficha (o todas). */
export function refreshOpportunities(client: QueryClient, id?: string): Promise<unknown> {
  return Promise.all([
    client.invalidateQueries({ queryKey: ['opportunities'] }),
    client.invalidateQueries({ queryKey: id ? ['opportunity', id] : ['opportunity'] }),
    client.invalidateQueries({ queryKey: ['search'] }),
  ]);
}

/** Una acción que devuelve la oportunidad actualizada. Quien la llama recibe el error si falla. */
export function useOpportunityAction<B extends object>(
  path: (id: string) => string,
  method: 'POST' | 'PATCH' = 'POST',
  /** Quien llama muestra los errores (por ejemplo, en los campos del formulario). */
  { quiet = false } = {},
) {
  const client = useQueryClient();
  const withRequirements = useWithRequirements();
  const { showError } = useErrors();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string } & B) =>
      method === 'PATCH'
        ? api<OpportunityDto>(path(id), { method, body })
        : withRequirements('opportunity', id, (version) =>
            api<OpportunityDto>(path(id), { method, body: version ? { ...body, version } : body }),
          ),
    onSuccess: (o) => {
      client.setQueryData(['opportunity', o.id], o);
      void refreshOpportunities(client, o.id);
    },
    onError: (error, { id }) => {
      if (!quiet) showError(error);
      void client.invalidateQueries({ queryKey: ['opportunity', id], exact: true });
    },
  });
}

export const opportunityHref = (id: string) => `/opportunities/${id}`;
