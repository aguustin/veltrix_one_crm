'use client';

import type {
  CompleteMailboxConnect,
  MailboxConnection,
  MailboxProvider,
  MyMailbox,
  UpdateMailbox,
} from '@crm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client-api';

const KEY = ['communication-mailbox'];

export const useMyMailbox = (enabled = true) =>
  useQuery({
    queryKey: KEY,
    queryFn: () => api<MyMailbox>('communication/me/mailbox'),
    enabled,
  });

/** Lleva el navegador a la pantalla de autorización del proveedor. */
export function useStartMailbox() {
  return useMutation({
    mutationFn: (provider: MailboxProvider) =>
      api<{ url: string }>('communication/me/mailbox/connect', {
        method: 'POST',
        body: { provider },
      }),
    onSuccess: ({ url }) => {
      window.location.assign(url);
    },
  });
}

export function useCompleteMailbox() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: CompleteMailboxConnect) =>
      api<MailboxConnection>('communication/me/mailbox/complete', { method: 'POST', body }),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: KEY });
      void client.invalidateQueries({ queryKey: ['emails', 'context'] });
    },
  });
}

export function useUpdateMailbox() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateMailbox) =>
      api<MailboxConnection>('communication/me/mailbox', { method: 'PUT', body }),
    onSuccess: (connection) =>
      client.setQueryData<MyMailbox>(KEY, (old) => (old ? { ...old, connection } : old)),
  });
}

export function useDisconnectMailbox() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api('communication/me/mailbox', { method: 'DELETE' }),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: KEY });
      void client.invalidateQueries({ queryKey: ['emails', 'context'] });
    },
  });
}
