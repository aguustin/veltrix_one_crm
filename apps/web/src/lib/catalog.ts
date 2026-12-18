'use client';

import type {
  DiscountRuleDto,
  PriceListDto,
  PriceListItem,
  ProductCategory,
  ProductDto,
  ProductPage,
  ProductQuery,
} from '@crm/contracts';
import { useInfiniteQuery, useQuery, type QueryClient } from '@tanstack/react-query';
import { api } from './client-api';

export type ProductListQuery = Omit<ProductQuery, 'cursor' | 'limit'>;

export const productHref = (id: string) => `/catalog/products/${id}`;

const toParams = (query: Record<string, unknown>) =>
  new URLSearchParams(
    Object.entries(query).flatMap(([k, v]) =>
      v === undefined || v === null || v === '' ? [] : [[k, String(v)]],
    ),
  ).toString();

export const useProducts = (query: ProductListQuery, limit = 50, enabled = true) =>
  useInfiniteQuery({
    queryKey: ['catalog', 'products', query, limit],
    queryFn: ({ pageParam }) =>
      api<ProductPage>(
        `catalog/products?${toParams({ ...query, limit, ...(pageParam ? { cursor: pageParam } : {}) })}`,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (previous) => previous,
    enabled,
  });

export const useProduct = (id: string) =>
  useQuery({
    queryKey: ['catalog', 'product', id],
    queryFn: () => api<ProductDto>(`catalog/products/${id}`),
  });

export const useCategories = () =>
  useQuery({
    queryKey: ['catalog', 'categories'],
    queryFn: () => api<{ items: ProductCategory[] }>('catalog/categories'),
    select: (d) => d.items,
  });

export const usePriceLists = () =>
  useQuery({
    queryKey: ['catalog', 'price-lists'],
    queryFn: () => api<{ items: PriceListDto[] }>('catalog/price-lists'),
    select: (d) => d.items,
  });

export const usePriceListItems = (id: string | null) =>
  useQuery({
    queryKey: ['catalog', 'price-list-items', id],
    queryFn: () => api<{ items: PriceListItem[] }>(`catalog/price-lists/${id}/items`),
    select: (d) => d.items,
    enabled: id !== null,
  });

export const useDiscountRules = () =>
  useQuery({
    queryKey: ['catalog', 'discount-rules'],
    queryFn: () => api<{ items: DiscountRuleDto[] }>('catalog/discount-rules'),
    select: (d) => d.items,
  });

export const refreshCatalog = (client: QueryClient) =>
  client.invalidateQueries({ queryKey: ['catalog'] });

/** Categorías en orden de árbol, con su profundidad. */
export function categoryTree(
  categories: ProductCategory[],
): { category: ProductCategory; depth: number }[] {
  const out: { category: ProductCategory; depth: number }[] = [];
  const walk = (parentId: string | null, depth: number) => {
    for (const c of categories
      .filter((x) => x.parentId === parentId)
      .sort((a, b) => a.sort - b.sort)) {
      out.push({ category: c, depth });
      walk(c.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}
