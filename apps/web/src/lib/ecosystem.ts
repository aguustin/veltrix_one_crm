'use client';

import type {
  CustomerEcosystemDto,
  HandoffDto,
  HandoffTarget,
  PurchaseSummaryDto,
  SubjectCandidate,
  SupportSummaryDto,
} from '@crm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client-api';

/** E17: vínculo con la identidad global y datos de otros productos Veltrix. */
export const useCustomerEcosystem = (id: string) =>
  useQuery({
    queryKey: ['ecosystem', 'customer', id],
    queryFn: () => api<CustomerEcosystemDto>(`customers/${id}/ecosystem`),
    staleTime: 60_000,
  });

export const useSubjectCandidates = (id: string, q: string) =>
  useQuery({
    queryKey: ['ecosystem', 'candidates', id, q],
    queryFn: () =>
      api<{ items: SubjectCandidate[] }>(
        `customers/${id}/ecosystem/candidates?q=${encodeURIComponent(q)}`,
      ),
    enabled: q.trim().length >= 2,
  });

export function useLinkSubject(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (subjectId: string) =>
      api<CustomerEcosystemDto>(`customers/${id}/ecosystem/link`, {
        method: 'POST',
        body: { subjectId },
      }),
    onSuccess: (data) => {
      client.setQueryData(['ecosystem', 'customer', id], data);
      void client.invalidateQueries({ queryKey: ['ecosystem', 'live', id] });
    },
  });
}

export function useUnlinkSubject(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api<CustomerEcosystemDto>(`customers/${id}/ecosystem/link`, { method: 'DELETE' }),
    onSuccess: (data) => {
      client.setQueryData(['ecosystem', 'customer', id], data);
      void client.invalidateQueries({ queryKey: ['ecosystem', 'live', id] });
    },
  });
}

/** Consultas en vivo: no se guardan en el CRM (sólo en la caché del navegador, 1 min). */
export const useSupportSummary = (id: string, enabled: boolean) =>
  useQuery({
    queryKey: ['ecosystem', 'live', id, 'support'],
    queryFn: () => api<SupportSummaryDto>(`customers/${id}/ecosystem/support`),
    enabled,
    staleTime: 60_000,
  });

export const usePurchaseSummary = (id: string, enabled: boolean) =>
  useQuery({
    queryKey: ['ecosystem', 'live', id, 'purchases'],
    queryFn: () => api<PurchaseSummaryDto>(`customers/${id}/ecosystem/purchases`),
    enabled,
    staleTime: 60_000,
  });

export const useHandoffs = (opportunityId: string, enabled = true) =>
  useQuery({
    queryKey: ['ecosystem', 'handoffs', opportunityId],
    queryFn: () => api<{ items: HandoffDto[] }>(`opportunities/${opportunityId}/handoffs`),
    enabled,
  });

export function useCreateHandoff(opportunityId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (target: HandoffTarget) =>
      api<{ items: HandoffDto[] }>(`opportunities/${opportunityId}/handoffs`, {
        method: 'POST',
        body: { target },
      }),
    onSuccess: (data) => {
      client.setQueryData(['ecosystem', 'handoffs', opportunityId], data);
      void client.invalidateQueries({ queryKey: ['ecosystem', 'customer'] });
    },
  });
}
