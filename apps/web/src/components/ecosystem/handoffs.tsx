'use client';

import type { HandoffDto } from '@crm/contracts';
import { Badge, Button, Card, toast } from '@crm/ui';
import { CheckCircle2, Send } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCreateHandoff, useHandoffs } from '@/lib/ecosystem';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';

/**
 * E17: creación dirigida desde una oportunidad ganada (botón manual, decidido el 2026-12-30). Sólo
 * se muestra si hay algo que hacer o algo ya creado: sin política ni producto, no aparece.
 */
export function OpportunityHandoffs({ opportunityId }: { opportunityId: string }) {
  const t = useTranslations('ecosystem.handoffs');
  const query = useHandoffs(opportunityId);
  const items = (query.data?.items ?? []).filter((h) => h.allowed || h.reference);
  if (items.length === 0) return null;
  return (
    <Card title={t('title')} description={t('hint')}>
      <ul className="flex flex-col gap-2">
        {items.map((h) => (
          <Row key={h.target} opportunityId={opportunityId} handoff={h} />
        ))}
      </ul>
    </Card>
  );
}

function Row({ opportunityId, handoff: h }: { opportunityId: string; handoff: HandoffDto }) {
  const t = useTranslations('ecosystem.handoffs');
  const format = useFormat();
  const { showError } = useErrors();
  const create = useCreateHandoff(opportunityId);
  return (
    <li className="flex flex-wrap items-center gap-3 text-sm">
      <span className="min-w-0 flex-1 font-medium">{t(`targets.${h.target}`)}</span>
      {h.reference ? (
        <Badge tone="ok" icon={CheckCircle2}>
          {t('created', { label: h.reference.label, date: format.date(h.reference.createdAt) })}
        </Badge>
      ) : (
        <Button
          size="sm"
          icon={Send}
          loading={create.isPending}
          onClick={() =>
            create.mutate(h.target, {
              onSuccess: () => toast({ title: t(`done.${h.target}`) }),
              onError: showError,
            })
          }
        >
          {t(`create.${h.target}`)}
        </Button>
      )}
    </li>
  );
}
