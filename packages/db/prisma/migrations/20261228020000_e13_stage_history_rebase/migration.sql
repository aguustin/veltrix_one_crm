-- E13: el cambio de moneda base reexpresa el historial de etapas. La tabla sigue siendo inmutable
-- para la aplicación (REVOKE UPDATE desde E5): sólo esta función, dueña crm_system, puede cambiar
-- `amount_base_at_change`, y sólo de la organización actual mientras su cambio de moneda está en curso.

GRANT SELECT ON "base_currency_change" TO crm_system;
CREATE POLICY system_rebase ON "base_currency_change" FOR SELECT TO crm_system
  USING (organization_id = (SELECT app_current_org()));

GRANT SELECT ON "exchange_rate" TO crm_system;
CREATE POLICY system_rebase ON "exchange_rate" FOR SELECT TO crm_system
  USING (organization_id = (SELECT app_current_org()));

GRANT SELECT, UPDATE ("amount_base_at_change") ON "opportunity_stage_history" TO crm_system;
CREATE POLICY system_rebase_read ON "opportunity_stage_history" FOR SELECT TO crm_system
  USING (organization_id = (SELECT app_current_org()));
CREATE POLICY system_rebase_update ON "opportunity_stage_history" FOR UPDATE TO crm_system
  USING (organization_id = (SELECT app_current_org()))
  WITH CHECK (organization_id = (SELECT app_current_org()));

CREATE OR REPLACE FUNCTION app_rebase_stage_history(p_to text, p_tz text) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_org uuid := app_current_org();
  v_count integer;
BEGIN
  IF v_org IS NULL OR NOT EXISTS (
    SELECT 1 FROM base_currency_change c
     WHERE c.organization_id = v_org AND c.status = 'running' AND c.to_currency = p_to
  ) THEN
    RAISE EXCEPTION 'no base currency change running' USING ERRCODE = 'insufficient_privilege';
  END IF;
  WITH x AS (
    SELECT t.id,
           (SELECT r.rate_to_base FROM exchange_rate r
             WHERE r.organization_id = v_org AND r.currency = p_to
               AND r.rate_date <= (t.changed_at AT TIME ZONE p_tz)::date
             ORDER BY r.rate_date DESC LIMIT 1) AS f
      FROM opportunity_stage_history t
     WHERE t.organization_id = v_org AND t.amount_base_at_change IS NOT NULL
  )
  UPDATE opportunity_stage_history t
     SET amount_base_at_change = round(t.amount_base_at_change / x.f, 2)
    FROM x
   WHERE x.id = t.id AND x.f IS NOT NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END
$$;
ALTER FUNCTION app_rebase_stage_history(text, text) OWNER TO crm_system;
REVOKE ALL ON FUNCTION app_rebase_stage_history(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_rebase_stage_history(text, text) TO crm_app;
