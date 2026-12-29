'use client';

import type {
  ApiClientDto,
  CreateApiClient,
  CreateWebhook,
  IntegrationsStatus,
  UpdateApiClient,
  UpdateWebhook,
  WebhookDeliveryDto,
  WebhookDto,
} from '@crm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client-api';
import { useErrors } from './use-errors';

const BASE = 'settings/integrations';
const KEY = ['integrations'];

export const useIntegrationsStatus = () =>
  useQuery({ queryKey: [...KEY, 'status'], queryFn: () => api<IntegrationsStatus>(BASE) });

export const useApiClients = () =>
  useQuery({
    queryKey: [...KEY, 'clients'],
    queryFn: () => api<{ items: ApiClientDto[] }>(`${BASE}/clients`),
    select: (d) => d.items,
  });

export const useWebhooks = () =>
  useQuery({
    queryKey: [...KEY, 'webhooks'],
    queryFn: () => api<{ items: WebhookDto[] }>(`${BASE}/webhooks`),
    select: (d) => d.items,
  });

export function useDeliveries(webhookId: string | null) {
  return useInfiniteQuery({
    queryKey: [...KEY, 'deliveries', webhookId],
    enabled: webhookId !== null,
    queryFn: ({ pageParam }) =>
      api<{ items: WebhookDeliveryDto[]; nextCursor: string | null }>(
        `${BASE}/webhooks/${webhookId}/deliveries${pageParam ? `?cursor=${pageParam}` : ''}`,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    // Las entregas pendientes cambian solas: se refresca mientras el panel está abierto.
    refetchInterval: 10_000,
  });
}

/** Mutación de integraciones: muestra el error y refresca todo lo de la página. */
function useIntegrationMutation<I, O>(fn: (input: I) => Promise<O>, onDone?: (out: O) => void) {
  const client = useQueryClient();
  const { showError } = useErrors();
  return useMutation({
    mutationFn: fn,
    onSuccess: (out) => onDone?.(out),
    onError: showError,
    onSettled: () => client.invalidateQueries({ queryKey: KEY }),
  });
}

export const useCreateApiClient = (onDone?: (c: ApiClientDto) => void) =>
  useIntegrationMutation(
    (body: CreateApiClient) => api<ApiClientDto>(`${BASE}/clients`, { method: 'POST', body }),
    onDone,
  );

export const useUpdateApiClient = (onDone?: (c: ApiClientDto) => void) =>
  useIntegrationMutation(
    ({ id, ...body }: UpdateApiClient & { id: string }) =>
      api<ApiClientDto>(`${BASE}/clients/${id}`, { method: 'PATCH', body }),
    onDone,
  );

export const useRevokeApiClient = () =>
  useIntegrationMutation((id: string) =>
    api<ApiClientDto>(`${BASE}/clients/${id}/revoke`, { method: 'POST' }),
  );

type WithSecret = WebhookDto & { secret: string };

export const useCreateWebhook = (onDone?: (w: WithSecret) => void) =>
  useIntegrationMutation(
    (body: CreateWebhook) => api<WithSecret>(`${BASE}/webhooks`, { method: 'POST', body }),
    onDone,
  );

export const useUpdateWebhook = (onDone?: (w: WebhookDto) => void) =>
  useIntegrationMutation(
    ({ id, ...body }: UpdateWebhook & { id: string }) =>
      api<WebhookDto>(`${BASE}/webhooks/${id}`, { method: 'PATCH', body }),
    onDone,
  );

export const useRotateSecret = (onDone?: (w: WithSecret) => void) =>
  useIntegrationMutation(
    (id: string) => api<WithSecret>(`${BASE}/webhooks/${id}/rotate-secret`, { method: 'POST' }),
    onDone,
  );

export const useDeleteWebhook = () =>
  useIntegrationMutation((id: string) => api<void>(`${BASE}/webhooks/${id}`, { method: 'DELETE' }));

export const usePingWebhook = (onDone?: () => void) =>
  useIntegrationMutation(
    (id: string) => api<WebhookDeliveryDto>(`${BASE}/webhooks/${id}/ping`, { method: 'POST' }),
    onDone,
  );

export const useRedeliver = () =>
  useIntegrationMutation(({ id, deliveryId }: { id: string; deliveryId: string }) =>
    api<WebhookDeliveryDto>(`${BASE}/webhooks/${id}/deliveries/${deliveryId}/redeliver`, {
      method: 'POST',
    }),
  );
