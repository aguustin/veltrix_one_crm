'use client';

import type { SecurityAlerts } from '@crm/contracts';
import { Button, Card, Field, Input, toast } from '@crm/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { useErrors } from '@/lib/use-errors';

const KINDS = ['exports', 'deletions', 'denials'] as const;
const KEY = ['settings', 'security-alerts'];

/**
 * E13: umbrales de actividad sospechosa. Al alcanzarlos se registra un evento de seguridad y se
 * avisa a quienes ven la auditoría.
 */
export function SecurityAlertsCard() {
  const t = useTranslations('settings.securityAlerts');
  const { can } = useSession();
  const client = useQueryClient();
  const { showError } = useErrors();
  const allowed = can('settings.organization.manage');
  const query = useQuery({
    queryKey: KEY,
    queryFn: () => api<SecurityAlerts>('settings/security-alerts'),
    enabled: allowed,
  });
  const [draft, setDraft] = useState<SecurityAlerts | null>(null);
  useEffect(() => {
    if (query.data) setDraft(query.data);
  }, [query.data]);
  const save = useMutation({
    mutationFn: (body: SecurityAlerts) =>
      api<SecurityAlerts>('settings/security-alerts', { method: 'PUT', body }),
    onSuccess: (data) => {
      client.setQueryData(KEY, data);
      toast({ title: t('saved') });
    },
    onError: showError,
  });
  if (!allowed || !draft) return null;
  const valid = KINDS.every(
    (k) =>
      Number.isInteger(draft[k].count) &&
      draft[k].count >= 2 &&
      draft[k].count <= 10_000 &&
      Number.isInteger(draft[k].minutes) &&
      draft[k].minutes >= 1 &&
      draft[k].minutes <= 1440,
  );
  const dirty = JSON.stringify(draft) !== JSON.stringify(query.data);
  return (
    <Card
      className="mb-3"
      title={t('title')}
      footer={
        <Button
          variant="primary"
          disabled={!dirty || !valid}
          loading={save.isPending}
          onClick={() => save.mutate(draft)}
        >
          {t('save')}
        </Button>
      }
    >
      <p className="text-ink-2 mb-3 text-sm">{t('description')}</p>
      <div className="grid gap-4 md:grid-cols-3">
        {KINDS.map((k) => (
          <fieldset key={k} className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">{t(`kinds.${k}`)}</legend>
            <div className="grid grid-cols-2 gap-2">
              <Field label={t('count')}>
                <Input
                  type="number"
                  min={2}
                  max={10000}
                  value={draft[k].count}
                  onChange={(e) =>
                    setDraft({ ...draft, [k]: { ...draft[k], count: Number(e.target.value) } })
                  }
                />
              </Field>
              <Field label={t('minutes')}>
                <Input
                  type="number"
                  min={1}
                  max={1440}
                  value={draft[k].minutes}
                  onChange={(e) =>
                    setDraft({ ...draft, [k]: { ...draft[k], minutes: Number(e.target.value) } })
                  }
                />
              </Field>
            </div>
          </fieldset>
        ))}
      </div>
    </Card>
  );
}
