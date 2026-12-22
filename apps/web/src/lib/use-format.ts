'use client';

import { useFormatter, useLocale, useNow } from 'next-intl';
import { useMemo } from 'react';

/** Fechas, números e importes según las preferencias de quien usa el CRM (docs/ux-ui.md §5.1). */
export function useFormat() {
  const format = useFormatter();
  const locale = useLocale();
  const now = useNow({ updateInterval: 60_000 });
  return useMemo(() => {
    const dateTime = (iso: string) =>
      format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' });
    return {
      locale,
      now,
      /** Fecha sin hora (AAAA-MM-DD): no depende de la zona horaria. */
      day: (date: string) =>
        format.dateTime(new Date(`${date}T00:00:00Z`), { dateStyle: 'medium', timeZone: 'UTC' }),
      /** Mes y año de una fecha sin hora: "diciembre de 2026". */
      monthYear: (date: string) =>
        format.dateTime(new Date(`${date}T00:00:00Z`), {
          month: 'long',
          year: 'numeric',
          timeZone: 'UTC',
        }),
      date: (iso: string) => format.dateTime(new Date(iso), { dateStyle: 'medium' }),
      longDate: (iso: string) => format.dateTime(new Date(iso), { dateStyle: 'full' }),
      time: (iso: string) => format.dateTime(new Date(iso), { timeStyle: 'short' }),
      dateTime,
      relative: (iso: string) => format.relativeTime(new Date(iso), now),
      number: (value: number) => format.number(value, { maximumFractionDigits: 10 }),
      /** Importe en su moneda. Sin moneda, sólo el número. */
      money: (value: string | number, currency: string | null, compact = false) =>
        format.number(Number(value), {
          ...(currency ? { style: 'currency', currency } : {}),
          ...(compact
            ? { notation: 'compact', maximumFractionDigits: 1 }
            : { maximumFractionDigits: 2 }),
        }),
      percent: (value: number) => format.number(value / 100, { style: 'percent' }),
      /** Proporción 0–1 como porcentaje con un decimal. */
      rate: (value: number) => format.number(value, { style: 'percent', maximumFractionDigits: 1 }),
      /** Días u horas: "12 días". */
      unit: (value: number, unit: 'day' | 'hour') =>
        format.number(value, {
          style: 'unit',
          unit,
          unitDisplay: 'long',
          maximumFractionDigits: 1,
        }),
      bytes: (size: number) =>
        size < 1024 * 1024
          ? format.number(Math.max(1, Math.round(size / 1024)), {
              style: 'unit',
              unit: 'kilobyte',
            })
          : format.number(size / 1024 / 1024, {
              style: 'unit',
              unit: 'megabyte',
              maximumFractionDigits: 1,
            }),
    };
  }, [format, locale, now]);
}
