'use client';

import type { AutomationEntity } from '@crm/contracts';
import { Badge, Combobox } from '@crm/ui';
import { Building2, Handshake, Repeat, Target } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useSession } from '@/components/session';
import { useCustomerSearch, useLeadSearch, useOpportunitySearch } from '@/lib/customers';
import { useServices } from '@/lib/renewals';
import { useDebounced } from '@/lib/use-debounced';

export const ENTITIES = [
  'lead',
  'party',
  'opportunity',
  'service',
] as const satisfies readonly AutomationEntity[];

const RULE_TONE = { draft: 'neutral', active: 'ok', paused: 'warn', errored: 'danger' } as const;
const RUN_TONE = {
  queued: 'neutral',
  running: 'accent',
  succeeded: 'ok',
  skipped: 'neutral',
  failed: 'danger',
  pending: 'neutral',
} as const;

export function RuleStatusBadge({ status }: { status: keyof typeof RULE_TONE }) {
  const t = useTranslations('automations');
  return <Badge tone={RULE_TONE[status]}>{t(`ruleStatus.${status}`)}</Badge>;
}

export function RunStatusBadge({ status }: { status: keyof typeof RUN_TONE }) {
  const t = useTranslations('automations');
  return <Badge tone={RUN_TONE[status]}>{t(`runStatus.${status}`)}</Badge>;
}

export function useCanManage(): boolean {
  return useSession().can('automations.manage');
}

const ICON = { lead: Target, party: Building2, opportunity: Handshake, service: Repeat } as const;

/** Busca un registro de la entidad de la regla (para probarla o inscribirlo). */
export function RecordPicker({
  entity,
  value,
  onChange,
  personOnly = false,
}: {
  entity: AutomationEntity;
  value: { id: string; name: string } | null;
  onChange: (record: { id: string; name: string } | null) => void;
  personOnly?: boolean;
}) {
  const t = useTranslations('automations');
  const [query, setQuery] = useState('');
  const q = useDebounced(query.trim());
  const leads = useLeadSearch(entity === 'lead' ? q : '');
  const customers = useCustomerSearch(
    entity === 'party' ? q : '',
    personOnly ? 'person' : undefined,
  );
  const opportunities = useOpportunitySearch(entity === 'opportunity' ? q : '');
  const services = useServices(q ? { q } : {}, 20, entity === 'service');
  const results =
    entity === 'lead'
      ? (leads.data ?? []).map((r) => ({ id: r.id, name: r.title, hint: r.subtitle }))
      : entity === 'party'
        ? (customers.data ?? []).map((r) => ({ id: r.id, name: r.title, hint: r.subtitle }))
        : entity === 'opportunity'
          ? (opportunities.data ?? []).map((r) => ({ id: r.id, name: r.title, hint: r.subtitle }))
          : (services.data?.pages.flatMap((p) => p.items) ?? []).map((r) => ({
              id: r.id,
              name: r.name,
              hint: r.party.name,
            }));
  const Icon = ICON[entity];
  return (
    <Combobox
      value={value?.id ?? null}
      selectedLabel={value?.name}
      placeholder={t(`searchRecord.${entity}`)}
      options={results.map((r) => ({
        value: r.id,
        label: r.name,
        ...(r.hint ? { hint: r.hint } : {}),
        icon: <Icon size={16} strokeWidth={1.5} aria-hidden className="text-ink-3" />,
      }))}
      onSearch={setQuery}
      loading={
        leads.isFetching || customers.isFetching || opportunities.isFetching || services.isFetching
      }
      onChange={(id) => {
        const found = results.find((r) => r.id === id);
        onChange(found ? { id: found.id, name: found.name } : null);
      }}
    />
  );
}
