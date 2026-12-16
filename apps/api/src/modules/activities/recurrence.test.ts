import type { Recurrence } from '@crm/contracts';
import { localTime, zonedTime } from '@crm/shared';
import { describe, expect, it } from 'vitest';
import { fromRRule, occurrences, shiftRule, toRRule } from './recurrence';

const rule = (r: Partial<Recurrence> & Pick<Recurrence, 'freq'>): Recurrence => ({
  interval: 1,
  weekdays: [],
  monthlyBy: 'day',
  until: null,
  count: null,
  ...r,
});
const dates = (r: Recurrence, start: string, to: string) =>
  occurrences(
    { rrule: toRRule(r, start), start, until: r.until ?? null, count: r.count ?? null },
    start,
    to,
  );

describe('repeticiones', () => {
  it('conserva la hora local al entrar y salir del horario de verano', () => {
    const zone = 'America/New_York';
    // 2026: empieza el 8 de marzo y termina el 1 de noviembre.
    for (const start of ['2026-03-03', '2026-10-27']) {
      const at = dates(rule({ freq: 'weekly' }), start, '2026-12-31')
        .slice(0, 3)
        .map((d) => zonedTime(d, '10:00', zone));
      expect(at.map((d) => localTime(d, zone))).toEqual(['10:00', '10:00', '10:00']);
      // Alrededor del cambio, una semana dura una hora menos o una más.
      expect(
        new Set([at[1]!.getTime() - at[0]!.getTime(), at[2]!.getTime() - at[1]!.getTime()]).size,
      ).toBe(2);
    }
  });

  it('resuelve las horas que no existen o se repiten', () => {
    const zone = 'America/New_York';
    expect(zonedTime('2026-03-08', '02:30', zone).toISOString()).toBe('2026-03-08T07:30:00.000Z');
    expect(zonedTime('2026-11-01', '01:30', zone).toISOString()).toBe('2026-11-01T05:30:00.000Z');
    // Medianoche inexistente (Santiago adelanta el reloj a las 00:00).
    expect(
      localTime(zonedTime('2026-09-06', '00:00', 'America/Santiago'), 'America/Santiago'),
    ).toBe('01:00');
  });

  it('calcula los días de cada tipo de repetición', () => {
    expect(
      dates(rule({ freq: 'weekly', weekdays: [1, 3], interval: 2 }), '2026-01-05', '2026-01-31'),
    ).toEqual(['2026-01-05', '2026-01-07', '2026-01-19', '2026-01-21']);
    // El 31 pasa al último día de los meses cortos.
    expect(dates(rule({ freq: 'monthly' }), '2026-01-31', '2026-04-30')).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
    ]);
    // Segundo martes de cada mes.
    expect(
      dates(rule({ freq: 'monthly', monthlyBy: 'weekday' }), '2026-01-13', '2026-03-31'),
    ).toEqual(['2026-01-13', '2026-02-10', '2026-03-10']);
    expect(dates(rule({ freq: 'daily', count: 3 }), '2026-01-01', '2026-12-31')).toHaveLength(3);
    expect(
      dates(rule({ freq: 'daily', until: '2026-01-04' }), '2026-01-01', '2026-12-31'),
    ).toHaveLength(4);
  });

  it('se lee igual que se guardó', () => {
    const r = rule({ freq: 'weekly', weekdays: [2, 5], interval: 3 });
    expect(fromRRule({ rrule: toRRule(r, '2026-01-06'), until: null, count: null })).toEqual(r);
    expect(shiftRule(r, -2).weekdays).toEqual([7, 3]);
  });
});
