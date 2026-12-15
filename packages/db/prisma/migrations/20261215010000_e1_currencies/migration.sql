-- E1 · Monedas habilitadas y tasas de cambio manuales.

-- CreateEnum
CREATE TYPE "rate_source" AS ENUM ('manual', 'provider');

-- CreateTable
CREATE TABLE "currency_setting" (
    "organization_id" UUID NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "is_enabled" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "currency_setting_pkey" PRIMARY KEY ("organization_id","currency")
);

-- CreateTable
CREATE TABLE "exchange_rate" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "rate_date" DATE NOT NULL,
    "rate_to_base" DECIMAL(20,10) NOT NULL,
    "source" "rate_source" NOT NULL DEFAULT 'manual',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "exchange_rate_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "exchange_rate_positive" CHECK ("rate_to_base" > 0)
);

-- CreateIndex
CREATE UNIQUE INDEX "exchange_rate_organization_id_currency_rate_date_key" ON "exchange_rate"("organization_id", "currency", "rate_date");

GRANT SELECT, INSERT, UPDATE, DELETE ON currency_setting, exchange_rate TO crm_app;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['currency_setting', 'exchange_rate'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO crm_app '
      'USING (organization_id = app_current_org()) '
      'WITH CHECK (organization_id = app_current_org())', t);
  END LOOP;
END
$$;
