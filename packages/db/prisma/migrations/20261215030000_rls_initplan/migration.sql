-- La organización vigente se evalúa una sola vez por consulta (InitPlan) en lugar de una vez por fila.
-- El aislamiento es el mismo: solo cambia el plan. organization_ref compara su propio id y no se toca.
DO $$
DECLARE t record;
BEGIN
  FOR t IN
    SELECT c.relname AS tabla
    FROM pg_policy p
    JOIN pg_class c ON c.oid = p.polrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND p.polname = 'tenant_isolation' AND c.relname <> 'organization_ref'
  LOOP
    EXECUTE format(
      'ALTER POLICY tenant_isolation ON public.%I USING (organization_id = (SELECT app_current_org())) WITH CHECK (organization_id = (SELECT app_current_org()))',
      t.tabla);
  END LOOP;
END $$;
