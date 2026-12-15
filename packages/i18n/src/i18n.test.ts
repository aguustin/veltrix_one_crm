import { describe, expect, it } from 'vitest';
import { flattenKeys, formatMoney, isValidTimeZone, messages, resolveLocale } from './index';

describe('catálogos', () => {
  it('es y en tienen exactamente las mismas claves', () => {
    const es = flattenKeys(messages.es).sort();
    const en = flattenKeys(messages.en).sort();
    expect(en).toEqual(es);
  });

  it('ningún mensaje está vacío', () => {
    for (const locale of ['es', 'en'] as const) {
      for (const key of flattenKeys(messages[locale])) {
        const value = key
          .split('.')
          .reduce<unknown>((acc, k) => (acc as Record<string, unknown>)[k], messages[locale]);
        expect(typeof value === 'string' && value.trim().length > 0, `${locale}:${key}`).toBe(true);
      }
    }
  });
});

describe('resolveLocale', () => {
  it('respeta el orden de prioridad y las etiquetas regionales', () => {
    expect(resolveLocale(null, 'en-US', 'es')).toBe('en');
    expect(resolveLocale(undefined, 'es-AR')).toBe('es');
    expect(resolveLocale('fr-FR,en;q=0.8')).toBe('en');
    expect(resolveLocale('fr')).toBe('es');
  });
});

describe('formateadores', () => {
  it('valida zonas horarias', () => {
    expect(isValidTimeZone('America/Argentina/Buenos_Aires')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
  });

  it('formatea monedas según configuración regional', () => {
    expect(formatMoney(1234.5, 'USD', 'en-US')).toBe('$1,234.50');
  });
});
