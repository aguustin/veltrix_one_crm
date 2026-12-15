import es from './messages/es.json';
import en from './messages/en.json';

/** Idiomas de interfaz soportados (docs/arquitectura.md §19). */
export const locales = ['es', 'en'] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = 'es';

export type Messages = typeof es;

export const messages: Record<Locale, Messages> = { es, en };

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (locales as readonly string[]).includes(value);
}

/**
 * Resuelve el idioma de interfaz a partir de candidatos en orden de prioridad
 * (preferencia del CRM → directorio de plataforma → organización → Accept-Language).
 * Acepta etiquetas regionales ("es-AR" → "es").
 */
export function resolveLocale(...candidates: Array<string | null | undefined>): Locale {
  for (const candidate of candidates) {
    if (!candidate) continue;
    for (const tag of candidate.split(',')) {
      const base = tag.trim().split(';')[0]?.split('-')[0]?.toLowerCase();
      if (isLocale(base)) return base;
    }
  }
  return defaultLocale;
}

/** Valida una zona horaria IANA. */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

export interface FormatOptions {
  /** Etiqueta regional completa, p. ej. "es-AR". */
  locale: string;
  timeZone: string;
}

export function formatDate(value: Date, opts: FormatOptions): string {
  return new Intl.DateTimeFormat(opts.locale, {
    dateStyle: 'medium',
    timeZone: opts.timeZone,
  }).format(value);
}

export function formatDateTime(value: Date, opts: FormatOptions): string {
  return new Intl.DateTimeFormat(opts.locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: opts.timeZone,
  }).format(value);
}

export function formatMoney(amount: number | string, currency: string, locale: string): string {
  const numeric = typeof amount === 'string' ? Number(amount) : amount;
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(numeric);
}

/** Lista de claves aplanadas ("home.title") — usada por las pruebas de paridad de catálogos. */
export function flattenKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return typeof value === 'object' && value !== null
      ? flattenKeys(value as Record<string, unknown>, path)
      : [path];
  });
}
