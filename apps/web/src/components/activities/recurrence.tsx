'use client';

import type { Recurrence } from '@crm/contracts';
import { cn, Field, Input, Select } from '@crm/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import { weekdayName } from '@/lib/intl';
import { useFormat } from '@/lib/use-format';

const FREQS = ['daily', 'weekly', 'monthly', 'yearly'] as const;
const PRESETS = ['none', 'daily', 'weekly', 'monthly', 'custom'] as const;
type Preset = (typeof PRESETS)[number];

const BLANK: Recurrence = {
  freq: 'weekly',
  interval: 1,
  weekdays: [],
  monthlyBy: 'day',
  until: null,
  count: null,
};

export const isoWeekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
/** 1 a 4, o 5 para la última semana del mes. */
const ordinalOf = (date: string) => Math.ceil(Number(date.slice(8)) / 7);

/** Una regla simple se muestra con su nombre; el resto, como personalizada. */
function presetOf(rule: Recurrence | null): Preset {
  if (!rule) return 'none';
  const isSimple = rule.interval === 1 && rule.weekdays.length <= 1 && rule.monthlyBy === 'day';
  return isSimple && rule.freq !== 'yearly' ? rule.freq : 'custom';
}

/** Describe una regla: "Cada 2 semanas, lunes y jueves · hasta el 3 mar 2027". */
export function useRecurrenceText() {
  const t = useTranslations('activities.recurrence');
  const format = useFormat();
  return useCallback(
    (rule: Recurrence, date: string | null): string => {
      const { locale } = format;
      const days = [...new Set([...rule.weekdays, ...(date ? [isoWeekday(date)] : [])])].sort();
      const on =
        rule.freq === 'weekly'
          ? new Intl.ListFormat(locale, { type: 'conjunction' }).format(
              days.map((d) => weekdayName(d, locale)),
            )
          : rule.freq === 'monthly' && date
            ? rule.monthlyBy === 'day'
              ? t('onDay', { day: Number(date.slice(8)) })
              : t('onWeekday', {
                  ordinal: t(`ordinals.${ordinalOf(date)}`),
                  weekday: weekdayName(isoWeekday(date), locale),
                })
            : '';
      const base = t(`every.${rule.freq}`, { count: rule.interval });
      const end = rule.until
        ? t('untilDate', { date: format.day(rule.until) })
        : rule.count
          ? t('times', { count: rule.count })
          : '';
      return [[base, on].filter(Boolean).join(', '), end].filter(Boolean).join(' · ');
    },
    [t, format],
  );
}

