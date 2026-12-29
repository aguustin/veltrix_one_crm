'use client';

import type {
  CreateGoal,
  ForecastAdjust,
  ForecastAdjustment,
  ForecastHistory,
  Goal,
  GoalDetail,
  GoalList,
  GoalListQuery,
  UpdateGoal,
} from '@crm/contracts';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client-api';

/** Objetivos (M09) y ajustes del pronóstico (D10), E12. */
const qs = (o: Record<string, string | undefined>) =>
  new URLSearchParams(Object.entries(o).filter((e): e is [string, string] => !!e[1])).toString();

export const useGoals = (query: GoalListQuery, enabled = true) =>
  useQuery({
    queryKey: ['goals', query],
    queryFn: () => api<GoalList>(`goals?${qs(query)}`),
    placeholderData: keepPreviousData,
    enabled,
  });

export const useGoal = (id: string) =>
  useQuery({ queryKey: ['goals', 'detail', id], queryFn: () => api<GoalDetail>(`goals/${id}`) });

export function useGoalMutations() {
  const client = useQueryClient();
  const done = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ['goals'] }),
      client.invalidateQueries({ queryKey: ['opportunities', 'forecast'] }),
    ]);
  return {
    create: async (body: CreateGoal) => {
      const r = await api<{ items: Goal[] }>('goals', { method: 'POST', body });
      await done();
      return r.items;
    },
    update: async (id: string, body: UpdateGoal) => {
      const r = await api<Goal>(`goals/${id}`, { method: 'PUT', body });
      await done();
      return r;
    },
    remove: async (id: string) => {
      await api(`goals/${id}`, { method: 'DELETE' });
      await done();
    },
  };
}

export interface ForecastCellRef {
  periodType: 'month' | 'quarter';
  periodStart: string;
  groupBy: 'owner' | 'team';
  groupId: string;
}

export const useForecastAdjustments = (cell: ForecastCellRef | null) =>
  useQuery({
    queryKey: ['opportunities', 'forecast', 'adjustments', cell],
    queryFn: () =>
      api<{ items: ForecastAdjustment[] }>(
        `opportunities/forecast/adjustments?${qs({ ...(cell as ForecastCellRef) })}`,
      ).then((r) => r.items),
    enabled: !!cell,
  });

export function useAdjustForecast() {
  const client = useQueryClient();
  return async (body: ForecastAdjust) => {
    await api<ForecastAdjustment>('opportunities/forecast/adjustments', { method: 'POST', body });
    await client.invalidateQueries({ queryKey: ['opportunities', 'forecast'] });
  };
}

export const useForecastHistory = (query: {
  periodType: 'month' | 'quarter';
  periodStart: string;
  pipelineId?: string;
  dealType?: string;
}) =>
  useQuery({
    queryKey: ['opportunities', 'forecast', 'history', query],
    queryFn: () => api<ForecastHistory>(`opportunities/forecast/history?${qs(query)}`),
  });
