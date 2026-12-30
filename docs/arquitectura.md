# Arquitectura técnica

Cubre el bloque D. Las entidades se detallan en [modelo-datos.md](modelo-datos.md); las dependencias con la plataforma central figuran como `DP##` en [decisiones-pendientes.md](decisiones-pendientes.md#3-dependencias-con-la-plataforma-central).

---

## 1. Decisiones de arquitectura (resumen)

| # | Decisión | Motivo | Alternativa descartada |
|---|---|---|---|
| A1 | **Monolito modular** en NestJS (un despliegue de API + un proceso worker del mismo código). | Equipo reducido, dominio muy relacionado (casi todo referencia a clientes y oportunidades), transacciones entre módulos frecuentes. Los límites de módulo se imponen en código, no en red. | Microservicios: costo operativo y de consistencia sin beneficio a esta escala. |
| A2 | **Next.js** (App Router) para la web, con un **BFF delgado** sólo para sesión y proxy de API. | Rutas, layouts, i18n y SSR de la carcasa; tokens fuera del JavaScript del navegador. La lógica de negocio vive sólo en la API. | SPA pura con tokens en el navegador (mayor superficie de ataque); lógica en server actions (duplicaría el backend). |
| A3 | **PostgreSQL** único, esquema compartido, `organization_id` en toda tabla de tenant + **Row Level Security** como segunda barrera. | Aislamiento verificable, costo bajo, operaciones simples para cientos de organizaciones de 25–100 usuarios. | Base o esquema por tenant: migraciones y conexiones costosas sin necesidad actual. |
| A4 | **Prisma** como ORM + SQL explícito para reportes, búsqueda y políticas RLS. | Productividad y tipado; los casos que Prisma resuelve mal se escriben en SQL tipado (`$queryRaw` / TypedSQL). | ORM exclusivo para todo. |
| A5 | **Outbox transaccional + BullMQ (Redis)** para eventos de dominio, tareas en segundo plano y tareas programadas. | Garantiza que ningún evento se pierda ni se emita sin commit; BullMQ cubre reintentos, demoras, prioridades y cron. | Broker dedicado (Kafka/RabbitMQ): complejidad prematura. |
| A6 | **Puerto de plataforma** (`PlatformPort`) compuesto por interfaces internas con adaptadores de desarrollo, nulos y reales. Arquitectura objetivo aprobada (`DP01`–`DP04`, `DP07`); contratos pendientes de validar. | El CRM avanza sin inventar contratos y los aísla en un único módulo ([integracion-plataforma.md](integracion-plataforma.md)). | Acoplar el CRM a supuestos sobre la API de la plataforma. |
| A7 | **Permisos con catálogo propio del CRM**, evaluados en la API mediante un único servicio de acceso que genera predicados SQL. | Los permisos por módulo/acción/alcance son específicos del dominio; un único punto evita fugas en búsqueda, reportes y exportaciones. | Chequeos dispersos por controlador. |
| A8 | **Campos personalizados en JSONB** validados por definiciones. | Flexibilidad sin EAV; índices GIN y expresiones cuando haga falta. | EAV (consultas complejas y lentas); columnas dinámicas (migraciones por tenant). |
| A9 | **Búsqueda con PostgreSQL** (FTS + `pg_trgm` + `unaccent`) sobre una tabla de índice. | Suficiente para el volumen objetivo, permisos aplicables con SQL, cero infraestructura extra. Camino de migración documentado. | Elasticsearch/OpenSearch desde el día 1. |
| A10 | **Contratos compartidos con Zod** (`packages/contracts`) → validación en API, tipos en web y OpenAPI generado. | Una fuente de verdad para DTOs, eventos y catálogo de permisos. | Tipos duplicados manualmente. |
| A11 | **PDF por HTML + Chromium headless (Playwright) en el worker.** | Fidelidad de diseño para plantillas con identidad de marca; mismo HTML para vista previa y PDF. | Librerías de PDF por primitivas (difícil de personalizar por cliente). |
| A12 | **Almacenamiento de archivos S3-compatible** con URLs prefirmadas de corta duración. | Estándar, portable entre proveedores (SeaweedFS en local). | Archivos en base de datos o disco local. |
| A13 | **Portabilidad entre proveedores de nube** (`D31`, aprobado posponer la elección): sólo componentes con API estándar. | La elección del proveedor se pospone hasta tener requisitos y costos; la arquitectura no debe condicionarla. | Servicios propietarios sin equivalente (colas, funciones serverless, bases de datos propietarias). |
| A14 | **Identidad compartida separada de los datos de negocio** (`D06`/`DP11`, aprobado): el CRM es dueño de la relación comercial; la vinculación con otros productos es opcional, por identificador global y sujeta a políticas. | Evita duplicar maestros de clientes sin exponer datos (en especial los clínicos). | Un maestro de clientes común a todos los productos. |
| A15 | **Indicadores especificados antes de implementarlos** (`D11`, aprobado) y calculados en un único módulo. | Evita métricas ambiguas o inconsistentes entre pantallas. | Cálculos en cada pantalla. |

---

## 2. Vista general

```mermaid
flowchart LR
  subgraph Cliente
    B[Navegador / PWA]
  end
  subgraph Veltrix_Plataforma[Plataforma central Veltrix]
    IDP[Identidad OIDC/OAuth 2.0<br/>DP01]
    DIR[Directorio de organizaciones y usuarios<br/>DP02-DP03]
    SUB[Suscripciones y habilitaciones<br/>DP04]
    SEC[Seguridad de acceso<br/>2FA, sesiones, IP, intentos<br/>DP05-DP06]
  end
  subgraph CRM[Veltrix One · CRM]
    WEB[apps/web<br/>Next.js + BFF sesión]
    API[API NestJS<br/>monolito modular]
    WRK[Worker NestJS<br/>colas, cron, PDF, importaciones]
    PG[(PostgreSQL<br/>RLS por organización)]
    RD[(Redis<br/>BullMQ, caché, pub/sub)]
    S3[(Almacenamiento S3)]
  end
  EXT[Proveedor de correo / push<br/>DP08]
  B -->|HTTPS, cookie de sesión| WEB
  WEB -->|login OIDC| IDP
  WEB -->|proxy /api con access token| API
  API --> PG
  API --> RD
  API -->|URLs prefirmadas| S3
  WRK --> PG
  WRK --> RD
  WRK --> S3
  WRK --> EXT
  API -->|validación de token JWKS| IDP
  DIR -->|eventos o webhooks de altas/bajas| API
  SUB -->|habilitación del producto y plan| API
  SEC -->|eventos de seguridad| API
  B -.->|SSE notificaciones| WEB
```

---

## 3. Límites con la plataforma Veltrix

El detalle completo (responsabilidades, contratos C01–C11, ciclo de vida del tenant, identidad global entre productos y la checklist de validación) está en **[integracion-plataforma.md](integracion-plataforma.md)**. Acá queda sólo lo que afecta la estructura técnica.

### 3.1. Decisiones aprobadas que condicionan la arquitectura

- **DP01:** el CRM es *relying party* OIDC/OAuth 2.0. No tiene login propio.
- **DP02 / DP03:** organizaciones y usuarios se administran en la plataforma. El CRM mantiene espejos (`OrganizationRef`, `Member`) identificados por el id global **opaco** y usa ids internos `uuid` para las claves foráneas y la RLS.
- **DP04:** las habilitaciones, funcionalidades y límites vienen de la plataforma y el CRM las aplica (feature gating en API y UI).
- **DP07:** los roles globales no otorgan acceso a datos comerciales. Los roles funcionales del CRM son del CRM (§9).
- **D06 / DP11:** vínculos opcionales con identidades globales; sin datos de negocio compartidos por defecto.

### 3.2. Puerto de plataforma

El módulo `platform` expone al resto del CRM interfaces internas (no son contratos de la plataforma) y es el único que conoce los adaptadores:

```ts
// Interfaces internas del CRM — firmas ilustrativas
interface IdentityProvider      { verifyAccessToken(t: string): Promise<VerifiedIdentity>; onSessionRevoked(h: Handler): void; }
interface OrganizationDirectory { getOrganization(globalOrgId: string): Promise<PlatformOrganization>; }
interface UserDirectory         { listMembers(globalOrgId: string, cursor?: string): Promise<Page<PlatformMember> | null>; getMember(globalOrgId: string, globalUserId: string): Promise<PlatformMember | null>; }
interface EntitlementService    { getEntitlements(globalOrgId: string): Promise<Entitlements>; }   // plan, features, limits
interface PlatformRoleReader    { getGlobalRoles(globalOrgId: string, globalUserId: string): Promise<string[]>; }
interface SecurityEventGateway  { report(e: CrmSecurityEvent): Promise<void>; query(f: SecurityEventFilter): Promise<Page<SecurityEvent>>; }
interface PlatformEventReceiver { handle(envelope: PlatformEventEnvelope): Promise<void>; }        // idempotente
interface GlobalIdentityService { link(…): Promise<IdentityLinkResult>; unlink(…): Promise<void>; findCandidates(…): Promise<Candidate[]>; }
interface SharingPolicyService  { isAllowed(source, target, entityType, fields, purpose): Promise<PolicyDecision>; }
```

Adaptadores: `Dev*` (local completo, con simulación de eventos), `Veltrix*` (a medida que se validen los contratos) y `Null*` (identidad global, compartición y productos desactivados). Desde E17, `ECOSYSTEM_ADAPTER` elige `dev` o `null` para la identidad global, las políticas y los productos Veltrix; producción usa `null` hasta validar DP15, DP18 y C09. Hay pruebas de contrato orientadas al consumidor para cada interfaz.

Sincronización: eventos de plataforma (C08) + reconciliación periódica (cada 6 h) + creación perezosa de `Member` en el primer acceso.

---

## 4. Stack tecnológico

| Capa | Tecnología | Justificación |
|---|---|---|
| Lenguaje | TypeScript estricto en todo el repositorio | Conocido; tipos compartidos front/back. |
| Monorepo | **pnpm workspaces + Turborepo** | Caché de builds, tareas por paquete, simple. |
| Web | **Next.js (App Router)**, React | Conocido; layouts anidados, i18n por ruta, BFF de sesión. |
| Datos en cliente | **TanStack Query** | Caché, invalidación, actualizaciones optimistas (Kanban, edición en línea). |
| Tablas | **TanStack Table** + **TanStack Virtual** | Tabla sin estilos, columnas configurables, virtualización. |
| Formularios | **React Hook Form + Zod** (esquemas de `packages/contracts`) | Validación compartida con la API. |
| Componentes base | **Radix UI** (primitivas accesibles) + componentes propios en `packages/ui` | Accesibilidad resuelta; estilo 100 % propio (no se adopta un kit con identidad ajena). |
| Estilos | **Tailwind CSS** con *preset* de tokens (variables CSS por tema) | Tokens semánticos → temas claro/oscuro por variables; consistencia. |
| Arrastrar y soltar | **dnd-kit** | Accesible (teclado), Kanban y reordenamientos. |
| Gráficos | **Recharts** (validar en E7 contra visx si hay límites) | Suficiente para barras/líneas/embudo; tematizable. |
| Calendario | **FullCalendar** (núcleo MIT) con estilos propios (`D22`) | Vistas día/semana/mes, arrastre; evita construir uno propio. |
| Editor enriquecido | **Tiptap** (núcleo MIT) | Menciones, variables de plantilla, salida JSON/HTML controlada. |
| i18n | **next-intl** (web) + catálogos ICU compartidos en `packages/i18n` (también usados por el backend en correos y PDF) | Mensajes con plurales y formatos; un único catálogo. |
| Fechas | `date-fns` + `date-fns-tz` (o Temporal cuando sea estable en el runtime) | Zonas horarias explícitas. |
| Dinero | `decimal.js` en dominio; `NUMERIC` en base | Nunca `float` para importes. |
| API | **NestJS** (adaptador Fastify) | Conocido; módulos, DI, guards, interceptores. |
| Validación API | Zod (pipe propio) + generación **OpenAPI** desde Zod | Contratos únicos. |
| ORM | **Prisma** + SQL tipado para consultas complejas | Conocido. |
| Base de datos | **PostgreSQL 16+** con `pg_trgm`, `unaccent`, `citext` | RLS, JSONB, FTS. |
| Colas y cron | **BullMQ** sobre **Redis 7** | Reintentos, demoras, repetibles; Redis también para caché y pub/sub de SSE. |
| Tiempo real | **Server-Sent Events** (notificaciones, progreso de trabajos) | Unidireccional y simple; WebSockets no son necesarios. |
| Archivos | S3-compatible (SeaweedFS en local) | Portabilidad. |
| PDF | Playwright/Chromium en imagen del worker | Ver A11. |
| Antivirus de adjuntos | ClamAV en contenedor (a validar `D23`) | Archivos subidos por usuarios y potencialmente reenviados a clientes. |
| Observabilidad | **OpenTelemetry** + logs **pino** JSON + seguimiento de errores (Sentry o equivalente) | Estándar abierto, proveedor intercambiable. |
| Pruebas | Vitest, Testcontainers (PostgreSQL/Redis reales), Playwright (E2E), Storybook + pruebas visuales, axe | Ver §27. |
| Contenedores | Docker; Docker Compose para desarrollo | Conocido. |

Tecnologías nuevas propuestas respecto de las que ya se manejan: Redis/BullMQ (A5), Playwright para PDF (A11) y Turborepo; todas con justificación concreta.

---

## 5. Estructura del repositorio

```
/
├── apps/
│   ├── web/                     # Next.js: rutas, layouts, BFF de sesión (/api/* → API)
│   └── api/                     # NestJS: dos entrypoints sobre el mismo código
│       ├── src/main.http.ts     #   proceso HTTP
│       ├── src/main.worker.ts   #   proceso worker (colas, cron, outbox dispatcher, PDF)
│       └── src/modules/…        #   módulos de dominio (§6)
├── packages/
│   ├── contracts/               # Zod: DTOs, filtros, eventos de dominio, catálogo de permisos, códigos de error
│   ├── db/                      # schema.prisma, migraciones, SQL de RLS, seeds (demo y sectoriales)
│   ├── ui/                      # sistema de diseño: tokens, componentes, Storybook
│   ├── i18n/                    # catálogos es/en (ICU), formateadores de fecha/número/moneda
│   ├── shared/                  # utilidades puras: Money, ids (UUIDv7), fechas, resultados
│   └── config/                  # tsconfig, eslint (incl. reglas de límites de módulos), tailwind preset
├── tools/
│   └── dev-platform/            # plataforma simulada: OIDC de desarrollo + directorio sembrado
├── docker/                      # Dockerfiles (web, api) y docker-compose.dev.yml
└── docs/
```

---

## 6. Backend: módulos y capas

### 6.1. Módulos

| Módulo | Responsabilidad | Etapa |
|---|---|---|
| `core` | Contexto de request (org, usuario, request id), transacciones, RLS, errores, ids, paginación, outbox, reloj | E0 |
| `platform` | `PlatformPort`, sincronización de organizaciones/usuarios, habilitaciones | E0 |
| `access` | Roles, permisos, equipos, excepciones, compartidos, cálculo de acceso efectivo, predicados de visibilidad | E1 |
| `settings` | Configuración de organización, listas configurables, campos personalizados, vistas guardadas, formularios, monedas y tasas, plantillas sectoriales | E1, E8 |
| `audit` | Escritura y consulta de auditoría | E0, E7 |
| `customers` | Party, empresas, personas, relaciones, jerarquías, datos de contacto, duplicados y fusión | E2 |
| `collaboration` | Línea de tiempo, notas, documentos, comentarios y menciones | E2, E13 |
| `search` | Índice de búsqueda y consulta global | E2 |
| `activities` | Actividades, recurrencia, recordatorios, calendario | E3 |
| `notifications` | Generación, deduplicación, preferencias, entrega (app, correo, push), resúmenes, SSE | E3, E13 |
| `leads` | Leads, ciclo de vida, conversión | E4 |
| `sales` | Pipelines, etapas, oportunidades, historial de etapas, estancadas, pronóstico | E5 |
| `catalog` | Productos, categorías, paquetes, listas de precios, precios temporales, descuentos, resolución de precio | E6 |
| `proposals` | Propuestas, versiones, líneas, cálculo, aprobaciones, plantillas, PDF | E6 |
| `reporting` | Dashboards, consultas de indicadores, snapshots, reportes guardados | E7, E12 |
| `data-exchange` | Importaciones y exportaciones | E7 |
| `lifecycle` | Servicios contratados, renovaciones, salud de cliente | E9 |
| `communication` | Envío, recepción y registro de correos, plantillas, seguimiento | E10 |
| `automation` | Reglas, motor de evaluación, acciones, secuencias, asignación de leads, ejecuciones | E11 |
| `goals` | Objetivos y cálculo de avance | E12 |
| `integrations` | API pública, claves, webhooks, referencias externas, conectores | E14+ |

### 6.2. Capas dentro de cada módulo

```
controller  → valida entrada (Zod), resuelve contexto, mapea respuesta
application → casos de uso: transacción, autorización, auditoría, eventos de dominio
domain      → reglas puras y testeables (transiciones de etapa, cálculo de propuesta, conversión, precio)
infra       → repositorios Prisma / SQL, adaptadores externos
```

### 6.3. Reglas de dependencia

1. Un módulo sólo usa de otro su **API pública** (`modules/<x>/index.ts`): servicios de aplicación y tipos. Prohibido importar repositorios o tablas ajenas. Se verifica con reglas de límites en ESLint/dependency-cruiser en CI.
2. Las reacciones entre módulos (p. ej., "al ganar una oportunidad, recalcular salud del cliente") se hacen por **eventos de dominio**, no por llamadas directas, salvo que deban ocurrir en la misma transacción (p. ej., conversión de lead crea persona y oportunidad: el caso de uso de `leads` invoca servicios de `customers` y `sales` en una transacción).
3. `reporting` y `search` son **módulos de lectura**: pueden leer tablas de otros módulos mediante consultas SQL de sólo lectura declaradas en su capa `infra`, siempre aplicando el predicado de acceso de `access`.
4. Ningún módulo accede a Prisma sin pasar por el cliente con contexto de tenant (§7).

---

## 7. Multi-tenancy

- **Modelo**: base de datos compartida, esquema compartido. Toda tabla de negocio tiene `organization_id uuid not null`.
- **Barrera 1 — aplicación**: un cliente Prisma extendido inyecta `organization_id` en toda lectura/escritura a partir del contexto de request (`AsyncLocalStorage`). Las consultas SQL crudas usan un *helper* que exige el parámetro de organización.
- **Barrera 2 — base de datos (RLS)**: políticas `USING (organization_id = current_setting('app.org_id')::uuid)` en todas las tablas de tenant, con `FORCE ROW LEVEL SECURITY`. La aplicación se conecta con un rol **sin** `BYPASSRLS` y sin ser dueño de las tablas. Cada request ejecuta sus operaciones dentro de una transacción que fija `set_config('app.org_id', …, true)` (local a la transacción, compatible con *pooling* por transacción).
- **Procesos de sistema** (worker): cada trabajo lleva `organization_id` y abre su propio contexto; los trabajos multi-tenant (p. ej., "detectar estancadas") iteran por organización.
- **Rol de mantenimiento** separado con `BYPASSRLS` sólo para migraciones y tareas operativas auditadas.
- **Índices**: todo índice de búsqueda frecuente empieza por `organization_id`.
- **Unicidad**: las restricciones únicas incluyen `organization_id` (p. ej., número de propuesta).
- **Archivos**: claves de objeto con prefijo `org/{organization_id}/…`; el acceso siempre pasa por la API.
- **Caché y colas**: claves con prefijo de organización.
- **Pruebas obligatorias**: suite de aislamiento que crea dos organizaciones y verifica, endpoint por endpoint, que ningún dato cruza (incluye búsqueda, reportes, exportaciones, archivos, SSE).
- **Resultado del spike `R03` (E0)**, medido en local con PostgreSQL 16 en contenedor, 300 iteraciones por caso:

  | Caso | p50 | p95 |
  |---|---|---|
  | Consulta simple sin transacción | 0,7–0,9 ms | 1,7–2,4 ms |
  | Transacción de tenant con 1 consulta | 3,6–3,9 ms | 5,6–7,2 ms |
  | Transacción de tenant con 3 consultas | ~7 ms | ~10 ms |

  Con 200 transacciones concurrentes de 4 organizaciones, el contexto no se filtró entre conexiones del pool. **Decisión: se mantiene RLS en todas las tablas de negocio**; no se aplica el plan B (RLS sólo en tablas sensibles). Consecuencia: conviene agrupar las consultas de un caso de uso en una sola transacción (`TenantDb.run`). Las cifras son locales: falta repetirlas con volumen y latencia de red reales. Se reproduce con `pnpm --filter @crm/api spike:rls`.
- **Rendimiento de las políticas**: usan `(SELECT app_current_org())` para que PostgreSQL la evalúe una vez por consulta y no por fila. `LIKE` y los operadores de `jsonb` no pueden usar índices por debajo de una política RLS; las búsquedas por texto pasan por funciones `SECURITY DEFINER` (`app_search`, `app_similar_parties`) que filtran por organización dentro.
- **Crecimiento**: el modelo permite mover una organización grande a una base dedicada en el futuro (enrutamiento por tenant), sin cambiar el código de dominio.

---

## 8. Autenticación y sesión

Flujo objetivo (**`DP01` aprobado**: OIDC/OAuth 2.0). Los nombres de claims, las vidas útiles y los mecanismos concretos se validan según el contrato C01 de [integracion-plataforma.md](integracion-plataforma.md#c01--autenticación-oidcoauth-20-dp01).

1. El usuario entra al CRM → el BFF de Next.js redirige al login de la plataforma (Authorization Code + PKCE).
2. La plataforma autentica (contraseña, 2FA, políticas de IP — todo de su responsabilidad) y devuelve el código.
3. El BFF intercambia el código por tokens, guarda la sesión **del lado del servidor** (Redis) y entrega al navegador una cookie `HttpOnly; Secure; SameSite=Lax` con un identificador de sesión.
4. Cada llamada del navegador va a `/api/*` del BFF, que agrega el *access token* y reenvía a la API. Se refresca el token de forma transparente.
5. La API valida el JWT (firma por JWKS, emisor, audiencia `crm`, expiración), extrae `userId`, `orgId`, `sessionId` y verifica:
   - habilitación del producto CRM para la organización y el usuario (`DP04`, cacheada con TTL corto);
   - que el `Member` esté activo en el CRM;
   - restricciones de IP si la plataforma las delega en los productos (`DP05`).
6. **Revocación**: tokens de acceso de vida corta (≤ 10 min, a acordar) + OIDC Back-Channel Logout o un evento equivalente (C06) que invalida la sesión del BFF y la caché de habilitaciones. Objetivo: revocación efectiva en ≤ 60 s. Como alternativa, el BFF consulta el estado de la sesión al refrescar.
7. **Organización activa**: si un usuario pertenece a varias organizaciones, la organización viene en el token o se elige en la plataforma (`DP02`). El CRM nunca acepta el `orgId` desde el cuerpo o la URL sin verificar pertenencia.
8. **Protección CSRF**: cookies `SameSite` + token anti-CSRF en mutaciones vía BFF.
9. **Acceso de API (P3)**: claves de API u OAuth de clientes emitidos por la plataforma o por el CRM (`D24`), siempre asociados a un usuario técnico con rol del CRM.

---

## 9. Autorización y modelo de permisos

### 9.1. Conceptos

- **Permiso** = `recurso.acción` con **alcance** ∈ {`none`, `own`, `team`, `org`} para acciones sobre registros, o booleano para permisos especiales.
- **Recursos**: `customers`, `leads`, `opportunities`, `proposals`, `catalog`, `activities`, `services`, `goals`, `reports`, `automations`, `communication`, `imports`, `exports`, `audit`, `settings.*`, `users_teams`, `roles`.
- **Acciones estándar**: `view`, `create`, `edit`, `delete`, `export`, `import`, `assign` (transferir responsable/equipo).
- **Permisos especiales** (ejemplos del catálogo inicial): `opportunities.edit_probability`, `opportunities.reopen`, `proposals.edit_prices`, `proposals.approve`, `proposals.exceed_discount`, `customers.merge`, `fields.sensitive.view`, `reports.view_team_performance`, `audit.view`, `automations.manage`, `settings.pipelines.manage`, `settings.fields.manage`, `exports.large`.
- **Rol del CRM** (rol funcional del producto, `DP07`): conjunto de asignaciones permiso→alcance. Cada usuario con acceso al CRM tiene **exactamente un rol del CRM** (`S04`). Los **roles globales** de la plataforma no participan en la evaluación de permisos sobre datos. Sólo se usan para el arranque del administrador inicial y para la recuperación del rol de administrador del CRM (`D37`, `D38`).
- **Permisos de identidad compartida** (P3): `identity.link` (vincular o desvincular con identidades globales) y permisos de lectura de datos vinculados por producto (p. ej., `customers.view_linked_support`).
- **Equipo**: miembros y supervisores; un usuario puede estar en varios equipos.
- **Excepción (override)**: concesión o restricción de un permiso para un usuario concreto, opcionalmente con vencimiento. La restricción prevalece sobre la concesión.
- **Compartido (record share)**: acceso de lectura o edición a un registro concreto para un usuario o equipo.

### 9.2. Semántica de alcances (`S06`)

Para un usuario `u` y un registro `r` con `owner_id` y `team_id`:

| Alcance | `r` es accesible si |
|---|---|
| `own` | `r.owner_id = u` **o** `r` está compartido con `u` o con un equipo de `u` |
| `team` | lo anterior **o** `r.team_id ∈ equipos(u)` **o** `r.owner_id ∈ miembros(equipos donde u es supervisor)` |
| `org` | cualquier registro de la organización |

Los supervisores ven, con alcance `team`, también los registros de los miembros de sus equipos aunque el registro no tenga equipo asignado.

### 9.3. Entidades dependientes

| Entidad | Regla de visibilidad |
|---|---|
| Persona/empresa vinculada a una oportunidad visible | Los datos básicos (nombre, contacto principal) son visibles como **referencia** aunque el registro esté fuera de alcance; la ficha completa no. (`D25`) |
| Actividad | Visible si el usuario es responsable o participante, **o** si puede ver alguno de los registros vinculados y tiene `activities.view` ≥ `own`. |
| Nota | Privada: sólo autor. Compartida: hereda del registro vinculado. |
| Documento | Hereda del registro vinculado. Los marcados "restringidos" los ven, además de ver el registro, quien los subió y quien tenga el permiso especial `files.restricted` (E13, decidido el 2026-12-28). Hasta E12 alcanzaba con poder editar el registro. |
| Propuesta | Alcance propio de `proposals`, y siempre visible para quien ve la oportunidad si tiene `proposals.view` ≥ `own`. |
| Línea de tiempo | Cada entrada se filtra según la entidad de origen. |
| Notificación | Se genera sólo si el destinatario tiene acceso al registro en ese momento; se revalida al abrir. |

### 9.4. Evaluación

1. Por request se construye un `AccessContext` (rol, permisos efectivos con excepciones, equipos, equipos supervisados, versión de permisos). Se cachea 3 s en memoria de cada instancia (sin Redis): un cambio se refleja en ≤ 5 s sin volver a iniciar sesión. Los cambios de acceso leen siempre sin caché, dentro de una transacción que bloquea la configuración de la organización e incrementa `permission_version`.
2. Acciones sobre un registro: `access.assert(ctx, 'opportunities.edit', record)`.
3. Listados, búsqueda, reportes, exportaciones y conteos: `access.predicate(ctx, 'opportunities.view')` devuelve un fragmento SQL/Prisma `where` que se combina con los filtros del usuario. **Ningún** acceso de lectura a colecciones se hace sin este predicado (verificado por pruebas de matriz de permisos).
4. **Campos sensibles**: la serialización enmascara campos marcados sensibles si falta `fields.sensitive.view`; también se excluyen de filtros, ordenamiento, exportación y búsqueda para ese usuario.
5. La UI recibe los permisos efectivos (`GET /me/permissions`) para ocultar/deshabilitar acciones; la API es la única autoridad.
6. **Toda ruta declara su regla** (`@RequirePermission` o `@AnyMember`); sin regla, se deniega.
7. **Un permiso nunca supera al que requiere**: editar, eliminar, exportar o asignar quedan limitados al alcance de ver.
8. **Nadie concede más de lo que tiene**, ni modifica un rol o un usuario con más permisos que los propios. El rol "Administrador del CRM" tiene siempre todo el catálogo, no se edita y sólo lo asigna otro administrador; un cambio de rol no puede dejar la organización sin administrador activo.
9. **Automatizaciones** ejecutan como actor de sistema con permisos de organización, pero registran al creador de la regla; no pueden notificar a usuarios sin acceso al registro.

---

## 10. API y contratos

- REST + JSON bajo `/api/v1`. Recursos en plural, identificadores UUIDv7.
- **Listados**: `GET /api/v1/opportunities?view=…&cursor=…&limit=…` para casos simples; `POST /api/v1/opportunities/query` con cuerpo `{ filters, sort, cursor, limit, fields }` para filtros compuestos (el mismo DSL de filtros que usan vistas guardadas, reportes, exportaciones y automatizaciones, definido en `packages/contracts`).
- **Paginación por cursor**; conteo total opcional (`count=estimate|exact`).
- **Concurrencia optimista**: cada registro tiene `version`; las mutaciones envían `If-Match`; conflicto → `409`.
- **Idempotencia**: encabezado `Idempotency-Key` en creaciones y acciones (conversión, cierre, envío). Implementada desde E14 en todo `POST`: la misma clave con el mismo pedido repite la respuesta guardada durante 24 h; con otro pedido, `422`; si todavía está en curso, `409`.
- **Errores**: `application/problem+json` (RFC 9457) con `code` estable (catálogo en contracts), `detail` traducible por el cliente, `fieldErrors`, `requestId`.
- **Acciones de dominio** como sub-recursos: `POST /leads/{id}/convert`, `POST /opportunities/{id}/win`, `POST /opportunities/{id}/lose`, `POST /proposals/{id}/versions`, `POST /proposals/{id}/submit-approval`, `POST /proposals/{id}/accept`…
- **Acciones masivas**: `POST /{recurso}/bulk` → síncrono hasta 200 registros; más → `202` con `jobId` y progreso por SSE.
- **Eventos de cliente**: `GET /api/v1/stream` (SSE) para notificaciones, progreso de trabajos y cambios de configuración (p. ej., permisos).
- **OpenAPI** generado en build y publicado internamente; será la base de la API pública (P3).
- **Versionado**: `/v1` estable; cambios incompatibles → `/v2` con convivencia.

---

## 11. Eventos de dominio y procesamiento asíncrono

### 11.1. Outbox

1. El caso de uso escribe sus cambios y uno o más registros en `domain_event` **en la misma transacción** (tipo, versión de esquema, organización, entidad, id, actor, carga útil, ocurrido en).
2. Un *dispatcher* en el worker lee eventos pendientes (`FOR UPDATE SKIP LOCKED`) y encola un trabajo por cada suscriptor interesado en BullMQ; marca el evento como despachado.
3. Los consumidores son **idempotentes** (clave `event_id + consumer`).
4. Retención de eventos despachados: 30 días (particionado mensual), luego purga.

Eventos iniciales (ejemplos; catálogo tipado en `packages/contracts`): `party.created/updated/merged/deleted`, `lead.created/status_changed/converted/disqualified`, `opportunity.created/updated/stage_changed/won/lost/reopened/owner_changed`, `proposal.version_created/approval_requested/approved/rejected/sent/accepted/declined/expired`, `activity.created/assigned/completed/overdue`, `service.created/expiring/renewed/not_renewed`, `import.completed`, `export.completed`, `permissions.changed`.

### 11.2. Consumidores

| Consumidor | Reacciona a | Hace |
|---|---|---|
| `search-indexer` | altas/cambios/bajas de entidades buscables | Actualiza `search_document`. |
| `notifications` | asignaciones, vencimientos, aprobaciones, menciones, estancadas, cierres | Crea notificaciones según preferencias y deduplicación. |
| `automation` (P2) | todos los eventos de entidades | Evalúa reglas activas y encola ejecuciones. |
| `lifecycle` (P2) | `opportunity.won`, `service.*` | Estado de relación, salud del cliente. |
| `goals`/`reporting` | cierres, actividades | Invalida cachés de indicadores. |
| `webhooks` (P3) | según suscripción | Entrega a sistemas externos con firma y reintentos. |

La **línea de tiempo no es un consumidor**: cada caso de uso escribe su entrada en la misma transacción (`TimelineRecorder`), para que la ficha muestre el cambio apenas se guarda.

### 11.3. Colas

`events` (dispatcher→consumidores), `notifications`, `email`, `pdf`, `imports`, `exports`, `bulk`, `automation`, `search`, `scheduled`. Concurrencia y prioridad configurables por cola; reintentos exponenciales; cola de fallidos con alerta.

### 11.4. Tareas programadas

| Tarea | Frecuencia | Etapa |
|---|---|---|
| Recordatorios de actividades | cada 20 s | E3 |
| Marcar actividades vencidas / seguimientos por vencimiento | cada minuto | E3 |
| Materializar ocurrencias de actividades recurrentes (ventana de 90 días) | diaria | E3 |
| Detección de oportunidades estancadas | horaria | E5 |
| Vencimiento de propuestas | horaria | E6 |
| Snapshot diario de pipeline (para evolución histórica) | diaria por organización (madrugada en su zona) | E7 |
| Limpieza de exportaciones vencidas, filas de importación antiguas, papelera | diaria | E7 |
| Reconciliación de usuarios con plataforma | cada 6 h | E0 |
| Alertas de renovación, recálculo de salud | diaria | E9 |
| Pasos de secuencias y automatizaciones temporales | cada minuto | E11 |
| Avance de objetivos (caché), snapshot de pronóstico | diaria | E12 |
| Resúmenes de notificaciones (diario/semanal en la hora local del usuario) | cada 15 min | E13 |
| Actualización automática de tasas de cambio | diaria | E13 |

Las tareas "a hora local" se ejecutan en una cadencia fija y seleccionan a los usuarios/organizaciones cuya hora local cae en la ventana.

---

## 12. Motor de automatizaciones (P2)

- **Regla** = disparador + condiciones (árbol Y/O con el mismo DSL de filtros) + acciones ordenadas (con demora opcional). Versionada: editar una regla activa crea nueva versión; las ejecuciones registran la versión.
- **Disparadores**: eventos de dominio (§11.1), cambio de campo específico, fechas relativas (N días antes/después de un campo fecha — evaluadas por la tarea programada), programación (cron simple).
- **Acciones** (catálogo cerrado): crear actividad, asignar responsable (fijo, del registro relacionado, round-robin de un grupo), cambiar campo, agregar/quitar etiqueta, notificar, enviar correo con plantilla (E10), inscribir/sacar de secuencia, crear oportunidad de renovación (E9).
- **Salvaguardas**: profundidad máxima de encadenamiento (3), límite de ejecuciones por registro y regla por día, detección de ciclos directos al guardar, límite de acciones por minuto por organización, modo "probar".
- **Ejecución**: trabajo idempotente por `(regla_version, evento)`; cada paso registra resultado en `automation_run_step`; errores → estado de la regla "con errores" + notificación al propietario tras N fallos consecutivos.
- **Asignación de leads**: estado de round-robin persistido por grupo (`assignment_pool`) con bloqueo para concurrencia.
- **Límite con Flow**: el CRM no ofrece acciones hacia sistemas externos ni otros productos; eso será un disparador/acción expuesto a Flow vía eventos/API (P3, `DP11`).

---

## 13. Notificaciones

- **Generación**: consumidor de eventos → resuelve destinatarios (responsable, asignado, supervisores, mencionados, aprobadores) → filtra por acceso y preferencias → aplica **deduplicación** (`dedupe_key` por tipo+registro+ventana) y **agrupación** (`group_key` para "5 leads asignados"; ventana de 1 hora).
- **Contenido**: la notificación no guarda nombres de registros. Se leen al mostrarla o enviarla, con el acceso vigente.
- **Canales**: en la app (tabla `notification` + SSE), correo (plantillas i18n, cola `email`; espera 30 s para agrupar y no se envía si ya se leyó), push web (P2, Web Push con VAPID, `push_subscription`).
- **Tiempo real**: el SSE sólo indica qué cambió y el cliente vuelve a consultar. La conexión se renueva cada 10 minutos, lo que revalida la sesión, y se cierra con la pestaña oculta.
- **Frecuencia**: inmediata, resumen diario, semanal, desactivada por tipo y canal; horario silencioso (P2).
- **Retención**: 90 días leídas, 180 días no leídas (`D12`).
- **Integración con plataforma**: si existe un centro de notificaciones común, el canal de correo/push podría delegarse (`DP08`); la bandeja del CRM sigue siendo del CRM.

---

## 14. Auditoría

- Tabla `audit_log` **append-only**, particionada por mes. El rol de la aplicación sólo tiene `INSERT` y `SELECT`; sin `UPDATE`/`DELETE`. Las particiones antiguas se archivan/eliminan sólo por el proceso de retención con el rol de mantenimiento.
- **Escritura en la misma transacción** que el cambio, desde la capa de aplicación (no triggers), para capturar actor, motivo, origen (UI, importación, automatización, API) y `request_id`. El diff (campo → [anterior, nuevo]) se calcula comparando el estado antes/después, incluyendo campos personalizados.
- Campos sensibles: se registran enmascarados o con hash según configuración (`D26`).
- **Categorías**: datos, asignación, permisos, administración, seguridad, automatización, exportación/importación, acceso a datos sensibles (opcional).
- **Eventos de seguridad**: los de la plataforma se reciben por evento/API (`DP06`) y se guardan como categoría `security` con origen `platform`; los del CRM (exportación grande, denegaciones repetidas, eliminación masiva) se registran y se reportan a la plataforma si existe el canal.
- **Integridad reforzada** (opcional, `D27`): encadenamiento por hash por partición para detectar manipulación a nivel de base.
- La pestaña "Historial" de una ficha consulta `audit_log` por `(organization_id, entity_type, entity_id)` con índice dedicado.

---

## 15. Archivos y documentos

- Subida: la API valida permiso y metadatos → devuelve URL prefirmada de subida (PUT, 5 min, tamaño máximo y tipo) → el cliente sube directo al almacenamiento → la API confirma y encola escaneo antivirus → el archivo queda `pending_scan` hasta `clean` (no descargable mientras tanto; `D23`).
- El navegador sube directo al almacenamiento: el bucket necesita CORS para `PUT` desde la web (`pnpm --filter @crm/api storage:setup`). El objeto se guarda con `Content-Disposition: attachment`.
- Descarga: siempre vía API (`GET /files/{id}/download`) que verifica acceso y redirige a URL prefirmada de 60 s.
- Tipos permitidos configurables; tamaño máximo por archivo y cuota por organización según plan (`DP04`).
- Los PDF generados de propuestas son archivos del sistema, inmutables, vinculados a la versión.
- Eliminación: lógica con el registro; física con la purga de papelera.

---

## 16. Búsqueda global

- Tabla `search_document` (una fila por registro buscable: party, lead, opportunity, proposal, product, activity, contracted_service) con `title`, `subtitle`, texto normalizado (minúsculas, sin acentos) con índice de trigramas (nombres, correos, teléfonos normalizados, dominios, números de propuesta), y **columnas de acceso desnormalizadas** (`owner_id`, `team_id`, `entity_type`).
- Actualización por el consumidor `search-indexer` (casi en tiempo real); reindexación completa por organización bajo demanda.
- Consulta: todas las palabras deben aparecer, en cualquier parte del texto ("acm" → "Acme"); ordenado por relevancia + recencia + "propio primero". Se aplica el predicado de acceso por tipo de entidad (con compartidos).
- Campos personalizados marcados "buscables" se incluyen en el texto indexado.
- Camino de crecimiento: si la latencia p95 supera 300 ms con volúmenes reales, migrar el índice a Meilisearch/OpenSearch manteniendo la misma interfaz del módulo `search`.

---

## 17. PDF de propuestas

- La plantilla es un documento estructurado (JSON: bloques, estilos de marca) renderizado a HTML por un componente React del lado servidor (mismo componente para vista previa en navegador).
- Generación en cola `pdf`: Chromium headless en el worker → PDF → almacenamiento → vínculo con la versión. Fuentes embebidas; tamaño A4/Carta según organización.
- Una versión enviada nunca se regenera: su PDF es la evidencia de lo enviado.

---

## 18. Correo

- **Interfaz `MailProvider`** con implementación SMTP (`SMTP_URL`, `MAIL_FROM`); Mailpit en desarrollo y proveedor a elegir (`D28`).
- **Correo de sistema** (notificaciones, resúmenes) desde un dominio de Veltrix o de la plataforma (`DP08`).
- **Correo comercial (P2)**: enviado "en nombre de" el usuario desde el dominio de la organización — requiere verificación de dominio (SPF/DKIM) o uso de un remitente del CRM con `Reply-To` del usuario (`D29`).
- **Registro de recibidos antes de Gmail/Outlook**: dirección de respuesta rastreable por hilo y/o dirección BCC por organización/usuario procesada por *inbound parsing* del proveedor; asociación automática por `Message-ID`/`In-Reply-To` y por coincidencia de direcciones con contactos (`D30`).
- **Seguimiento de aperturas/clics**: píxel y reescritura de enlaces, opcional por organización, con aviso de precisión limitada (bloqueadores, proxies de privacidad) y consideraciones de privacidad (`D15`).
- **Gmail/Outlook (E15)**: OAuth por usuario con apps propias del CRM, sincronización incremental (Gmail History API / Microsoft Graph delta), sólo mensajes con contactos conocidos, envío a través de la cuenta del usuario. Las reglas están en [implementacion.md, E15](implementacion.md#e15--gmail-y-outlook).
- **WhatsApp Business (E16, `D35`)**: Cloud API de Meta con números de la organización, webhook firmado, ventana de 24 h y consentimiento registrado para las plantillas. Las reglas están en [implementacion.md, E16](implementacion.md#e16--whatsapp-business).

---

## 19. Internacionalización, zonas horarias y formatos

- Interfaz en **es** y **en** desde E0: ninguna cadena literal en componentes (regla de lint). Catálogos ICU en `packages/i18n`, compartidos por web, correos y PDF.
- **Idioma**: preferencia del usuario (por defecto el de la plataforma) → configuración regional (`es-AR`, `es-ES`, `es-MX`, `en-US`…) que define formatos de fecha, número y moneda vía `Intl`.
- **Contenido configurable traducible** (nombres de etapas, estados, listas, etiquetas de campos personalizados): columnas JSONB `{ "es": "...", "en": "..." }` con idioma por defecto de la organización como respaldo.
- **Fechas**: `timestamptz` en UTC para instantes; `date` para fechas sin hora (cierre estimado, vencimientos de servicios); actividades con zona horaria explícita si son reuniones. La UI muestra en la zona del usuario.
- **Períodos de reportes**: se calculan en la **zona horaria de la organización** (un "mes" es el mismo para todo el equipo) (`S09`).
- **Año fiscal** configurable para trimestres y objetivos.
- **Documentos para clientes** (PDF, correos) en el idioma del cliente si está definido, si no en el de la organización.

---

## 20. Multimoneda

- Cada importe se guarda como `(amount NUMERIC(18,4), currency CHAR(3))`. Precios unitarios con 4 decimales; totales redondeados según decimales de la moneda (ISO 4217) con regla de redondeo por línea documentada.
- **Moneda base** por organización (en configuración). Monedas habilitadas configurables.
- **Tasas de cambio**: tabla por organización `(moneda, fecha, tasa contra base, origen manual|proveedor)`. P1: carga manual. P2: proveedor automático (`D09`).
- **Conversión en reportes** (política propuesta, `D09`): oportunidades ganadas → tasa de la fecha de cierre (se fija `amount_base` al cerrar); abiertas → tasa vigente; objetivos → tasa del período. Se almacena `amount_base` y `fx_rate_used` en oportunidades y versiones de propuesta aceptadas para que la historia no cambie al cargar nuevas tasas.
- Las propuestas se emiten en una sola moneda; los precios del catálogo se toman de la lista en esa moneda o, si no existe, se convierten con aviso explícito (configurable: permitir/no permitir).
- Cambiar la moneda base requiere asistente y recálculo de `amount_base` histórico con la política elegida.

---

## 21. Reportes y analítica

- **Cada indicador se implementa exactamente según su ficha en [indicadores.md](indicadores.md)** (`D11`). Si un indicador no tiene ficha, no se implementa.
- Consultas SQL de agregación sobre tablas transaccionales con índices adecuados + predicado de acceso. A la escala objetivo (decenas de miles de oportunidades por organización) es suficiente.
- **Snapshots diarios** (`pipeline_snapshot`, `forecast_snapshot`) para evolución histórica y comparativas "cómo estaba el pipeline el 1° del mes", que no se reconstruyen con fiabilidad desde el estado actual.
- **Métricas derivadas** calculadas desde `opportunity_stage_history` (tiempo en etapa, conversión entre etapas) y `lead` (tiempos de conversión).
- Caché en Redis por `(organización, usuario/predicado, consulta, filtros)` con TTL de 60 s e invalidación por eventos de cierre.
- Definiciones de métricas centralizadas (`reporting/metrics`) para que Inicio, Reportes, Objetivos y Pronóstico calculen lo mismo.
- Crecimiento: réplica de lectura para reporting; luego, si se justifica, tablas agregadas por día.

---

## 22. Seguridad

| Área | Medida |
|---|---|
| Identidad | Delegada en plataforma (2FA, contraseñas, dispositivos, intentos, alertas). El CRM respeta revocaciones (§8). |
| Restricción por IP | Aplicada por la plataforma al autenticar; si la plataforma la delega, el CRM la verifica en la API con la lista de la organización (`DP05`). |
| Aislamiento | RLS + barrera de aplicación + suite de aislamiento (§7). |
| Autorización | Servicio único de acceso; pruebas de matriz de permisos por recurso × acción × alcance. |
| Datos sensibles | Campos marcados sensibles enmascarados; exportaciones con permiso específico, límites, auditoría y aprobación opcional; marca de agua de usuario/fecha en archivos exportados (`D14`). |
| Exportaciones | Archivos cifrados en reposo, enlaces de un uso o de 24 h, sólo descargables por quien los solicitó. |
| Entrada/salida | Validación Zod en toda entrada; sanitización de HTML enriquecido en servidor; plantillas sin ejecución de código (variables con lista blanca). |
| Web | CSP estricta, HSTS, `X-Content-Type-Options`, `frame-ancestors` restringido, cookies seguras, CSRF. |
| Abuso | Rate limiting por usuario y organización (Redis), límites de tamaño de importación, protección contra enumeración (403/404 coherentes). |
| Actividad sospechosa del CRM | Detección de exportaciones masivas, eliminaciones masivas y picos de denegaciones → evento de seguridad + notificación a administradores + envío a plataforma si existe canal (`DP06`). |
| Secretos | Variables de entorno gestionadas por el entorno de despliegue (gestor de secretos); nunca en el repositorio. |
| Datos en reposo/tránsito | TLS en todo; cifrado en reposo de base, backups y almacenamiento. |
| Respaldo | Backups diarios + PITR; prueba de restauración trimestral. |
| Dependencias | Auditoría de dependencias y SBOM en CI. |
| Privacidad | Eliminación/anonimización de personas a pedido (derechos de titulares) y exportación de datos de una persona — requisito a validar según jurisdicciones (`D15`). |

---

## 23. Observabilidad

- **Trazas** OpenTelemetry en web (BFF), API, worker y Prisma; propagación del `traceparent` a trabajos de cola.
- **Logs** estructurados JSON (pino) con `requestId`, `organizationId`, `userId`, `module`; sin datos personales en texto libre.
- **Métricas**: latencia y errores por endpoint, duración de consultas, profundidad y fallos por cola, demora del outbox, duración de PDF/importaciones, notificaciones enviadas, ejecuciones de automatizaciones fallidas.
- **Errores** con agrupación y contexto (Sentry o equivalente).
- **Salud**: `/health/live`, `/health/ready` (DB, Redis, almacenamiento).
- **Objetivos de servicio iniciales** (a validar): API p95 < 300 ms en lecturas de listados y < 500 ms en escrituras; Kanban de 500 oportunidades < 1,5 s; búsqueda p95 < 300 ms; disponibilidad 99,9 %.
- Separación clara: **auditoría** (negocio, para clientes) ≠ **logs** (operación, para el equipo).

---

## 24. Escalabilidad y rendimiento

- API sin estado → escalado horizontal; workers escalables por cola.
- Conexiones: pool con PgBouncer en modo transacción (compatible con `set_config` local).
- Tablas de alto crecimiento particionadas por mes: `audit_log`, `domain_event`, `notification`, `email_message` (P2), `automation_run`. `timeline_entry` ya lleva la fecha en su clave primaria para poder particionarse, pero todavía no lo está.
- Listas grandes: paginación por cursor + virtualización; Kanban con carga incremental por columna (50 tarjetas iniciales).
- Presupuestos de rendimiento verificados en CI con un dataset sintético de una organización "grande" (200 usuarios, 200.000 personas, 50.000 oportunidades, 1 M de actividades).
- Evolución prevista sin rediseño: réplica de lectura → motor de búsqueda dedicado → base dedicada para tenants grandes → extracción de un módulo a servicio sólo si su carga lo justifica (candidatos naturales: comunicación y automatizaciones, ya desacoplados por colas).

---

## 25. Integraciones futuras (P3)

- **API pública y webhooks**: implementados en E14 (`D24`, C11). Las reglas están en [implementacion.md, E14](implementacion.md#e14--api-pública-y-webhooks).
- **Productos Veltrix**: la vinculación se hace por identidad global (`IdentityLink`) con políticas de compartición. Los patrones (consulta en vivo, evento + proyección, creación dirigida, orquestación por Flow), la propiedad por producto y la exclusión de datos clínicos están en [integracion-plataforma.md §5](integracion-plataforma.md#5-identidad-global-y-propiedad-de-clientes-entre-productos-d06dp11).
- **Sistemas externos no Veltrix**: tabla `external_reference (entity_type, entity_id, system, external_id)`.
- **Gmail/Outlook y WhatsApp Business**: implementados en E15 y E16, en el módulo `communication` y con colas propias (`mailbox`, `whatsapp`). Las reglas están en [implementacion.md, E15](implementacion.md#e15--gmail-y-outlook) y [E16](implementacion.md#e16--whatsapp-business).

---

## 26. Entornos, despliegue, portabilidad y CI/CD

- **Entornos**: local (Docker Compose: PostgreSQL, Redis, SeaweedFS, Mailpit, ClamAV opcional, dev-platform), CI efímero, staging, producción.
- **Proveedor de nube**: la elección se **pospone** (`D31`, aprobado) hasta tener requisitos de disponibilidad, ubicación de datos, seguridad y costos ([decisiones-pendientes.md §2.3](decisiones-pendientes.md#23-criterios-para-elegir-el-proveedor-de-nube-d31)). Debe estar decidida antes del primer entorno compartido (staging de la alfa interna).
- **Reglas de portabilidad** (A13):

  | Necesidad | Elección portable | Se admite como servicio gestionado si… |
  |---|---|---|
  | Cómputo | Imágenes OCI (Docker) sin estado; configuración por variables de entorno | Ejecuta contenedores estándar (Kubernetes, servicios de contenedores gestionados o VMs) |
  | Base de datos | PostgreSQL de la comunidad, extensiones `pg_trgm`, `unaccent`, `citext` | Es PostgreSQL compatible con RLS y esas extensiones |
  | Colas y caché | Redis OSS (BullMQ) | Es compatible con los comandos que usa BullMQ (validar: algunas variantes gestionadas no lo son) |
  | Archivos | API S3 | Ofrece API compatible con S3 y URLs prefirmadas |
  | Correo | Interfaz `MailProvider` (SMTP/HTTP) | Cualquier proveedor detrás de la interfaz |
  | Observabilidad | OpenTelemetry (OTLP), logs JSON | Acepta OTLP |
  | Secretos | Inyectados como variables de entorno | Cualquier gestor que pueda inyectarlas |
  | Antivirus | ClamAV en contenedor detrás de una interfaz | Servicio equivalente detrás de la misma interfaz |
  | Infraestructura | Infraestructura como código (OpenTofu/Terraform) con módulos por proveedor | — |

  Prohibido sin una decisión explícita: colas, bases de datos o funciones serverless propietarias sin equivalente estándar, y SDKs del proveedor en el código de dominio.
- **CI**: scripts del repositorio ejecutables en cualquier runner. El servicio de CI y el hosting del repositorio se eligen junto con `D31` o antes, sin impacto en el código.
- **Imágenes**: `web` y `api` (la misma imagen de `api` se ejecuta como HTTP o worker según comando; el worker incluye Chromium).
- **Migraciones**: Prisma Migrate + SQL manual para RLS, particiones y extensiones; ejecutadas como paso previo del despliegue; compatibles hacia atrás (expand/contract).
- **Pipeline**: lint, typecheck, pruebas unitarias e integración, pruebas de aislamiento y permisos, build, pruebas E2E sobre staging efímero, análisis de dependencias; despliegue continuo a staging, manual a producción.
- **Feature flags** por organización (tabla propia o habilitaciones de plataforma) para liberar etapas P2/P3 gradualmente.

---

## 27. Estrategia de pruebas

| Tipo | Alcance | Herramienta |
|---|---|---|
| Unitarias | Dominio puro (cálculos de propuesta, precios, transiciones, conversión, permisos) | Vitest |
| Integración | Casos de uso con PostgreSQL y Redis reales | Vitest + Testcontainers |
| Aislamiento de tenants | Todos los endpoints y consumidores | Suite dedicada obligatoria |
| Matriz de permisos | Recurso × acción × alcance × tipo de usuario | Generadas desde el catálogo de permisos |
| Contratos | Respuestas de API contra esquemas Zod/OpenAPI | Vitest |
| Componentes | Estados y variantes del sistema de diseño, regresión visual, accesibilidad | Storybook + Playwright + axe |
| E2E | Flujos F01–F12 a medida que existan | Playwright |
| Rendimiento | Dataset sintético grande, presupuestos de §23 | k6 o Playwright + scripts SQL |

---

## 28. Convenciones de código

- Nombres de código, tablas y rutas en **inglés**; textos de UI vía i18n; documentación en español.
- Tablas en `snake_case` plural en SQL (`@@map`), modelos Prisma en `PascalCase` singular.
- Commits convencionales; PRs pequeños por etapa/subtarea.
- Cada módulo con `README.md` breve: responsabilidad, eventos que emite/consume, permisos que define.
- Ninguna funcionalidad se considera terminada sin: permisos aplicados, auditoría, i18n es/en, estados de UI (§6.5 de ux-ui), pruebas y aislamiento verificados.
