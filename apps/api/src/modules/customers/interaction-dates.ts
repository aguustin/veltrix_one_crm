import { Prisma } from '@crm/db';
import type { Tx } from '../../core/db/prisma.service';

/**
 * Recalcula la última interacción y la próxima actividad de los registros indicados. Una tarea
 * completada no es una interacción; las actividades eliminadas o canceladas no cuentan. No modifica
 * la versión ni la fecha de edición del registro.
 */
export async function refreshInteractionDates(tx: Tx, partyIds: Iterable<string>): Promise<void> {
  // Orden estable: dos cambios simultáneos no se bloquean entre sí.
  const ids = [...new Set(partyIds)].sort();
  if (ids.length === 0) return;
  await tx.$executeRaw(Prisma.sql`
    WITH locked AS (
      SELECT id FROM party WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR NO KEY UPDATE
    ), dates AS (
      SELECT k.id,
             max(a.completed_at) FILTER (WHERE a.status = 'completed' AND a.type <> 'task') AS last_at,
             min(coalesce(a.start_at, a.due_at)) FILTER (WHERE a.status = 'planned') AS next_at
        FROM locked k
        LEFT JOIN activity_link l ON l.party_id = k.id
        LEFT JOIN activity a ON a.id = l.activity_id AND a.deleted_at IS NULL
       GROUP BY k.id
    )
    UPDATE party p SET last_interaction_at = d.last_at, next_activity_at = d.next_at
      FROM dates d
     WHERE p.id = d.id
       AND (p.last_interaction_at, p.next_activity_at) IS DISTINCT FROM (d.last_at, d.next_at)`);
}
