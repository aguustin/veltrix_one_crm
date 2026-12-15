const normalize = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

/**
 * Coincidencia para listas con búsqueda: todas las palabras, sin distinguir acentos ni mayúsculas.
 * La búsqueda difusa de cmdk trae resultados que no contienen lo escrito.
 */
export function matchText(value: string, search: string, keywords: string[] = []): number {
  const text = normalize([value, ...keywords].join(' '));
  const query = normalize(search).trim();
  if (!query.split(/\s+/).every((word) => text.includes(word))) return 0;
  return text.startsWith(query) ? 1 : 0.5;
}
