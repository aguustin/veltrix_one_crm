/**
 * Cursores opacos para paginación por clave (keyset). Ver docs/arquitectura.md §10.
 *
 * El cursor codifica los valores de la última fila de la página en el orden de la consulta
 * y una huella del orden, para rechazar cursores usados con otro orden.
 */
export type CursorValue = string | number | boolean | null;

export interface CursorPayload {
  /** Valores de las columnas de orden de la última fila (incluye siempre el id como desempate). */
  k: CursorValue[];
  /** Huella del orden con el que se generó. */
  o: string;
}

export class InvalidCursorError extends Error {
  constructor(message = 'Invalid cursor') {
    super(message);
    this.name = 'InvalidCursorError';
  }
}

export function encodeCursor(payload: CursorPayload): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string, expectedOrder: string): CursorPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw new InvalidCursorError();
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !Array.isArray((parsed as CursorPayload).k) ||
    typeof (parsed as CursorPayload).o !== 'string'
  ) {
    throw new InvalidCursorError();
  }
  const payload = parsed as CursorPayload;
  if (payload.o !== expectedOrder) {
    throw new InvalidCursorError('Cursor does not match the requested order');
  }
  return payload;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/**
 * Arma una página a partir de `limit + 1` filas leídas: si sobra una, hay página siguiente.
 */
export function toPage<T>(
  rows: T[],
  limit: number,
  order: string,
  keyOf: (row: T) => CursorValue[],
): Page<T> {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items[items.length - 1];
  return {
    items,
    nextCursor: hasMore && last !== undefined ? encodeCursor({ k: keyOf(last), o: order }) : null,
  };
}
