import { Prisma } from '@crm/db';
import type { Tx } from '../../core/db/prisma.service';

/**
 * Recalcula la última interacción (la última llamada, reunión o correo completado) y la próxima
 * actividad planificada de las oportunidades. No modifica la versión ni la fecha de edición.
 */
export async function refreshOpportunityDates(
  tx: Tx,
  opportunityIds: Iterable<string>,
): Promise<void> {
  // Orden estable: dos cambios simultáneos no se bloquean entre sí.
  const ids = [...new Set(opportunityIds)].sort();
  if (ids.length === 0) return;
  await tx.$executeRaw(Prisma.sql`
    WITH locked AS (
      SELECT id FROM opportunity WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR NO KEY UPDATE
    ), dates AS (
      SELECT k.id,
             max(a.completed_at) FILTER (WHERE a.status = 'completed' AND a.type <> 'task') AS last_at,
             min(coalesce(a.start_at, a.due_at)) FILTER (WHERE a.status = 'planned') AS next_at
        FROM locked k
        LEFT JOIN activity_link l ON l.opportunity_id = k.id
        LEFT JOIN activity a ON a.id = l.activity_id AND a.deleted_at IS NULL
       GROUP BY k.id
    )
    UPDATE opportunity d0 SET last_interaction_at = d.last_at, next_activity_at = d.next_at
      FROM dates d
     WHERE d0.id = d.id
       AND (d0.last_interaction_at, d0.next_activity_at) IS DISTINCT FROM (d.last_at, d.next_at)`);
}
