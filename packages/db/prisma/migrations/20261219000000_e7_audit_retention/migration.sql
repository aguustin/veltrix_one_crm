-- =============================================================================
-- E7 · Retención de la auditoría (D12: 2 años)
-- La tabla sigue siendo append-only para la aplicación (sólo INSERT y SELECT). El único borrado
-- posible es el de filas de más de 2 años, desde una función de sistema acotada.
-- =============================================================================

CREATE OR REPLACE FUNCTION audit_log_immutable() RETURNS trigger
  LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE'
     AND current_user = 'crm_system'
     AND OLD.occurred_at < now() - interval '2 years' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'audit_log is append-only' USING ERRCODE = 'insufficient_privilege';
END
$$;

GRANT SELECT, DELETE ON audit_log TO crm_system;
CREATE POLICY system_retention_read ON audit_log FOR SELECT TO crm_system
  USING (occurred_at < now() - interval '2 years');
CREATE POLICY system_retention_delete ON audit_log FOR DELETE TO crm_system
  USING (occurred_at < now() - interval '2 years');

-- Elimina por lotes las filas vencidas de todas las organizaciones. Devuelve cuántas borró.
CREATE OR REPLACE FUNCTION app_purge_audit(p_limit integer)
  RETURNS integer
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  WITH gone AS (
    DELETE FROM audit_log a
     WHERE (a.id, a.occurred_at) IN (
       SELECT id, occurred_at FROM audit_log
        WHERE occurred_at < now() - interval '2 years'
        ORDER BY occurred_at
        LIMIT LEAST(GREATEST(p_limit, 1), 5000)
     )
    RETURNING 1
  )
  SELECT count(*)::integer FROM gone
$$;
ALTER FUNCTION app_purge_audit(integer) OWNER TO crm_system;
GRANT EXECUTE ON FUNCTION app_purge_audit(integer) TO crm_app;
