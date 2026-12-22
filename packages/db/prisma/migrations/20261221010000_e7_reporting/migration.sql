-- E7: snapshots diarios del pipeline (R-PER), tablero de Inicio por usuario y modo demostración.

CREATE TABLE "pipeline_snapshot" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "snapshot_date" DATE NOT NULL,
    "pipeline_id" UUID NOT NULL,
    "stage_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "team_id" UUID,
    "deal_type" "deal_type" NOT NULL,
    "open_count" INTEGER NOT NULL,
    "amount_base" DECIMAL(18,2) NOT NULL,
    "weighted_base" DECIMAL(18,2) NOT NULL,
    "stalled_count" INTEGER NOT NULL,
    "stalled_amount_base" DECIMAL(18,2) NOT NULL,
    "without_amount" INTEGER NOT NULL,
    "without_rate" INTEGER NOT NULL,
    "fx_rates_used" JSONB NOT NULL,

    CONSTRAINT "pipeline_snapshot_pkey" PRIMARY KEY ("id")
);
-- El equipo y el tipo forman parte del grano para poder filtrar por ellos en fechas pasadas (K01).
CREATE UNIQUE INDEX "pipeline_snapshot_grain_key"
  ON "pipeline_snapshot"("organization_id", "snapshot_date", "stage_id", "owner_id", "team_id", "deal_type")
  NULLS NOT DISTINCT;

-- Un día con snapshot tomado, aunque no hubiera oportunidades abiertas.
CREATE TABLE "pipeline_snapshot_run" (
    "organization_id" UUID NOT NULL,
    "snapshot_date" DATE NOT NULL,
    "taken_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "pipeline_snapshot_run_pkey" PRIMARY KEY ("organization_id", "snapshot_date")
);

CREATE TABLE "dashboard_layout" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "widgets" JSONB NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "dashboard_layout_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "dashboard_layout_organization_id_member_id_key"
  ON "dashboard_layout"("organization_id", "member_id");
ALTER TABLE "dashboard_layout" ADD CONSTRAINT "dashboard_layout_organization_id_member_id_fkey"
  FOREIGN KEY ("organization_id", "member_id") REFERENCES "member"("organization_id", "id")
  ON DELETE CASCADE ON UPDATE RESTRICT;

-- Modo demostración (R-EXC): con datos de demostración cargados, los indicadores los incluyen.
ALTER TABLE "org_settings" ADD COLUMN "demo_data_at" TIMESTAMPTZ(6);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pipeline_snapshot', 'pipeline_snapshot_run', 'dashboard_layout']
  LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO crm_app
         USING (organization_id = (SELECT app_current_org()))
         WITH CHECK (organization_id = (SELECT app_current_org()))', t);
  END LOOP;
END $$;
