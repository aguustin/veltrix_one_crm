'use client';

import type { Preferences } from '@crm/contracts';
import { Card, Combobox, Field, PageHeader, Segmented, Select } from '@crm/ui';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { usePreferences, useSession } from '@/components/session';
import { timeZoneOptions } from '@/lib/intl';

/** Preferencias personales. Cada cambio se guarda y se aplica en el momento. */
export function PreferencesPage() {
  const t = useTranslations('preferences');
  const { me } = useSession();
  const { preferences, save } = usePreferences();
  const [values, setValues] = useState(preferences);
  const zones = useMemo(timeZoneOptions, []);

  const change = (patch: Partial<Omit<Preferences, 'version'>>) => {
    setValues((v) => ({ ...v, ...patch }));
    void save(patch);
  };
  const languages = { es: t('languageEs'), en: t('languageEn') };

  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <Card className="max-w-160">
        <div className="flex flex-col gap-5">
          <div className="flex flex-col items-start gap-1">
            <span className="text-sm font-medium">{t('theme')}</span>
            <Segmented
              label={t('theme')}
              value={values.theme}
              onChange={(theme) => change({ theme })}
              options={[
                { value: 'light', label: t('themeLight') },
                { value: 'dark', label: t('themeDark') },
                { value: 'system', label: t('themeSystem') },
              ]}
            />
          </div>
          <div className="flex flex-col items-start gap-1">
            <span className="text-sm font-medium">{t('density')}</span>
            <Segmented
              label={t('density')}
              value={values.density}
              onChange={(density) => change({ density })}
              options={[
                { value: 'comfortable', label: t('densityComfortable') },
                { value: 'compact', label: t('densityCompact') },
              ]}
            />
          </div>
          <Field label={t('language')} className="max-w-90">
            <Select
              value={values.locale ?? ''}
              onChange={(e) =>
                change({ locale: (e.target.value || null) as Preferences['locale'] })
              }
            >
              <option value="">
                {values.locale
                  ? t('default', { value: me.organization.name })
                  : t('default', { value: languages[me.effective.locale] })}
              </option>
              <option value="es">{languages.es}</option>
              <option value="en">{languages.en}</option>
            </Select>
          </Field>
          <Field label={t('timezone')} className="max-w-90">
            <Combobox
              options={zones}
              value={values.timezone}
              onChange={(timezone) => change({ timezone })}
              selectedLabel={values.timezone ?? undefined}
              clearable
              placeholder={t('default', { value: me.effective.timezone.replaceAll('_', ' ') })}
            />
          </Field>
        </div>
      </Card>
    </>
  );
}
