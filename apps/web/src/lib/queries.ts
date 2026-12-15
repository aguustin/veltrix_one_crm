'use client';

import type { AccessMemberDto, RoleDto, TeamDto } from '@crm/contracts';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api } from './client-api';

export type MemberFilter = 'all' | 'active' | 'pending_role' | 'no_access';
interface MembersPage {
  items: AccessMemberDto[];
  nextCursor: string | null;
}

export function useMembers({ q, filter }: { q: string; filter: MemberFilter }) {
  return useInfiniteQuery({
    queryKey: ['members', { q, filter }],
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '50' });
      if (q) params.set('q', q);
      if (filter !== 'all') params.set('filter', filter);
      if (pageParam) params.set('cursor', pageParam);
      return api<MembersPage>(`members?${params}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (previous) => previous,
  });
}

export const useRoles = () =>
  useQuery({
    queryKey: ['roles'],
    queryFn: () => api<{ items: RoleDto[] }>('roles'),
    select: (d) => d.items,
  });

export const useTeams = () =>
  useQuery({
    queryKey: ['teams'],
    queryFn: () => api<{ items: TeamDto[] }>('teams'),
    select: (d) => d.items,
  });
