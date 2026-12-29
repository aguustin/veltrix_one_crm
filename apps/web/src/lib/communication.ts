'use client';

import type {
  CommunicationSettings,
  ComposeContext,
  ComposeContextQuery,
  ComposeEmail,
  EmailTemplateDto,
  EmailTemplateQuery,
  EmailThreadDto,
  EmailThreadQuery,
  EmailThreadRow,
  MyMailSettings,
  RenderTemplate,
  RenderedTemplate,
  RichTextNode,
  UpdateEmailLinks,
} from '@crm/contracts';
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { api } from './client-api';

/** Abre el hilo en Comunicación. */
export const threadHref = (id: string) => `/communication?thread=${id}`;

const params = (q: Record<string, unknown>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null) s.set(k, String(v));
  return s.toString();
};

export const useThreads = (query: Omit<EmailThreadQuery, 'cursor' | 'limit'>, limit = 30) =>
  useInfiniteQuery({
    queryKey: ['emails', 'list', query, limit],
    queryFn: ({ pageParam }) =>
      api<{ items: EmailThreadRow[]; nextCursor: string | null }>(
        `emails?${params({ ...query, limit, cursor: pageParam ?? undefined })}`,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (previous) => previous,
  });

export const useThread = (id: string | null) =>
  useQuery({
    queryKey: ['email', id],
    queryFn: () => api<EmailThreadDto>(`emails/${id}`),
    enabled: Boolean(id),
  });

export const useComposeContext = (query: ComposeContextQuery, enabled = true) =>
  useQuery({
    queryKey: ['emails', 'context', query],
    queryFn: () => api<ComposeContext>(`emails/compose-context?${params(query)}`),
    enabled,
  });

export const useTemplates = (query: EmailTemplateQuery = {}, enabled = true) =>
  useQuery({
    queryKey: ['email-templates', query],
    queryFn: () => api<{ items: EmailTemplateDto[] }>(`email-templates?${params(query)}`),
    select: (r) => r.items,
    enabled,
  });

export const renderTemplate = (body: RenderTemplate) =>
  api<RenderedTemplate>('email-templates/render', { method: 'POST', body });

export const useCommunicationSettings = (enabled = true) =>
  useQuery({
    queryKey: ['communication-settings'],
    queryFn: () => api<CommunicationSettings>('communication/settings'),
    enabled,
  });

export const useMyMail = (enabled = true) =>
  useQuery({
    queryKey: ['communication-me'],
    queryFn: () => api<MyMailSettings>('communication/me'),
    enabled,
    staleTime: 60_000,
  });

/** Un correo cambia la bitácora y las métricas de los registros vinculados. */
export function refreshEmails(client: QueryClient): Promise<unknown> {
  return Promise.all([
    client.invalidateQueries({ queryKey: ['emails'] }),
    client.invalidateQueries({ queryKey: ['email'] }),
    client.invalidateQueries({ queryKey: ['timeline'] }),
    client.invalidateQueries({ queryKey: ['activities'] }),
    client.invalidateQueries({ queryKey: ['customer'] }),
    client.invalidateQueries({ queryKey: ['lead'] }),
    client.invalidateQueries({ queryKey: ['opportunity'] }),
    client.invalidateQueries({ queryKey: ['proposal'] }),
    client.invalidateQueries({ queryKey: ['proposals'] }),
  ]);
}

export function useSendEmail() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: ComposeEmail) => api<EmailThreadDto>('emails', { method: 'POST', body }),
    onSuccess: (t) => {
      client.setQueryData(['email', t.id], t);
      void refreshEmails(client);
    },
  });
}

export function useCancelScheduled() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ threadId, messageId }: { threadId: string; messageId: string }) =>
      api<{ thread: EmailThreadDto | null }>(`emails/${threadId}/messages/${messageId}`, {
        method: 'DELETE',
      }),
    onSuccess: ({ thread }, { threadId }) => {
      if (thread) client.setQueryData(['email', thread.id], thread);
      else client.removeQueries({ queryKey: ['email', threadId] });
      void refreshEmails(client);
    },
  });
}

export function useUpdateLinks() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: UpdateEmailLinks & { id: string }) =>
      api<EmailThreadDto>(`emails/${id}/links`, { method: 'PATCH', body }),
    onSuccess: (t) => {
      client.setQueryData(['email', t.id], t);
      void refreshEmails(client);
    },
  });
}

export const attachmentUrl = (threadId: string, fileId: string) =>
  api<{ url: string }>(`emails/${threadId}/attachments/${fileId}`);

export function useSaveTemplate() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id?: string } & Record<string, unknown>) =>
      id
        ? api<EmailTemplateDto>(`email-templates/${id}`, { method: 'PATCH', body })
        : api<EmailTemplateDto>('email-templates', { method: 'POST', body }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ['email-templates'] }),
  });
}

export function useDeleteTemplate() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`email-templates/${id}`, { method: 'DELETE' }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ['email-templates'] }),
  });
}

export function useSaveCommunicationSettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: { trackingEnabled: boolean; version: number }) =>
      api<CommunicationSettings>('communication/settings', { method: 'PUT', body }),
    onSuccess: (s) => {
      client.setQueryData(['communication-settings'], s);
      void client.invalidateQueries({ queryKey: ['emails', 'context'] });
    },
  });
}

export function useSaveMyMail() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: { signature: RichTextNode | null }) =>
      api<MyMailSettings>('communication/me', { method: 'PUT', body }),
    onSuccess: (s) => {
      client.setQueryData(['communication-me'], s);
      void client.invalidateQueries({ queryKey: ['emails', 'context'] });
    },
  });
}
