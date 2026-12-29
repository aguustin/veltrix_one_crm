-- E13: app_organizations_with_due_work() (dueña crm_system) ahora lee `notification` para las
-- notificaciones pospuestas que vencen y las que esperan un resumen. Igual que las demás tablas que
-- recorre (E3), crm_system sólo puede leerla.
GRANT SELECT ON "notification" TO crm_system;
CREATE POLICY system_access ON "notification" FOR SELECT TO crm_system USING (true);
