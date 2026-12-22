'use client';

import type {
  HealthDto,
  RenewalPage,
  RenewalQuery,
  RenewalSettings,
  ServiceCandidates,
  ServiceDto,
  ServicePage,
  ServiceQuery,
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

export const serviceHref = (id: string) => `/renewals/services/${id}`;

const params = (q: Record<string, unknown>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null) s.set(k, String(v));
  return s.toString();
};

export const useServices = (
  query: Omit<ServiceQuery, 'cursor' | 'limit'>,
  limit = 50,
  enabled = true,
) =>
  useInfiniteQuery({
    queryKey: ['services', 'list', query, limit],
    queryFn: async ({ pageParam }) => {
      const page = await api<ServicePage>(
        `services?${params({ ...query, limit, cursor: pageParam ?? undefined })}`,
      );
      for (const r of page.items) knownNames.set(r.owner.id, r.owner.name);
      return page;
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (previous) => previous,
    enabled,
  });

export const useRenewals = (
  query: Omit<RenewalQuery, 'cursor' | 'limit'>,
  limit = 50,
  enabled = true,
) =>
  useInfiniteQuery({
    queryKey: ['services', 'renewals', query, limit],
    queryFn: ({ pageParam }) =>
      api<RenewalPage>(`renewals?${params({ ...query, limit, cursor: pageParam ?? undefined })}`),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (previous) => previous,
    enabled,
  });

export const useService = (id: string) =>
  useQuery({ queryKey: ['service', id], queryFn: () => api<ServiceDto>(`services/${id}`) });

export const useServiceCandidates = (opportunityId: string) =>
  useQuery({
    queryKey: ['services', 'candidates', opportunityId],
    queryFn: () =>
      api<ServiceCandidates>(
        `services/candidates?opportunityId=${encodeURIComponent(opportunityId)}`,
      ),
  });

export const useHealth = (partyId: string, enabled = true) =>
  useQuery({
    queryKey: ['health', partyId],
    queryFn: () => api<HealthDto>(`customers/${partyId}/health`),
    enabled,
  });

export const useRenewalSettings = (enabled = true) =>
  useQuery({
    queryKey: ['renewal-settings'],
    queryFn: () => api<RenewalSettings>('renewals/settings'),
    enabled,
    staleTime: 60_000,
  });

export function refreshServices(client: QueryClient, id?: string): Promise<unknown> {
  return Promise.all([
    client.invalidateQueries({ queryKey: ['services'] }),
    client.invalidateQueries({ queryKey: id ? ['service', id] : ['service'] }),
    client.invalidateQueries({ queryKey: ['health'] }),
    client.invalidateQueries({ queryKey: ['customer'] }),
    client.invalidateQueries({ queryKey: ['opportunities'] }),
    client.invalidateQueries({ queryKey: ['opportunity'] }),
    client.invalidateQueries({ queryKey: ['home'] }),
    client.invalidateQueries({ queryKey: ['trash'] }),
  ]);
}

/** Acción sobre un servicio o una renovación; devuelve la ficha actualizada. */
export function useServiceAction<V extends Record<string, unknown>>(
  path: (id: string) => string,
  method: 'POST' | 'PATCH' | 'PUT' = 'POST',
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: V & { id: string }) =>
      api<ServiceDto>(path(id), { method, body }),
    onSuccess: (s) => {
      client.setQueryData(['service', s.id], s);
      void refreshServices(client, s.id);
    },
  });
}
