'use client';

import { IntelligenceSettingsSchema, type IntelligenceSettings } from '@crm/contracts';
import { Button, Card, Field, Input, Skeleton, toast } from '@crm/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { useCanManage } from '@/components/automations/bits';
import { LoadError } from '@/components/load-error';
import { useIntelligenceSettings, useSaveIntelligenceSettings } from '@/lib/intelligence';
import { useFormErrors } from '@/lib/use-form-errors';

const FIELDS = ['inactivityDays', 'slowFactor', 'highScore', 'lowScore'] as const;
type Form = Record<(typeof FIELDS)[number], string>;

const toForm = (s: IntelligenceSettings): Form => ({
  inactivityDays: String(s.inactivityDays),
  slowFactor: String(s.slowFactor),
  highScore: String(s.highScore),
  lowScore: String(s.lowScore),
});

/** E18: umbrales de prioridad de leads y riesgo de oportunidades de la organización. */
export function IntelligenceTab() {
  const t = useTranslations('intelligence.settings');
  const canManage = useCanManage();
  const query = useIntelligenceSettings();
  const save = useSaveIntelligenceSettings();
  const { errorOf, check, fromApi } = useFormErrors();
  const [form, setForm] = useState<Form | null>(null);
  useEffect(() => {
    if (query.data) setForm(toForm(query.data));
  }, [query.data]);

  if (query.error && !query.data) return <LoadError error={query.error} retry={query.refetch} />;
  if (!form) return <Skeleton className="h-40 w-full max-w-2xl" />;

  const submit = () => {
    const body = check(
      IntelligenceSettingsSchema,
      Object.fromEntries(FIELDS.map((f) => [f, form[f] === '' ? undefined : Number(form[f])])),
    );
    if (!body) return;
    save.mutate(body, { onSuccess: () => toast({ title: t('saved') }), onError: fromApi });
  };

  return (
    <Card
      className="max-w-2xl"
      title={t('title')}
      description={t('description')}
      footer={
        canManage ? (
          <Button variant="primary" loading={save.isPending} onClick={submit}>
            {t('save')}
          </Button>
        ) : undefined
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {FIELDS.map((f) => (
          <Field key={f} label={t(`${f}.label`)} help={t(`${f}.help`)} error={errorOf(f)}>
            <Input
              type="number"
              inputMode="decimal"
              step={f === 'slowFactor' ? '0.1' : '1'}
              value={form[f]}
              disabled={!canManage}
              onChange={(e) => setForm({ ...form, [f]: e.target.value })}
            />
          </Field>
        ))}
      </div>
    </Card>
  );
}
