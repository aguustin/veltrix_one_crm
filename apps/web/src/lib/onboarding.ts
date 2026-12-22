'use client';

import type {
  DemoResult,
  OnboardingState,
  SectorTemplate,
  SectorTemplateDto,
  TemplateResult,
} from '@crm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { api } from './client-api';
import { useErrors } from './use-errors';

const KEY = ['onboarding'];

export const useOnboarding = () =>
  useQuery({ queryKey: KEY, queryFn: () => api<OnboardingState>('onboarding'), staleTime: 30_000 });

export const useSectorTemplates = () =>
  useQuery({
    queryKey: [...KEY, 'templates'],
    queryFn: () => api<{ items: SectorTemplateDto[] }>('onboarding/templates'),
    select: (d) => d.items,
    staleTime: Infinity,
  });

/** Cambios que alteran la configuración o los datos: se refresca todo lo que depende de ellos. */
function useRefresh() {
  const client = useQueryClient();
  const router = useRouter();
  return async () => {
    await client.invalidateQueries();
    router.refresh();
  };
}

export function useApplyTemplate() {
  const refresh = useRefresh();
  const { showError } = useErrors();
  return useMutation({
    mutationFn: (template: SectorTemplate) =>
      api<TemplateResult>('onboarding/template', { method: 'POST', body: { template } }),
    onSuccess: refresh,
    onError: showError,
  });
}

export function useDemoData() {
  const refresh = useRefresh();
  const { showError } = useErrors();
  const load = useMutation({
    mutationFn: () => api<DemoResult>('onboarding/demo', { method: 'POST' }),
    onSuccess: refresh,
    onError: showError,
  });
  const remove = useMutation({
    mutationFn: () => api<DemoResult>('onboarding/demo', { method: 'DELETE' }),
    onSuccess: refresh,
    onError: showError,
  });
  return { load, remove };
}

export function useCompleteOnboarding() {
  const client = useQueryClient();
  const { showError } = useErrors();
  return useMutation({
    mutationFn: () => api<OnboardingState>('onboarding/complete', { method: 'POST' }),
    onSuccess: (state) => client.setQueryData(KEY, state),
    onError: showError,
  });
}

export function useDismissChecklist() {
  const client = useQueryClient();
  const { showError } = useErrors();
  return useMutation({
    mutationFn: () => api<OnboardingState>('onboarding/checklist/dismiss', { method: 'POST' }),
    onSuccess: (state) => client.setQueryData(KEY, state),
    onError: showError,
  });
}

/** Marca un recorrido como visto; si falla, sólo se vuelve a mostrar la próxima vez. */
export function useTourSeen() {
  const client = useQueryClient();
  return (tour: string) => {
    client.setQueryData<OnboardingState>(KEY, (s) =>
      s ? { ...s, toursSeen: [...s.toursSeen, tour] } : s,
    );
    void api(`onboarding/tours/${tour}`, { method: 'POST' }).catch(() => undefined);
  };
}
