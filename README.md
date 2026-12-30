# Veltrix One · CRM

Producto CRM del ecosistema Veltrix. La planificación completa (producto, UX/UI, arquitectura, datos, etapas, integración con la plataforma, indicadores y decisiones) está en [docs/](docs/README.md).

Estado: **plan completo**. Las etapas E0–E19 están terminadas y aprobadas (2026-12-30). El detalle de cada etapa, lo que quedó sin verificar y las dependencias de la plataforma están en [docs/implementacion.md](docs/implementacion.md).

## Arranque local (un comando)

Requisitos: Node 20.17+ (ver `.nvmrc`), pnpm 10, Docker.

```bash
pnpm install
pnpm dev
```

`pnpm dev`:

1. Crea `.env` desde `.env.example` si no existe.
2. Levanta PostgreSQL, Redis, almacenamiento de archivos y Mailpit con Docker Compose.
3. Genera el cliente Prisma y aplica las migraciones (incluye RLS).
4. Crea el bucket de archivos.
5. Inicia los servicios con recarga:

| Servicio                                                    | URL                                                                             |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Web (BFF)                                                   | http://localhost:3000                                                           |
| API + worker                                                | http://localhost:3001 (salud: `/health/ready`, OpenAPI: `/api/v1/openapi.json`) |
| Plataforma Veltrix **simulada** (OIDC, directorio, consola) | http://localhost:4000/admin                                                     |
| Mailpit                                                     | http://localhost:8025                                                           |
| Almacenamiento de archivos (S3)                             | http://localhost:8333                                                           |
| PostgreSQL                                                  | `localhost:55432` (55432 para no chocar con instalaciones locales)              |

Para entrar, abre http://localhost:3000. La plataforma simulada muestra los usuarios sembrados y permite elegir con qué organización entrar. Por ejemplo, Ana Gómez en Acme Distribución. Desde la consola (`/admin`) se puede:

- habilitar o deshabilitar el CRM;
- suspender una organización;
- cambiar de plan;
- dar o quitar acceso;
- desactivar usuarios;
- revocar sesiones.

Cada acción emite un evento firmado hacia el CRM.

En local no hay antivirus: los archivos se dan por limpios (`FILE_SCANNER=none`, que no se admite en producción). Para usar ClamAV, levántalo con `docker compose -f docker/docker-compose.dev.yml --profile scanner up -d clamav` y pon `FILE_SCANNER=clamav` en `.env`.

> `tools/dev-platform` **no** es el contrato real de la plataforma: implementa las formas conceptuales de [docs/integracion-plataforma.md](docs/integracion-plataforma.md) para desarrollar desacoplados.

## Comandos

| Comando                                                     | Qué hace                                                                                                                                        |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                                                  | Arranque local completo                                                                                                                         |
| `pnpm infra:up` / `infra:down` / `infra:reset`              | Infraestructura Docker (reset borra volúmenes)                                                                                                  |
| `pnpm db:migrate`                                           | Aplica migraciones                                                                                                                              |
| `pnpm db:synthetic -- --orgs 50 --members 40 --audit 20000` | Dataset sintético para pruebas de rendimiento                                                                                                   |
| `pnpm lint` · `pnpm typecheck` · `pnpm test`                | Calidad y pruebas unitarias (Turborepo)                                                                                                         |
| `pnpm test:integration`                                     | Pruebas de integración con Testcontainers: aislamiento RLS, outbox exactamente una vez, auditoría inmutable, contrato de plataforma y spike R03 |
| `pnpm smoke`                                                | Prueba de humo de punta a punta contra `pnpm dev` en marcha (login, CSRF, refresco, logout, back-channel)                                       |
| `pnpm boundaries`                                           | Reglas de límites entre módulos de la API                                                                                                       |
| `pnpm --filter @crm/api usage:report`                       | Reporte de uso móvil de la PWA para decidir sobre una app nativa (E19). Acepta `--weeks 8` y `--json`                                           |
| `pnpm run ci`                                               | Pipeline completo de CI, independiente del proveedor (`pnpm ci` es un comando reservado de pnpm)                                                |

## Estructura

```
apps/
  api/            NestJS (Fastify): entrypoints HTTP y worker; core (tenancy, outbox, colas) y módulos de dominio (clientes, leads, ventas, actividades, automatizaciones, integraciones…)
  web/            Next.js App Router + BFF (sesión OIDC en Redis, proxy /api, CSRF, back-channel logout)
packages/
  db/             Prisma: esquema, migraciones con RLS, generador de datos sintéticos
  contracts/      Contratos Zod compartidos (errores problem+json, DTOs, eventos)
  i18n/           Catálogos es/en y formateadores
  shared/         UUIDv7, reloj inyectable, cursores
  config/         ESLint y TypeScript compartidos
tools/
  dev-platform/   Plataforma Veltrix simulada (solo desarrollo y CI)
docker/           Compose de desarrollo, init de PostgreSQL, Dockerfiles
scripts/          dev, ci y smoke
```

## Seguridad multi-tenant (resumen)

- La API se conecta como `crm_app_user`. Ese rol no tiene `BYPASSRLS` y no es dueño de las tablas.
- Toda tabla de negocio tiene `organization_id` y RLS forzada (`FORCE ROW LEVEL SECURITY`).
- `TenantDb.run` abre una transacción con `SET LOCAL app.org_id`.
- Una extensión de Prisma valida la organización en cada operación y falla cerrado.
- El trabajo de sistema entre organizaciones usa funciones `SECURITY DEFINER` acotadas, cuyo dueño es `crm_system`.
- La auditoría es append-only: la aplicación solo tiene `INSERT` y `SELECT`, y un trigger impide modificaciones.

El detalle está en [docs/arquitectura.md §7](docs/arquitectura.md#7-multi-tenancy).
