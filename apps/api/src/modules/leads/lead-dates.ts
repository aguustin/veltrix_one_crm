import { Prisma } from '@crm/db';
import type { Tx } from '../../core/db/prisma.service';

/**
 * Recalcula las fechas que dependen de las actividades del lead: primer contacto (la primera llamada,
 * reunión o correo completado, V10), última interacción y próxima actividad. No modifica la versión
 * ni la fecha de edición del lead.
 */
export async function refreshLeadDates(tx: Tx, leadIds: Iterable<string>): Promise<void> {
  // Orden estable: dos cambios simultáneos no se bloquean entre sí.
  const ids = [...new Set(leadIds)].sort();
  if (ids.length === 0) return;
  await tx.$executeRaw(Prisma.sql`
    WITH locked AS (
      SELECT id FROM lead WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR NO KEY UPDATE
    ), dates AS (
      SELECT k.id,
             min(a.completed_at) FILTER (WHERE a.status = 'completed' AND a.type <> 'task') AS first_at,
             max(a.completed_at) FILTER (WHERE a.status = 'completed' AND a.type <> 'task') AS last_at,
             min(coalesce(a.start_at, a.due_at)) FILTER (WHERE a.status = 'planned') AS next_at
        FROM locked k
        LEFT JOIN activity_link l ON l.lead_id = k.id
        LEFT JOIN activity a ON a.id = l.activity_id AND a.deleted_at IS NULL
       GROUP BY k.id
    )
    UPDATE lead d0 SET first_contacted_at = d.first_at,
                       last_interaction_at = d.last_at,
                       next_activity_at = d.next_at
      FROM dates d
     WHERE d0.id = d.id
       AND (d0.first_contacted_at, d0.last_interaction_at, d0.next_activity_at)
           IS DISTINCT FROM (d.first_at, d.last_at, d.next_at)`);
}
