'use client';

import type {
  CreateWhatsAppNumber,
  SendWhatsApp,
  StartWhatsApp,
  UpdateEmailLinks,
  UpdateWhatsAppConsent,
  UpdateWhatsAppNumber,
  WhatsAppConversationDto,
  WhatsAppConversationQuery,
  WhatsAppConversationRow,
  WhatsAppNumberDto,
  WhatsAppSender,
  WhatsAppSettings,
  WhatsAppTemplateDto,
} from '@crm/contracts';
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { api } from './client-api';

/** Abre la conversación en Comunicación → WhatsApp. */
export const conversationHref = (id: string) => `/communication?tab=whatsapp&wa=${id}`;

const params = (q: Record<string, unknown>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null) s.set(k, String(v));
  return s.toString();
};

const refresh = (client: QueryClient) =>
  client.invalidateQueries({ queryKey: ['whatsapp', 'list'] });

export const useConversations = (
  query: Omit<WhatsAppConversationQuery, 'cursor' | 'limit'>,
  enabled = true,
) =>
  useInfiniteQuery({
    queryKey: ['whatsapp', 'list', query],
    queryFn: ({ pageParam }) =>
      api<{ items: WhatsAppConversationRow[]; nextCursor: string | null }>(
        `whatsapp/conversations?${params({ ...query, cursor: pageParam ?? undefined })}`,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (previous) => previous,
    enabled,
  });

export function useConversation(id: string | null) {
  const client = useQueryClient();
  return useQuery({
    queryKey: ['whatsapp', 'conversation', id],
    queryFn: async () => {
      const c = await api<WhatsAppConversationDto>(`whatsapp/conversations/${id}`);
      // Abrirla la marca como leída: la lista se actualiza si la mostraba sin leer.
      const unread = client
        .getQueriesData<{ pages: { items: WhatsAppConversationRow[] }[] }>({
          queryKey: ['whatsapp', 'list'],
        })
        .some(([, data]) =>
          data?.pages.some((p) => p.items.some((r) => r.id === c.id && r.unreadCount > 0)),
        );
      if (unread) void refresh(client);
      return c;
    },
    enabled: Boolean(id),
    // Los estados (entregado, leído) y las respuestas llegan solos: se consulta mientras está abierta.
    refetchInterval: 10_000,
  });
}

export const useWhatsAppSender = (enabled = true) =>
  useQuery({
    queryKey: ['whatsapp', 'sender'],
    queryFn: () => api<WhatsAppSender>('whatsapp/sender'),
    select: (r) => r.numbers,
    enabled,
  });

export const useWhatsAppTemplates = (numberId: string | null) =>
  useQuery({
    queryKey: ['whatsapp', 'templates', numberId],
    queryFn: () => api<{ items: WhatsAppTemplateDto[] }>(`whatsapp/numbers/${numberId}/templates`),
    select: (r) => r.items,
    enabled: Boolean(numberId),
  });

function useConversationMutation<T>(fn: (input: T) => Promise<WhatsAppConversationDto>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (c) => {
      client.setQueryData(['whatsapp', 'conversation', c.id], c);
      void refresh(client);
    },
  });
}

export const useStartConversation = () =>
  useConversationMutation((body: StartWhatsApp) =>
    api<WhatsAppConversationDto>('whatsapp/conversations', { method: 'POST', body }),
  );

export const useSendWhatsApp = () =>
  useConversationMutation(({ id, body }: { id: string; body: SendWhatsApp }) =>
    api<WhatsAppConversationDto>(`whatsapp/conversations/${id}/messages`, {
      method: 'POST',
      body,
    }),
  );

export const useUpdateConversationLinks = () =>
  useConversationMutation(({ id, ...body }: UpdateEmailLinks & { id: string }) =>
    api<WhatsAppConversationDto>(`whatsapp/conversations/${id}/links`, { method: 'PATCH', body }),
  );

export const useUpdateConsent = () =>
  useConversationMutation(({ id, body }: { id: string; body: UpdateWhatsAppConsent }) =>
    api<WhatsAppConversationDto>(`whatsapp/conversations/${id}/consent`, { method: 'PUT', body }),
  );

export const whatsappFileUrl = (conversationId: string, fileId: string) =>
  api<{ url: string }>(`whatsapp/conversations/${conversationId}/files/${fileId}`);

// ── Configuración ──────────────────────────────────────────────
const SETTINGS = ['whatsapp', 'settings'];

export const useWhatsAppSettings = (enabled = true) =>
  useQuery({
    queryKey: SETTINGS,
    queryFn: () => api<WhatsAppSettings>('settings/whatsapp'),
    enabled,
  });

export function useSaveWhatsAppNumber() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      ...body
    }: ({ id: string } & UpdateWhatsAppNumber) | ({ id?: undefined } & CreateWhatsAppNumber)) =>
      id
        ? api<WhatsAppNumberDto>(`settings/whatsapp/numbers/${id}`, { method: 'PATCH', body })
        : api<WhatsAppNumberDto>('settings/whatsapp/numbers', { method: 'POST', body }),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: SETTINGS });
      void client.invalidateQueries({ queryKey: ['whatsapp', 'sender'] });
    },
  });
}

export function useSyncWhatsAppTemplates() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api<{ count: number }>(`settings/whatsapp/numbers/${id}/sync`, { method: 'POST' }),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: SETTINGS });
      void client.invalidateQueries({ queryKey: ['whatsapp', 'templates'] });
    },
  });
}
