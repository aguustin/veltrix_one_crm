import { decodeCursor, InvalidCursorError, toPage, type CursorValue, type Page } from '@crm/shared';

export interface KeysetColumn {
  /** Campo del modelo de Prisma. */
  field: string;
  dir: 'asc' | 'desc';
  /** Los nulos van siempre al final. */
  nullable?: boolean;
  date?: boolean;
}

type Where = Record<string, unknown>;

/**
 * Paginación por clave sobre varias columnas, con `id` como desempate. Devuelve lo que necesita una
 * consulta de Prisma y el armado de la página.
 */
export function keyset(columns: KeysetColumn[], cursor: string | undefined, limit: number) {
  const all: KeysetColumn[] = [...columns, { field: 'id', dir: 'asc' }];
  const order = all.map((c) => `${c.field}.${c.dir}`).join(',');

  const after = (): Where | undefined => {
    if (!cursor) return undefined;
    const { k } = decodeCursor(cursor, order);
    if (k.length !== all.length) throw new InvalidCursorError();
    const values = k.map((v, i) => {
      if (v === null || !all[i]?.date) return v;
      const date = new Date(String(v));
      if (Number.isNaN(date.getTime())) throw new InvalidCursorError();
      return date;
    });
    const branches: Where[] = [];
    all.forEach((col, i) => {
      const value = values[i];
      // Después de un nulo (que va al final) sólo quedan otros nulos: decide la columna siguiente.
      if (value === null) return;
      const beyond: Where = { [col.field]: { [col.dir === 'asc' ? 'gt' : 'lt']: value } };
      const equal = all.slice(0, i).map((c, j) => ({ [c.field]: values[j] }));
      branches.push({
        AND: [...equal, col.nullable ? { OR: [beyond, { [col.field]: null }] } : beyond],
      });
    });
    return { OR: branches };
  };

  return {
    where: after(),
    orderBy: all.map((c) => ({
      [c.field]: c.nullable ? { sort: c.dir, nulls: 'last' as const } : c.dir,
    })),
    take: limit + 1,
    page<T>(rows: T[]): Page<T> {
      return toPage(rows, limit, order, (row) =>
        all.map(({ field }) => {
          const v = (row as Record<string, unknown>)[field];
          return (v instanceof Date ? v.toISOString() : (v ?? null)) as CursorValue;
        }),
      );
    },
  };
}
