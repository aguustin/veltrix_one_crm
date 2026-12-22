'use client';

import type {
  CustomerDto,
  CustomerPage,
  CustomerQuery,
  Lookups,
  MemberRef,
  PartyKind,
  PinnedView,
  SavedViewList,
  SearchResult,
  UpdateCustomer,
  ViewEntity,
} from '@crm/contracts';
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from '@tanstack/react-query';
import { api } from './client-api';
import { useErrors } from './use-errors';

type Items<T> = { items: T[] };

/**
 * Nombres de personas y registros ya vistos. Los filtros guardan sólo el identificador: esto evita
 * pedir otra vez el nombre para mostrarlo.
 */
export const knownNames = new Map<string, string>();

// ── Referencias ────────────────────────────────────────────────
export const useLookups = () =>
  useQuery({
    queryKey: ['lookups'],
    queryFn: () => api<Lookups>('lookups'),
    staleTime: 60_000,
  });

export const useDirectory = (q: string, enabled = true) =>
  useQuery({
    queryKey: ['directory', q],
    enabled,
    queryFn: async () => {
      const { items } = await api<Items<MemberRef>>(
        `directory/members${q ? `?q=${encodeURIComponent(q)}` : ''}`,
      );
      for (const m of items) knownNames.set(m.id, m.name);
      return items;
    },
    placeholderData: (previous) => previous,
  });

type CustomerResult = Extract<SearchResult, { entityType: 'customer' }>;
type LeadResult = Extract<SearchResult, { entityType: 'lead' }>;
type OpportunityResult = Extract<SearchResult, { entityType: 'opportunity' }>;

/** Búsqueda global: clientes y leads que quien consulta puede ver. */
const searchQuery = (q: string) => ({
  queryKey: ['search', q],
  enabled: q.length >= 2,
  queryFn: async () => {
    const { items } = await api<Items<SearchResult>>(`search?q=${encodeURIComponent(q)}`);
    for (const r of items) knownNames.set(r.id, r.title);
    return items;
  },
});

export const useSearch = (q: string) => useQuery(searchQuery(q));

export const useCustomerSearch = (q: string, kind?: PartyKind) =>
  useQuery({
    ...searchQuery(q),
    select: (items: SearchResult[]) =>
      items.filter(
        (r): r is CustomerResult => r.entityType === 'customer' && (!kind || r.kind === kind),
      ),
  });

export const useLeadSearch = (q: string) =>
  useQuery({
    ...searchQuery(q),
    select: (items: SearchResult[]) =>
      items.filter((r): r is LeadResult => r.entityType === 'lead'),
  });

export const useOpportunitySearch = (q: string) =>
  useQuery({
    ...searchQuery(q),
    select: (items: SearchResult[]) =>
      items.filter((r): r is OpportunityResult => r.entityType === 'opportunity'),
  });

export const useSavedViews = (entity: ViewEntity) =>
  useQuery({
    queryKey: ['views', entity],
    queryFn: () => api<SavedViewList>(`views/${entity}`),
  });

export const usePinnedViews = () =>
  useQuery({
    queryKey: ['views', 'pinned'],
    queryFn: () => api<Items<PinnedView>>('pinned-views'),
    select: (d) => d.items,
  });

// ── Clientes ───────────────────────────────────────────────────
export type ListQuery = Omit<CustomerQuery, 'cursor' | 'limit'>;

export const useCustomers = (query: ListQuery, enabled = true) =>
  useInfiniteQuery({
    queryKey: ['customers', query],
    enabled,
    queryFn: async ({ pageParam }) => {
      const page = await api<CustomerPage>('customers/query', {
        method: 'POST',
        body: { ...query, limit: 50, ...(pageParam ? { cursor: pageParam } : {}) },
      });
      for (const r of page.items) {
        knownNames.set(r.id, r.name);
        knownNames.set(r.owner.id, r.owner.name);
      }
      return page;
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (previous) => previous,
  });

export const useCustomer = (id: string) =>
  useQuery({
    queryKey: ['customer', id],
    queryFn: () => api<CustomerDto>(`customers/${id}`),
  });

/** Refleja un registro guardado en la ficha y en los listados abiertos, y actualiza lo demás. */
export function storeCustomer(client: QueryClient, customer: CustomerDto): void {
  client.setQueryData(['customer', customer.id], customer);
  client.setQueriesData<InfiniteData<CustomerPage>>(
    { queryKey: ['customers'] },
    (data) =>
      data && {
        ...data,
        pages: data.pages.map((p) => ({
          ...p,
          items: p.items.map((r) => (r.id === customer.id ? { ...r, ...customer } : r)),
        })),
      },
  );
}

/** Vuelve a pedir listados y todo lo de una ficha (o de todas). */
export function refreshCustomers(client: QueryClient, id?: string): Promise<unknown> {
  return Promise.all([
    client.invalidateQueries({ queryKey: ['customers'] }),
    client.invalidateQueries({ queryKey: id ? ['customer', id] : ['customer'] }),
    client.invalidateQueries({ queryKey: ['search'] }),
  ]);
}

/** Edición en línea, en la ficha o en la tabla. Quien la llama recibe el error si falla. */
export function useUpdateCustomer({ silent = false } = {}) {
  const client = useQueryClient();
  const { showError } = useErrors();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string } & UpdateCustomer) =>
      api<CustomerDto>(`customers/${id}`, { method: 'PATCH', body }),
    onSuccess: (customer) => {
      storeCustomer(client, customer);
      void client.invalidateQueries({ queryKey: ['customer', customer.id, 'timeline'] });
      void client.invalidateQueries({ queryKey: ['customer', customer.id, 'history'] });
      void client.invalidateQueries({ queryKey: ['customers'], refetchType: 'none' });
    },
    onError: (error, { id }) => {
      if (!silent) showError(error);
      void client.invalidateQueries({ queryKey: ['customer', id], exact: true });
    },
  });
}

// ── Navegación entre el listado y las fichas ───────────────────
const LIST_KEY = 'crm.customers.list';
interface ListPosition {
  href: string;
  ids: string[];
}
/** Recuerda el listado del que se sale, para volver igual y recorrer los registros. */
export const rememberList = (position: ListPosition) =>
  sessionStorage.setItem(LIST_KEY, JSON.stringify(position));
export function rememberedList(): ListPosition | null {
  try {
    return JSON.parse(sessionStorage.getItem(LIST_KEY) ?? 'null') as ListPosition | null;
  } catch {
    return null;
  }
}
