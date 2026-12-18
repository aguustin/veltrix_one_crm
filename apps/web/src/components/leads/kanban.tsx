'use client';

import type { LeadDto, LeadRow, LeadStatusDto } from '@crm/contracts';
import { Menu, MenuItem, MenuLabel, Skeleton, IconButton, cn } from '@crm/ui';
import { useQueryClient } from '@tanstack/react-query';
import { MoreHorizontal } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Member } from '@/components/customers/bits';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { leadHref, useLeadAction, useLeadStatuses } from '@/lib/leads';
import { useErrors } from '@/lib/use-errors';
import { useLabel } from '@/lib/use-label';
import { isActive, Uncontacted } from './bits';
import { ConvertDialog, DisqualifyDialog } from './dialogs';

/**
 * Kanban por estado. Soltar en Convertido abre la conversión y en Descartado pide el motivo; el
 * menú de cada tarjeta hace lo mismo sin arrastrar.
 */
export function LeadKanban({ rows, loading }: { rows: LeadRow[]; loading: boolean }) {
  const t = useTranslations('leads');
  const label = useLabel();
  const client = useQueryClient();
  const { showError } = useErrors();
  const statuses = useLeadStatuses().filter((s) => !s.isArchived);
  const move = useLeadAction<{ statusId: string; version: number }>((id) => `leads/${id}/status`);
  const [over, setOver] = useState<string | null>(null);
  const [converting, setConverting] = useState<LeadDto | null>(null);
  const [disqualifying, setDisqualifying] = useState<LeadRow | null>(null);

  const moveTo = async (lead: LeadRow, status: LeadStatusDto) => {
    if (lead.statusId === status.id) return;
    if (status.category === 'converted') {
      try {
        setConverting(
          await client.fetchQuery({
            queryKey: ['lead', lead.id],
            queryFn: () => api<LeadDto>(`leads/${lead.id}`),
          }),
        );
      } catch (error) {
        showError(error);
      }
    } else if (status.category === 'disqualified') setDisqualifying(lead);
    else move.mutate({ id: lead.id, statusId: status.id, version: lead.version });
  };

  return (
    <>
      <div
        className="flex min-h-0 flex-1 gap-3 overflow-x-auto pb-2"
        role="list"
        aria-label={t('board')}
      >
        {statuses.map((status) => {
          const items = rows.filter((r) => r.statusId === status.id);
          return (
            <section
              key={status.id}
              role="listitem"
              aria-label={label(status.name)}
              onDragOver={(e) => {
                e.preventDefault();
                setOver(status.id);
              }}
              onDragLeave={() => setOver((x) => (x === status.id ? null : x))}
              onDrop={(e) => {
                e.preventDefault();
                setOver(null);
                const lead = rows.find((r) => r.id === e.dataTransfer.getData('text/plain'));
                if (lead) void moveTo(lead, status);
              }}
              className={cn(
                'bg-sunken flex w-72 shrink-0 flex-col gap-2 rounded-md p-2',
                over === status.id && 'ring-accent ring-2',
              )}
            >
              <h3 className="flex items-center justify-between px-1 text-sm font-semibold">
                <span className="truncate">{label(status.name)}</span>
                <span className="text-ink-3 text-xs font-normal">{items.length}</span>
              </h3>
              {loading ? (
                <Skeleton className="h-16" />
              ) : (
                items.map((lead) => (
                  <Card
                    key={lead.id}
                    lead={lead}
                    statuses={statuses}
                    onMove={(s) => void moveTo(lead, s)}
                  />
                ))
              )}
            </section>
          );
        })}
      </div>
      {converting ? <ConvertDialog lead={converting} onClose={() => setConverting(null)} /> : null}
      {disqualifying ? (
        <DisqualifyDialog
          leads={[{ id: disqualifying.id, version: disqualifying.version }]}
          onClose={() => setDisqualifying(null)}
        />
      ) : null}
    </>
  );
}

function Card({
  lead,
  statuses,
  onMove,
}: {
  lead: LeadRow;
  statuses: LeadStatusDto[];
  onMove: (status: LeadStatusDto) => void;
}) {
  const t = useTranslations('leads');
  const label = useLabel();
  const { can } = useSession();
  const current = statuses.find((s) => s.id === lead.statusId);
  // Un convertido ya no se mueve; un descartado vuelve con "Reabrir", desde su ficha.
  const movable = can('leads.edit') && isActive(current);
  return (
    <article
      draggable={movable}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', lead.id);
        e.dataTransfer.effectAllowed = 'move';
      }}
      className={cn(
        'bg-raised border-line flex flex-col gap-1.5 rounded-md border p-2.5 text-sm shadow-xs',
        movable && 'cursor-grab active:cursor-grabbing',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <Link
          href={leadHref(lead.id)}
          className="hover:text-accent-ink min-w-0 font-medium hover:underline"
        >
          <span className="line-clamp-2">{lead.name}</span>
        </Link>
        {movable ? (
          <Menu
            trigger={
              <IconButton
                icon={MoreHorizontal}
                size="sm"
                label={t('moveTo', { name: lead.name })}
              />
            }
          >
            <MenuLabel>{t('moveToLabel')}</MenuLabel>
            {statuses
              .filter((s) => s.id !== lead.statusId)
              .map((s) => (
                <MenuItem key={s.id} onSelect={() => onMove(s)}>
                  {label(s.name)}
                </MenuItem>
              ))}
          </Menu>
        ) : null}
      </div>
      {lead.companyName && lead.companyName !== lead.name ? (
        <span className="text-ink-2 truncate">{lead.companyName}</span>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Member member={lead.owner} />
        <Uncontacted lead={lead} />
      </div>
    </article>
  );
}
