-- E19 (D43): uso de la PWA, agregado. Ninguna columna identifica personas, registros ni navegadores.
CREATE TABLE "usage_daily" (
    "organization_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "device" VARCHAR(10) NOT NULL,
    "os" VARCHAR(10) NOT NULL,
    "mode" VARCHAR(10) NOT NULL,
    "event" VARCHAR(30) NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "usage_daily_pkey" PRIMARY KEY ("organization_id", "day", "device", "os", "mode", "event"),
    CONSTRAINT "usage_daily_device_check" CHECK ("device" IN ('mobile', 'tablet', 'desktop')),
    CONSTRAINT "usage_daily_os_check" CHECK ("os" IN ('ios', 'android', 'other')),
    CONSTRAINT "usage_daily_mode_check" CHECK ("mode" IN ('installed', 'browser')),
    CONSTRAINT "usage_daily_count_check" CHECK ("count" >= 0)
);

GRANT SELECT, INSERT, UPDATE ON "usage_daily" TO crm_app;
ALTER TABLE "usage_daily" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "usage_daily" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "usage_daily" TO crm_app
  USING (organization_id = (SELECT app_current_org()))
  WITH CHECK (organization_id = (SELECT app_current_org()));

-- Reporte de la evaluación: totales entre organizaciones, sin identificarlas.
GRANT SELECT, DELETE ON "usage_daily" TO crm_system;
CREATE POLICY system_access ON "usage_daily" TO crm_system USING (true);

CREATE OR REPLACE FUNCTION app_usage_report(p_from date, p_to date)
  RETURNS TABLE (week date, device text, os text, mode text, event text, total bigint, organizations bigint)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT date_trunc('week', u.day)::date, u.device::text, u.os::text, u.mode::text, u.event::text,
         sum(u.count)::bigint, count(DISTINCT u.organization_id)::bigint
    FROM usage_daily u
   WHERE u.day BETWEEN p_from AND p_to
   GROUP BY 1, 2, 3, 4, 5
   ORDER BY 1, 2, 3, 4, 5
$$;
ALTER FUNCTION app_usage_report(date, date) OWNER TO crm_system;
REVOKE ALL ON FUNCTION app_usage_report(date, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_usage_report(date, date) TO crm_app;

-- Retención: 400 días (un año completo más el período en curso).
CREATE OR REPLACE FUNCTION app_purge_usage(p_before date)
  RETURNS bigint
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  WITH d AS (DELETE FROM usage_daily WHERE day < p_before RETURNING 1) SELECT count(*) FROM d
$$;
ALTER FUNCTION app_purge_usage(date) OWNER TO crm_system;
REVOKE ALL ON FUNCTION app_purge_usage(date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_purge_usage(date) TO crm_app;
