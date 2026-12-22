import { GROUP_LIMIT, type GroupsDto } from '@crm/contracts';

/** `groupBy` de un modelo de Prisma, reducido a lo que se usa aquí. */
export type GroupBy = (args: {
  by: string[];
  where: unknown;
  _count: { _all: true };
}) => Promise<Record<string, unknown>[]>;

/**
 * Cantidad de registros por valor de `field` (agrupación de tablas, E8). Los grupos van de más a
 * menos registros; sin valor (null) va al final.
 */
export async function groupCount(
  groupBy: GroupBy,
  field: string,
  where: unknown,
  /** Nombres de los usuarios, para los grupos por responsable. */
  members?: (ids: string[]) => Promise<Map<string, { name: string }>>,
): Promise<GroupsDto> {
  const rows = await groupBy({ by: [field], where, _count: { _all: true } });
  const items = rows
    .map((r) => ({
      key: r[field] === null || r[field] === undefined ? null : String(r[field]),
      count: (r._count as { _all: number })._all,
    }))
    .sort((a, b) => (a.key === null ? 1 : b.key === null ? -1 : b.count - a.count));
  const shown = items.slice(0, GROUP_LIMIT);
  if (field === 'ownerId' && members) {
    const names = await members(shown.flatMap((g) => (g.key ? [g.key] : [])));
    return {
      field,
      items: shown.map((g) => {
        const name = g.key ? names.get(g.key)?.name : undefined;
        return name ? { ...g, label: name } : g;
      }),
      capped: items.length > GROUP_LIMIT,
    };
  }
  return { field, items: shown, capped: items.length > GROUP_LIMIT };
}
