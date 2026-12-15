-- Roles de base de datos para desarrollo local.
-- En entornos gestionados, estos roles los crea el equipo de operación (ver docs/arquitectura.md §7).
--
--   crm_app       rol de grupo con los privilegios de la aplicación (sin BYPASSRLS, no dueño de tablas)
--   crm_app_user  usuario de conexión de la API y el worker, miembro de crm_app
--   postgres      dueño del esquema; ejecuta migraciones

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'crm_app') THEN
    CREATE ROLE crm_app NOLOGIN NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'crm_app_user') THEN
    CREATE ROLE crm_app_user LOGIN PASSWORD 'crm_app_dev' NOBYPASSRLS IN ROLE crm_app;
  END IF;
END
$$;

GRANT CONNECT ON DATABASE crm TO crm_app;
