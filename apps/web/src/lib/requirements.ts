'use client';

import {
  CUSTOM_PREFIX,
  type FieldRequirementDto,
  type RequirementCondition,
  type RequirementEntity,
} from '@crm/contracts';
import { useQuery } from '@tanstack/react-query';
import { api } from './client-api';

type Items<T> = { items: T[] };

/** Campos obligatorios por etapa, estado de lead o tipo de oportunidad (E8). */
export const useRequirements = () =>
  useQuery({
    queryKey: ['requirements'],
    queryFn: () => api<Items<FieldRequirementDto>>('requirements'),
    select: (d) => d.items,
    staleTime: 60_000,
  });

/** Referencias exigidas al entrar en las condiciones dadas: nombre nativo o `cf:<clave>`. */
export function requiredRefs(
  rules: FieldRequirementDto[] | undefined,
  entity: RequirementEntity,
  conditions: { condition: RequirementCondition; value: string | null | undefined }[],
): Set<string> {
  const out = new Set<string>();
  for (const rule of rules ?? []) {
    if (rule.entity !== entity) continue;
    if (conditions.some((c) => c.condition === rule.condition && c.value === rule.value)) {
      for (const field of rule.fields) out.add(field);
    }
  }
  return out;
}

export const customRef = (key: string) => `${CUSTOM_PREFIX}${key}`;
