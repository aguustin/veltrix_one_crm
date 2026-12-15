/** Minúsculas, sin acentos y con espacios simples: orden, búsqueda y comparación de nombres. */
export function normalizeText(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Palabras significativas de una consulta de búsqueda (máximo 8). */
export function searchWords(query: string): string[] {
  return [...new Set(normalizeText(query).split(' '))].filter(Boolean).slice(0, 8);
}

const LEGAL_FORMS = new Set(
  'sa srl sl sas sau saic sca scs sc spa ltda cia eirl sapi cv de ab ag bv gmbh inc llc ltd limited plc corp corporation co company'.split(
    ' ',
  ),
);

/**
 * Nombre reducido para detectar duplicados: sin puntuación y, en empresas, sin la forma societaria
 * final ("ACME S.R.L." y "Acme" coinciden).
 */
export function matchKey(name: string, kind: 'company' | 'person'): string {
  // Los puntos se quitan (S.A. → sa); el resto de la puntuación separa palabras.
  const words = normalizeText(name)
    .replace(/[.'’]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  if (kind === 'company') {
    while (words.length > 1 && LEGAL_FORMS.has(words[words.length - 1] as string)) words.pop();
    return words.join(' ');
  }
  // "Pérez, Ana" y "Ana Pérez" son la misma persona.
  return words.sort().join(' ');
}

export const normalizeEmail = (email: string): string => email.trim().toLowerCase();

/** Conserva sólo dígitos y el prefijo internacional (`00` equivale a `+`). */
export function normalizePhone(phone: string): string {
  const compact = phone.trim().replace(/[^\d+]/g, '');
  const digits = compact.replace(/\+/g, '');
  if (compact.startsWith('+')) return `+${digits}`;
  return digits.startsWith('00') ? `+${digits.slice(2)}` : digits;
}

/** "https://www.Acme.com/es" → "acme.com". Devuelve null si no parece un dominio. */
export function normalizeDomain(value: string): string | null {
  const host = value
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .replace(/^www\./, '')
    .split(/[/?#:]/)[0] as string;
  return /^([a-z0-9-]+\.)+[a-z]{2,}$/.test(host) ? host : null;
}

/** Identificación fiscal comparable: sólo letras y números. */
export const normalizeTaxId = (value: string): string =>
  value.toUpperCase().replace(/[^A-Z0-9]/g, '');