export function RecurrenceField({
  value,
  date,
  onChange,
  errorOf,
}: {
  value: Recurrence | null;
  /** De ella salen el día de la semana y el del mes. */
  date: string;
  onChange: (value: Recurrence | null) => void;
  errorOf: (path: string) => string | undefined;
}) {
  const t = useTranslations('activities.recurrence');
  const { locale } = useFormat();
  const describe = useRecurrenceText();
  // Se recuerda la elección: mientras se escribe, la regla puede coincidir con una simple.
  const [custom, setCustom] = useState(presetOf(value) === 'custom');
  const preset = value && custom ? 'custom' : presetOf(value);
  const patch = (next: Partial<Recurrence>) => onChange({ ...BLANK, ...value, ...next });
  const pick = (next: Preset) => {
    setCustom(next === 'custom');
    if (next === 'none') return onChange(null);
    const end = { until: value?.until ?? null, count: value?.count ?? null };
    if (next !== 'custom') return onChange({ ...BLANK, ...end, freq: next });
    onChange({ ...BLANK, ...end, freq: 'weekly', interval: 2, weekdays: [] });
  };
  const end = value?.until ? 'until' : value?.count ? 'count' : 'never';
  // El día de la primera siempre forma parte de la regla.
  const first = isoWeekday(date);
  const days = [...new Set([...(value?.weekdays ?? []), first])].sort();

  return (
    <div className="flex flex-col gap-3 sm:col-span-2">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('label')} error={errorOf('recurrence')}>
          <Select value={preset} onChange={(e) => pick(e.target.value as Preset)}>
            {PRESETS.map((p) => (
              <option key={p} value={p}>
                {p === 'none' || p === 'custom'
                  ? t(`presets.${p}`)
                  : describe({ ...BLANK, freq: p }, date)}
              </option>
            ))}
          </Select>
        </Field>
        {value ? (
          <Field
            label={t('end')}
            error={errorOf('recurrence.until') ?? errorOf('recurrence.count')}
          >
            <span className="flex gap-2">
              <Select
                aria-label={t('end')}
                className="flex-1"
                value={end}
                onChange={(e) => {
                  const next = e.target.value;
                  patch({
                    until: next === 'until' ? oneMonthAfter(date) : null,
                    count: next === 'count' ? 10 : null,
                  });
                }}
              >
                {(['never', 'until', 'count'] as const).map((x) => (
                  <option key={x} value={x}>
                    {t(`ends.${x}`)}
                  </option>
                ))}
              </Select>
              {end === 'until' ? (
                <Input
                  type="date"
                  aria-label={t('ends.until')}
                  className="flex-1"
                  min={date}
                  value={value.until ?? ''}
                  onChange={(e) => e.target.value && patch({ until: e.target.value })}
                />
              ) : end === 'count' ? (
                <Input
                  type="number"
                  aria-label={t('ends.count')}
                  className="flex-1"
                  min={2}
                  max={365}
                  value={value.count ?? ''}
                  onChange={(e) => e.target.value && patch({ count: Number(e.target.value) })}
                />
              ) : null}
            </span>
          </Field>
        ) : null}
      </div>
      {custom && value ? (
        <div className="bg-sunken flex flex-col gap-3 rounded-sm p-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('interval')} error={errorOf('recurrence.interval')}>
              <span className="flex gap-2">
                <Input
                  type="number"
                  aria-label={t('interval')}
                  className="w-20"
                  min={1}
                  max={99}
                  value={value.interval || ''}
                  onChange={(e) => patch({ interval: Number(e.target.value) })}
                />
                <Select
                  aria-label={t('unit')}
                  className="flex-1"
                  value={value.freq}
                  onChange={(e) =>
                    patch({ freq: e.target.value as Recurrence['freq'], weekdays: [] })
                  }
                >
                  {FREQS.map((f) => (
                    <option key={f} value={f}>
                      {t(`units.${f}`, { count: value.interval })}
                    </option>
                  ))}
                </Select>
              </span>
            </Field>
            {value.freq === 'monthly' ? (
              <Field label={t('monthlyBy')}>
                <Select
                  value={value.monthlyBy}
                  onChange={(e) => patch({ monthlyBy: e.target.value as Recurrence['monthlyBy'] })}
                >
                  <option value="day">{t('onDay', { day: Number(date.slice(8)) })}</option>
                  <option value="weekday">
                    {t('onWeekday', {
                      ordinal: t(`ordinals.${ordinalOf(date)}`),
                      weekday: weekdayName(isoWeekday(date), locale),
                    })}
                  </option>
                </Select>
              </Field>
            ) : null}
          </div>
          {value.freq === 'weekly' ? (
            <div role="group" aria-label={t('weekdays')} className="flex flex-wrap gap-1.5">
              {Array.from({ length: 7 }, (_, i) => i + 1).map((d) => {
                const on = days.includes(d);
                return (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={on}
                    disabled={d === first}
                    onClick={() =>
                      patch({ weekdays: on ? days.filter((x) => x !== d) : [...days, d].sort() })
                    }
                    className={cn(
                      'h-8 rounded-sm border px-2.5 text-sm capitalize',
                      on
                        ? 'border-accent bg-accent-subtle text-accent-ink font-medium'
                        : 'border-line-control bg-surface text-ink-2',
                    )}
                  >
                    {weekdayName(d, locale).slice(0, 3)}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}
      {custom && value ? <p className="text-ink-2 text-xs">{describe(value, date)}</p> : null}
    </div>
  );
}

const oneMonthAfter = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString().slice(0, 10);
};
