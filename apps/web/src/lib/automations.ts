'use client';

import type {
  AutomationRuleDto,
  AutomationRuleRow,
  AutomationRunDto,
  AutomationRunPage,
  EnrollmentDto,
  PoolDto,
  RuleImpact,
  SaveAutomationRule,
  SavePool,
  SaveSequence,
  SequenceDto,
  SequenceRow,
  TestRuleResult,
} from '@crm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client-api';

export const ruleHref = (id: string) => `/automations/rules/${id}`;
export const sequenceHref = (id: string) => `/automations/sequences/${id}`;

const params = (q: Record<string, unknown>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(q))
    if (v !== undefined && v !== null && v !== '') s.set(k, String(v));
  return s.toString();
};

// ── Reglas ─────────────────────────────────────────────────────
export const useRules = (query: { status?: string; entityType?: string; q?: string } = {}) =>
  useQuery({
    queryKey: ['automation-rules', query],
    queryFn: () => api<{ items: AutomationRuleRow[] }>(`automations/rules?${params(query)}`),
    select: (r) => r.items,
    placeholderData: (previous) => previous,
  });

export const useRule = (id: string | null) =>
  useQuery({
    queryKey: ['automation-rule', id],
    queryFn: () => api<AutomationRuleDto>(`automations/rules/${id}`),
    enabled: Boolean(id),
  });

export const useRuleImpact = (id: string | null, enabled: boolean) =>
  useQuery({
    queryKey: ['automation-rule', id, 'impact'],
    queryFn: () => api<RuleImpact>(`automations/rules/${id}/impact`),
    enabled: Boolean(id) && enabled,
  });

export function useSaveRule() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: SaveAutomationRule & { id?: string }) =>
      api<AutomationRuleDto>(id ? `automations/rules/${id}` : 'automations/rules', {
        method: id ? 'PUT' : 'POST',
        body,
      }),
    onSuccess: (r) => {
      client.setQueryData(['automation-rule', r.id], r);
      void client.invalidateQueries({ queryKey: ['automation-rules'] });
    },
  });
}

export function useRuleStatus() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      action,
      version,
    }: {
      id: string;
      action: 'activate' | 'pause';
      version: number;
    }) =>
      api<AutomationRuleDto>(`automations/rules/${id}/${action}`, {
        method: 'POST',
        body: { version },
      }),
    onSuccess: (r) => {
      client.setQueryData(['automation-rule', r.id], r);
      void client.invalidateQueries({ queryKey: ['automation-rules'] });
      void client.invalidateQueries({ queryKey: ['automation-runs'] });
    },
  });
}

export function useDeleteRule() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>(`automations/rules/${id}`, { method: 'DELETE' }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ['automation-rules'] }),
  });
}

export const testRule = (body: { rule: Omit<SaveAutomationRule, 'version'>; recordId: string }) =>
  api<TestRuleResult>('automations/rules/test', { method: 'POST', body });

// ── Ejecuciones ────────────────────────────────────────────────
export const useRuns = (
  query: { ruleId?: string; status?: string; entityId?: string },
  limit = 50,
) =>
  useInfiniteQuery({
    queryKey: ['automation-runs', query, limit],
    queryFn: ({ pageParam }) =>
      api<AutomationRunPage>(
        `automations/runs?${params({ ...query, limit, cursor: pageParam ?? undefined })}`,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (previous) => previous,
  });

export const useRun = (id: string | null) =>
  useQuery({
    queryKey: ['automation-run', id],
    queryFn: () => api<AutomationRunDto>(`automations/runs/${id}`),
    enabled: Boolean(id),
  });

export function useRetryRun() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api<AutomationRunDto>(`automations/runs/${id}/retry`, { method: 'POST' }),
    onSuccess: (r) => {
      client.setQueryData(['automation-run', r.id], r);
      void client.invalidateQueries({ queryKey: ['automation-runs'] });
    },
  });
}

// ── Secuencias ─────────────────────────────────────────────────
export const useSequences = (enabled = true) =>
  useQuery({
    queryKey: ['sequences'],
    queryFn: () => api<{ items: SequenceRow[] }>('automations/sequences'),
    select: (r) => r.items,
    enabled,
  });

export const useSequence = (id: string | null) =>
  useQuery({
    queryKey: ['sequence', id],
    queryFn: () => api<SequenceDto>(`automations/sequences/${id}`),
    enabled: Boolean(id),
  });

export function useSaveSequence() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: SaveSequence & { id?: string }) =>
      api<SequenceDto>(id ? `automations/sequences/${id}` : 'automations/sequences', {
        method: id ? 'PUT' : 'POST',
        body,
      }),
    onSuccess: (s) => {
      client.setQueryData(['sequence', s.id], s);
      void client.invalidateQueries({ queryKey: ['sequences'] });
    },
  });
}

export function useSequenceStatus() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      status,
      version,
    }: {
      id: string;
      status: 'active' | 'paused';
      version: number;
    }) =>
      api<SequenceDto>(`automations/sequences/${id}/status`, {
        method: 'PATCH',
        body: { status, version },
      }),
    onSuccess: (s) => {
      client.setQueryData(['sequence', s.id], s);
      void client.invalidateQueries({ queryKey: ['sequences'] });
      void client.invalidateQueries({ queryKey: ['enrollments'] });
    },
  });
}

export function useDeleteSequence() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>(`automations/sequences/${id}`, { method: 'DELETE' }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ['sequences'] }),
  });
}

export const useEnrollments = (query: { sequenceId?: string; recordId?: string }, enabled = true) =>
  useQuery({
    queryKey: ['enrollments', query],
    queryFn: () =>
      api<{ items: EnrollmentDto[] }>(`automations/sequences/enrollments?${params(query)}`),
    select: (r) => r.items,
    enabled: enabled && Boolean(query.sequenceId || query.recordId),
  });

export function useEnroll() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: { sequenceId: string; recordId: string }) =>
      api<EnrollmentDto>('automations/sequences/enrollments', { method: 'POST', body }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['enrollments'] });
      void client.invalidateQueries({ queryKey: ['sequences'] });
    },
  });
}

export function useExitEnrollment() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api<EnrollmentDto>(`automations/sequences/enrollments/${id}/exit`, { method: 'POST' }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['enrollments'] });
      void client.invalidateQueries({ queryKey: ['sequences'] });
    },
  });
}

// ── Reparto de leads ───────────────────────────────────────────
export const usePools = (enabled = true) =>
  useQuery({
    queryKey: ['assignment-pools'],
    queryFn: () => api<{ items: PoolDto[] }>('automations/pools'),
    select: (r) => r.items,
    enabled,
  });

export function useSavePool() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: SavePool & { id?: string }) =>
      api<PoolDto>(id ? `automations/pools/${id}` : 'automations/pools', {
        method: id ? 'PUT' : 'POST',
        body,
      }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ['assignment-pools'] }),
  });
}

export function useDeletePool() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>(`automations/pools/${id}`, { method: 'DELETE' }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ['assignment-pools'] }),
  });
}
