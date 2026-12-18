# Análisis funcional y técnico de Veltrix One · CRM (insumo para la integración con Commerce)

> **Fecha de corte:** 2026-12-17. **Base:** código del repositorio (rama `main` más los cambios locales de E5, sin confirmar) y la documentación en [docs/](README.md).
> Este documento describe el producto tal como existe. **No** define la integración con Commerce ni cambia el alcance del CRM. Cuando algo es un plan y no código, se indica.

**Convención de estados** usada en todo el documento:

| Marca | Significado |
|---|---|
| ✅ Implementado | Existe en base de datos, API y pantallas. Etapa aprobada. |
| 🟨 Parcial | Existe una parte (p. ej., modelo y API sin interfaz, o etapa en curso sin cerrar). |
| 📄 Planificado | Documentado y aprobado como alcance, sin código. |
| ❓ No confirmable | No hay evidencia en código ni en documentación. |

---

## 1. Resumen ejecutivo

- **Qué es.** Veltrix One · CRM gestiona la **relación comercial** de una organización: interesados (leads), clientes y contactos (empresas y personas), oportunidades, actividades comerciales y, según el plan, propuestas, servicios contratados y renovaciones ([producto.md §1](producto.md#1-visión)).
- **Qué no es.** No vende, no factura, no cobra, no maneja inventario ni pedidos. La documentación asigna pedidos, transacciones e inventario a **Commerce**, y deja abierto si la facturación es de Commerce o queda fuera del ecosistema (`D05`) ([producto.md §5.1](producto.md#51-lo-que-el-crm-no-hace)).
- **Estado real.** Están aprobadas las etapas **E0–E4**: fundaciones, acceso, clientes y contactos, actividades y notificaciones, y leads. **E5 (oportunidades y pipelines) está en curso**: base de datos y API escritas y compilando, sin interfaz web y sin pruebas de integración ejecutadas. **E6 en adelante** (catálogo, propuestas, dashboard, importación, renovaciones, correo, automatizaciones, integraciones) no tiene código.
- **Frontera con Commerce ya decidida (D06/DP11).** Cada producto es dueño de sus entidades. El CRM es dueño de los clientes comerciales (`Party`) y de todo el ciclo comercial previo a la venta. Commerce es dueño de *sus* clientes de venta, pedidos, transacciones e inventario. Los productos se vincularían por un **identificador global sin datos** que da la plataforma, y lo que se comparte lo deciden **políticas explícitas, denegadas por defecto**. Nada de esto está implementado. Los puertos existen en código con adaptadores `Null` ([ports.ts](../apps/api/src/modules/platform/ports.ts)).
- **Puntos sensibles para Commerce:**
  - El **catálogo** (planificado para E6) se superpone conceptualmente con el de Commerce. El plan dice: "el CRM cotiza; Commerce opera inventario y pedidos", con un único producto dueño por campo.
  - El **cliente** existe en ambos productos por diseño. Hay que definir qué campos tiene cada uno, quién los mantiene y cómo se vinculan.
  - "Oportunidad **ganada**" no equivale a "venta concretada". Hoy el CRM no registra ningún hecho posterior al cierre.

---

## 2. Arquitectura y visión de CRM

### 2.1. Propósito y público

| Aspecto | Contenido (fuente: [producto.md](producto.md)) |
|---|---|
| Promesa | "Saber en qué está cada relación comercial y qué hay que hacer a continuación". |
| Público | Organizaciones de servicios profesionales B2B/B2C (consultoras, agencias, estudios, software, capacitación); referencia de 25 a 100 personas. |
| Perfiles | Vendedor, supervisor de equipo, gerencia comercial y administrador del CRM. No son roles fijos: los roles se configuran. |
| Problemas que resuelve | Cartera de clientes dispersa, seguimiento sin próxima acción, pipeline sin visibilidad, conversión de interesados sin trazabilidad e historial comercial fragmentado. |
| Principios relevantes para Commerce | "Sin duplicar el ecosistema: facturación, inventario, proyectos operativos, soporte e integraciones complejas pertenecen a otros productos" (principio 7). |

### 2.2. Arquitectura técnica (implementada)

| Capa | Tecnología | Evidencia |
|---|---|---|
| Monorepo | pnpm + Turborepo, TypeScript estricto | `package.json`, [arquitectura.md §5](arquitectura.md#5-estructura-del-repositorio) |
| API y *worker* | NestJS 11 sobre Fastify. Monolito modular: los módulos de dominio se comunican por servicios internos y eventos. | [http.module.ts](../apps/api/src/http.module.ts), [worker.module.ts](../apps/api/src/worker.module.ts) |
| Datos | PostgreSQL 16 + Prisma 6. Multi-tenancy con `organization_id` en cada tabla y **RLS forzado** (`FORCE ROW LEVEL SECURITY`). | [schema.prisma](../packages/db/prisma/schema.prisma), [tenant-tables.ts](../packages/db/src/tenant-tables.ts), [migraciones](../packages/db/prisma/migrations) |
| Asincronía | Outbox transaccional (`DomainEvent`) + BullMQ/Redis. Los consumidores son idempotentes (`ConsumerReceipt`). | [arquitectura.md §11](arquitectura.md#11-eventos-de-dominio-y-procesamiento-asíncrono) |
| Contratos | Zod en `packages/contracts`, compartidos por API y web. OpenAPI en `/api/v1/openapi.json`. | [packages/contracts/src](../packages/contracts/src) |
| Web | Next 15 (App Router) como BFF, next-intl (es/en), TanStack Query/Table, librería `@crm/ui`. | [apps/web/src/app](../apps/web/src/app) |
| Archivos | Almacenamiento compatible con S3 + antivirus opcional (ClamAV). | [storage.ts](../apps/api/src/modules/collaboration/storage.ts) |

Los módulos de dominio forman una jerarquía sin ciclos, verificada con dependency-cruiser (`pnpm boundaries`): `customers` ← `sales` ← `leads`, y `activities`, `collaboration` y `notifications` dependen de los anteriores.

### 2.3. Límite con la plataforma Veltrix (decisiones aprobadas)

El CRM **no tiene** login, contraseñas, alta de usuarios ni gestión de organizaciones (DP01–DP04, DP07). Consume la plataforma a través de **puertos internos** con adaptadores intercambiables ([integracion-plataforma.md §7](integracion-plataforma.md#7-desarrollo-desacoplado), [ports.ts](../apps/api/src/modules/platform/ports.ts)):

| Puerto | Estado del adaptador |
|---|---|
| `IdentityProvider` (OIDC) | ✅ Implementado contra un emisor OIDC. En desarrollo, una plataforma **simulada** (`tools/dev-platform`). |
| `OrganizationDirectory`, `UserDirectory`, `EntitlementService`, `PlatformRoleReader` | ✅ Adaptador de desarrollo. El contrato real de la plataforma **no existe todavía**. |
| `PlatformEventReceiver` (eventos de plataforma firmados) | ✅ `POST /integrations/platform/events` ([platform-events.controller.ts](../apps/api/src/modules/platform/events/platform-events.controller.ts)) |
| `GlobalIdentityService` (DP15), `SharingPolicyService` (DP18) | 🟨 Sólo interfaz y adaptador `Null`: sin vínculos y sin compartición. |

---

## 3. Módulos y funcionalidades

### 3.1. Módulos de backend existentes

| Módulo (`apps/api/src/modules/…`) | Propósito | Estado |
|---|---|---|
| `platform` | Autenticación OIDC, espejo de organizaciones y miembros, recepción de eventos de plataforma, aprovisionamiento funcional (listas, estados y pipeline iniciales). | ✅ |
| `access` | Roles funcionales del CRM, permisos por módulo, acción y alcance (ninguno, propios, equipo, organización), excepciones por usuario y equipos. | ✅ |
| `settings` | Datos de la organización, listas configurables, monedas y tasas de cambio manuales, preferencias, notificaciones de organización. | ✅ |
| `customization` | Campos personalizados (sólo empresa y persona), etiquetas, vistas guardadas y *lookups*. | ✅ |
| `customers` | Empresas y personas (`Party`), relaciones persona–empresa, datos de contacto, direcciones, jerarquías, duplicados y fusión, compartición de registros, papelera. | ✅ |
| `activities` | Llamadas, reuniones, correos registrados y tareas; agenda, recurrencia, recordatorios, vencimientos y plantillas. | ✅ |
| `collaboration` | Notas, archivos y línea de tiempo unificada por registro. | ✅ |
| `notifications` | Bandeja en la aplicación, correo de aviso, preferencias, agrupación y deduplicación. | ✅ |
| `search` | Búsqueda global por trigramas, que respeta los permisos. | ✅ |
| `audit` | Registro de auditoría en la misma transacción de cada cambio. Historial por registro. | ✅ registro y historial por ficha · 📄 pantalla de consulta general (E7) |
| `leads` | Interesados, ciclo de estados configurable, descarte, duplicados y conversión. | ✅ |
| `sales` | Pipelines, etapas, oportunidades, cierre ganado/perdido, historial de etapas, pronóstico básico y vista Pipeline. | 🟨 E5 en curso |

### 3.2. Pantallas web existentes

Rutas en [apps/web/src/app/(app)](../apps/web/src/app/%28app%29): `home` (saludo, agenda y accesos), `customers` (listado, ficha, duplicados, fusión), `leads` (listado y ficha), `activities` (listado y ficha), `notifications`, y `settings` (organización, usuarios, equipos, roles y excepciones, campos, listas, etiquetas, estados de lead, plantillas de actividad, monedas, papelera y preferencias).

La navegación ya muestra **Oportunidades, Propuestas, Reportes y Catálogo** ([navigation.ts](../apps/web/src/lib/navigation.ts)). Esas rutas caen en una página genérica que dice que el módulo todavía no tiene pantallas (`[module]/page.tsx`).

### 3.3. Catálogo de módulos aprobado y su estado

| ID | Módulo | Etapa | Estado |
|---|---|---|---|
| M02 | Clientes y contactos | E2 | ✅ (la personalización avanzada es de E8) |
| M03 | Leads | E4 | ✅ |
| M04 | Oportunidades y pipelines | E5 | 🟨 |
| M05 | Propuestas y presupuestos | E6 | 📄 |
| M06 | Catálogo comercial | E6 | 📄 |
| M07 | Actividades y agenda | E3 | ✅ |
| M08 | Servicios contratados y renovaciones | E9 | 📄 |
| M09 | Objetivos y rendimiento | E12 | 📄 |
| M01/M10 | Inicio por rol y reportes | E7, E12 | 🟨 Inicio básico con agenda · 📄 KPIs y reportes |
| M11 | Automatizaciones | E11 | 📄 |
| M12 | Centro de comunicación (envío y registro de correos) | E10, E15, E16 | 📄 |
| M13 | Notificaciones | E3, E13 | ✅ esenciales · 📄 push y resúmenes |
| M14 | Búsqueda global | E2 | ✅ |
| M15 | Notas y documentos | E2, E13 | ✅ notas y archivos · 📄 comentarios y menciones |
| M16 | Importación y exportación | E7, E14 | 📄 |
| M17 | Auditoría | E0, E7 | 🟨 |
| M18 | Equipos, usuarios y permisos | E1 | ✅ |
| M19 | Configuración | E1, E8 | ✅ básica |
| M22 | i18n y multimoneda | E0, E13 | ✅ es/en, moneda por importe y tasas manuales · 📄 tasas automáticas |

### 3.4. Flujos principales implementados

1. **Alta de cliente.** Se crea una empresa o persona con detección de posibles duplicados en el momento. Se cargan datos de contacto, direcciones, etiquetas, relaciones persona–empresa con roles y jerarquía de empresas ([customers.service.ts](../apps/api/src/modules/customers/customers.service.ts)).
2. **Lead → conversión (F01).** El lead crea o vincula una persona y/o una empresa. Los registros quedan en estado `prospecto`, **nunca `cliente` automáticamente**. Las actividades, notas, archivos y la línea de tiempo del lead se trasladan a los registros resultantes. Todo ocurre en una sola transacción ([lead-convert.service.ts](../apps/api/src/modules/leads/lead-convert.service.ts)). En E5 se agrega la creación opcional de una oportunidad (🟨).
3. **Actividad comercial.** Se programa o se registra después de ocurrir. Se vincula a clientes, leads y, desde E5, oportunidades. Actualiza las fechas de "última interacción" y "próxima actividad" del registro y entra en su línea de tiempo.
4. **Oportunidad (E5, 🟨).** Se crea en un pipeline y avanza por etapas, con historial de tiempo en cada una. Se cierra como ganada (con opción de pasar el cliente a `cliente`, D03) o perdida (con motivo y tarea de recontacto opcional). Puede reabrirse con permiso especial.
5. **Duplicados y fusión.** Hay candidatos por identificación fiscal, correo, teléfono, dominio y nombre. La fusión guarda una copia del registro absorbido y **se puede deshacer** ([merge.service.ts](../apps/api/src/modules/customers/merge.service.ts)).

---

## 4. Modelo de datos y relaciones

Fuente: [schema.prisma](../packages/db/prisma/schema.prisma) (lo que existe) y [modelo-datos.md](modelo-datos.md) (lo planificado). Todas las tablas llevan `organization_id`, y las claves foráneas son compuestas `(organization_id, id)`: **ninguna relación puede cruzar organizaciones**.

### 4.1. Entidades verificadas

| Pedido en el análisis | Entidad | Existe | Qué representa y qué guarda |
|---|---|---|---|
| Organización | `OrganizationRef`, `OrgSettings` | ✅ | **Espejo** de la organización de plataforma, más la configuración funcional del CRM: zona horaria, idioma, moneda base (`base_currency`) y mes de inicio del año fiscal. |
| Usuarios | `Member`, `UserPreference` | ✅ | **Espejo** del usuario de plataforma, más su rol del CRM, sus preferencias y su estado. |
| Equipos y permisos | `Team`, `TeamMembership` (miembro o supervisor), `Role`, `RolePermission`, `PermissionOverride`, `RecordShare` | ✅ | Visibilidad por responsable o equipo, con excepciones y compartición puntual de clientes. |
| Personas | `Party(kind=person)` + `Person` | ✅ | Nombre, apellido, cargo general y perfiles sociales. `communication_consent` está **reservado y sin uso** (D15). |
| Empresas | `Party(kind=company)` + `Company` | ✅ | Razón social, identificación fiscal y tipo, dominio, web, tamaño, estructura (grupo, empresa, sucursal, unidad de negocio) y empresa madre. |
| Contactos | `PartyRelationship` + `PartyRelationshipRole` | ✅ | Vínculo persona–empresa con cargo, área, vigencia (actual o anterior), contacto principal y roles configurables. |
| Datos de contacto | `ContactPoint`, `Address` | ✅ | Correos, teléfonos y WhatsApp normalizados (de cliente **o** de lead). Direcciones de oficina, facturación, envío u otras. |
| Clientes | `Party.relationship_status` | ✅ | `contact`, `prospect`, `customer` o `former_customer`, más `customer_since`. **No hay una entidad "Cliente" separada.** |
| Prospectos | `Lead` (+ `LeadStatus`, `LeadStatusHistory`) | ✅ | Interesado **independiente** de `Party` hasta su conversión. Datos mínimos de contacto y empresa como texto, fuente, estado, descarte y vínculos a los registros convertidos. |
| Oportunidades | `Pipeline`, `PipelineTeam`, `PipelineStage`, `Opportunity`, `OpportunityContact`, `OpportunityStageHistory` | 🟨 | Posible venta de **un** `Party` con importe, moneda, valor en moneda base, etapa, probabilidad, fecha estimada, tipo (nueva venta, renovación, upselling, cross-selling), cierre y motivo de pérdida. |
| Actividades e interacciones | `Activity`, `ActivityLink`, `ActivityParticipant`, `ActivityRecurrence`, `Reminder`, `ActivityTemplate` | ✅ | Tipos llamada, reunión, correo o tarea. Estados planificada, completada o cancelada. Vinculada a clientes, leads y oportunidades. |
| Comunicaciones | `EmailThread`, `EmailMessage`, … | 📄 E10 | Hoy un "correo" es **una actividad registrada a mano**. No hay envío ni recepción de correos comerciales. |
| Historial | `TimelineEntry`, `TimelineEntryLink`, `AuditLog`, `OpportunityStageHistory`, `LeadStatusHistory` | ✅ / 🟨 | Línea de tiempo comercial por registro y auditoría con valores anteriores y nuevos. |
| Documentos | `Note`, `NoteLink`, `File`, `FileLink` | ✅ | Notas privadas o compartidas y archivos con antivirus, vinculados a uno o varios registros. |
| Productos y servicios | `Product`, `ProductCategory`, `BundleItem`, `PriceList`, `ProductPrice`, `DiscountRule` | 📄 E6 | Sin tablas. |
| Propuestas | `Proposal`, `ProposalVersion`, `ProposalLine`, … | 📄 E6 | Sin tablas. |
| Ventas, pedidos, pagos, facturas | — | ❌ | **No existen ni están planificados en el CRM** (asignados a Commerce u otros). |
| Servicios contratados y renovaciones | `ContractedService`, `ServiceTerm`, `Renewal` | 📄 E9 | Sin tablas. |
| Identidad entre productos | `IdentityLink`, `SharedProjection`, `ExternalReference` | 📄 E17 | Sin tablas. |
| Configuración comercial | `ListValue` (listas), `CurrencySetting`, `ExchangeRate`, `CustomFieldDefinition`, `Tag`, `TagAssignment`, `SavedView` | ✅ | Listas configurables (industria, segmento, condiciones de pago, fuentes, motivos, etc.) y tasas manuales por fecha. |
| Sistema | `DomainEvent`, `ConsumerReceipt`, `PlatformEventReceipt`, `Notification*`, `SearchDocument`, `DuplicateCandidate`, `MergeRecord` | ✅ | Infraestructura. |

### 4.2. Relaciones centrales

```mermaid
erDiagram
  Party ||--o| Company : "kind=company"
  Party ||--o| Person : "kind=person"
  Company ||--o{ Company : "empresa madre"
  Person }o--o{ Company : "PartyRelationship (cargo, roles, vigencia)"
  Party ||--o{ ContactPoint : ""
  Party ||--o{ Address : ""
  Lead ||--o{ ContactPoint : ""
  Lead |o--o| Party : "convertida en persona/empresa"
  Lead |o--o| Opportunity : "convertida en oportunidad (E5)"
  Party ||--o{ Opportunity : "cliente de la oportunidad"
  Opportunity }o--o{ Person : "OpportunityContact (rol)"
  Pipeline ||--o{ PipelineStage : ""
  Opportunity }o--|| PipelineStage : "etapa actual"
  Opportunity ||--o{ OpportunityStageHistory : ""
  Activity }o--o{ Party : "ActivityLink"
  Activity }o--o{ Lead : "ActivityLink"
  Activity }o--o{ Opportunity : "ActivityLink (E5)"
  Member ||--o{ Party : "responsable"
  Team |o--o{ Party : "equipo"
```

Los vínculos de notas, archivos, línea de tiempo, actividades, etiquetas y notificaciones son **polimórficos tipados**: una columna por tipo de registro, con un CHECK que exige exactamente una ([modelo-datos.md §1.3](modelo-datos.md#13-vínculo-polimórfico-tipado)).

---

## 5. Gestión de personas, empresas y clientes

| Pregunta | Respuesta verificada |
|---|---|
| ¿Cómo se registran personas y empresas? | Como `Party` con un subtipo `Person` o `Company`. El tipo es inmutable. El listado es unificado (Todos, Empresas, Personas, Mis clientes). `POST /customers` ([customers.controller.ts](../apps/api/src/modules/customers/customers.controller.ts)). |
| ¿Cómo se relacionan? | Con `PartyRelationship`: N:M con atributos (cargo, área, roles de contacto configurables, vigencia, contacto principal, empresa principal). Rutas `/customers/:id/relationships`. |
| ¿Una persona puede tener varias empresas? | **Sí.** Puede tener a lo sumo una relación *vigente* por par persona–empresa y una sola "empresa principal" (índices parciales). |
| ¿Puede una persona ser cliente directo? | **Sí** (B2C). Una `Party` persona tiene su propio estado de relación, responsable y condiciones comerciales. |
| Jerarquías | Grupo, empresa, sucursal o unidad de negocio, con `parent_company_id`. Sin ciclos y con profundidad máxima validada. Ruta `/customers/:id/structure`. |
| Datos de contacto | `ContactPoint` con valor normalizado, uno principal por tipo (correo o teléfono) y etiqueta. `opted_out` reservado (D15). |
| Duplicados | Detección al crear (`/customers/duplicates/check`) y candidatos persistidos (`DuplicateCandidate`), con motivos `tax_id`, `email`, `phone`, `domain` y `name`. La identificación fiscal es única por organización salvo en sucursales y unidades de negocio (D32). Hay fusión con traslado de vínculos y **reversible** (`/customers/merge`, `/customers/merges/:id/undo`). Los leads tienen su propia detección ([lead-duplicates.service.ts](../apps/api/src/modules/leads/lead-duplicates.service.ts)). |
| Historial comercial | Línea de tiempo unificada por registro (creación, cambios de estado, responsable, actividades completadas, notas, archivos, conversión y, en E5, oportunidades). Una vista "relacionados" agrega lo de los contactos y empresas vinculados ([timeline.service.ts](../apps/api/src/modules/collaboration/timeline.service.ts)). Más la auditoría por campo (`/customers/:id/history`). |
| Estado de la relación | `contact` → `prospect` → `customer` → `former_customer`. El paso a `customer` es manual o, desde E5, opcional al ganar una oportunidad (casilla marcada por defecto, D03). La regla automática de `former_customer` y la salud del cliente están planificadas (E9, D04). |

### 5.1. Identidad del sujeto frente a la relación comercial

El modelo **no separa** físicamente la identidad de la relación: ambas viven en la misma `Party`. Por campo, la separación es esta:

| Representa la **identidad** de la persona o empresa | Representa la **relación comercial** con esta organización |
|---|---|
| `Person.first_name`, `last_name`, `job_title`, `social_profiles` | `Party.relationship_status`, `customer_since` |
| `Company.legal_name`, `tax_id`, `tax_id_type`, `domain`, `website`, `size_id`, `structure_type`, `parent_company_id` | `Party.owner_id`, `team_id` (responsable comercial) |
| `ContactPoint` (correos, teléfonos), `Address` | `Party.segment_id`, `industry_id`, `payment_terms_id`, `preferred_currency`, `preferred_locale`, `commercial_conditions`, `preferences` |
| `PartyRelationship` (quién trabaja dónde) | Etiquetas, campos personalizados, actividades, notas, oportunidades, `last_interaction_at`, `next_activity_at` |

La documentación prevé que, entre productos, la identidad se comparta sólo como **identificador global opaco**, sin nombres ni datos. Cada producto conserva su propia copia de los datos que necesita ([integracion-plataforma.md §5.4–5.5](integracion-plataforma.md#54-modelo-de-identidad-global-propuesto-para-dp15)). La lista de campos que sólo se usan para la relación comercial (columna derecha) **no existe como definición documentada**: es una lectura de este análisis.

---

## 6. Gestión comercial

| Concepto | Estado | Detalle |
|---|---|---|
| Prospectos (leads) | ✅ | Estados configurables por categoría (abierto, calificado, convertido, descartado), con historial. Fuente y detalle, responsable y equipo, motivo de descarte, reapertura, "sin contactar" (24 h, V11) y primer contacto (V10) ([leads.service.ts](../apps/api/src/modules/leads/leads.service.ts)). |
| Embudos (pipelines) | 🟨 | Varios por organización, con disponibilidad por equipo, uno predeterminado, archivado con reasignación y etapas con probabilidad, umbral de estancamiento y marca de "comprometido". El pipeline inicial es «Ventas»: Calificación 10 %, Necesidad confirmada 30 %, Propuesta enviada 60 %, Negociación 80 % (comprometida), Ganada y Perdida ([pipeline-defaults.ts](../apps/api/src/modules/sales/pipeline-defaults.ts)). |
| Etapas y estados | 🟨 | Las etapas son de categoría abierta, ganada o perdida. El estado de la oportunidad es `open`, `won` o `lost`. El historial guarda el tiempo en la etapa anterior y el valor en moneda base en cada cambio ([stage-mover.ts](../apps/api/src/modules/sales/stage-mover.ts)). |
| Seguimientos, tareas y actividades | ✅ | Una sola entidad `Activity`: una interacción es una actividad completada; una tarea o seguimiento, una planificada. Tiene recurrencia, recordatorios, vencidas, aviso a supervisores y tareas personales sin registro (sólo las ve su responsable, D34). |
| Estancamiento | 🟨 | Tarea horaria que marca las oportunidades que superan el umbral de su etapa (K12) y notifica. "Sin próxima actividad" (K13) es un indicador separado. |
| Comunicaciones | 📄 | No hay envío ni registro automático de correos (E10). Hoy sólo hay registro manual de llamadas y correos como actividades. |
| Cotizaciones y propuestas | 📄 | Planificadas para E6: versiones inmutables, aprobación interna, PDF con marca, aceptación registrada internamente y opción de "marcar ganada" al aceptar. **Sin facturación.** |
| Conversión | ✅ / 🟨 | Lead → persona y/o empresa ✅; lead → oportunidad 🟨 (E5). |
| Cierre | 🟨 | Ganada: se congelan el importe y la tasa del día de cierre y el responsable y equipo al cerrar (V07, D09), y opcionalmente el cliente pasa a `customer`. Perdida: motivo obligatorio, comentario y tarea de recontacto. Al cerrar se elige si se cancelan las actividades pendientes. Reapertura con el permiso `opportunities.reopen` ([opportunities.service.ts](../apps/api/src/modules/sales/opportunities.service.ts)). |
| Pronóstico | 🟨 | Ganado, comprometido, ponderado y pipeline por mes o trimestre fiscal, por responsable o equipo. Los períodos pasados muestran "sin dato histórico" para el stock, porque todavía no hay snapshots (R-PER) ([sales-analytics.service.ts](../apps/api/src/modules/sales/sales-analytics.service.ts)). |

---

## 7. Ventas y operaciones

**Conclusión: el CRM administra el proceso comercial, no operaciones comerciales concretadas.**

| Operación | ¿La administra el CRM? | Evidencia |
|---|---|---|
| Ventas concretadas o pedidos | **No** | No hay modelo de pedido ni de venta. [producto.md §5.1](producto.md#51-lo-que-el-crm-no-hace): "Inventario, pedidos, transacciones de venta → Commerce". |
| Pagos y cobranzas | **No** | Sin modelo. "Facturación, cobranzas, contabilidad → fuera del ecosistema actual / Commerce (a validar, `D05`)". |
| Facturación | **No** | Ídem. Las propuestas (E6) explicitan "sin facturación ni contabilidad". |
| Devoluciones | **No** | ❓ No se mencionan en ningún documento. |
| Inventario | **No** | El catálogo planificado excluye inventario expresamente. |
| Oportunidad ganada | Sí (🟨) | Es un **hecho comercial declarado por el vendedor** con importe estimado o final, no una transacción. |
| Propuesta aceptada | Plan (E6) | Registro interno de aceptación con evidencia opcional. No genera pedido. |
| Servicio contratado | Plan (E9) | Registra que el cliente tiene un servicio vigente, para gestionar renovaciones. "Sin gestión jurídica de contratos, facturación ni ejecución operativa". |
| Resumen de compras del cliente | Plan (E17) | Se recibiría **desde Commerce** como proyección de sólo lectura (totales por período), sujeta a política. |

Los importes del CRM (`Opportunity.amount`, `amount_base`) son **estimaciones comerciales** con su moneda. Se convierten a la moneda base de la organización con tasas manuales cargadas en el CRM (`ExchangeRate`).

---

## 8. Integraciones y servicios compartidos

### 8.1. API

API REST interna (BFF → API) con contratos Zod y OpenAPI. Aproximadamente 180 rutas en 14 controladores:

| Recurso | Rutas principales |
|---|---|
| `/customers` | consulta, CRUD, acciones masivas, papelera, duplicados, fusión y deshacer, transferencia, historial, relaciones, estructura, comparticiones |
| `/leads`, `/settings/lead-statuses` | consulta, CRUD, estado, descarte, reapertura, conversión, duplicados, historial |
| `/opportunities`, `/settings/pipelines` (🟨) | consulta, tablero, vista pipeline, pronóstico, CRUD, etapa, pipeline, ganar, perder, reabrir, duplicar, contactos, historial de etapas |
| `/activities`, `/activity-templates` | CRUD, estado, agenda, series |
| `customers/:id/…`, `leads/:id/…`, `opportunities/:id/…` | línea de tiempo, notas, archivos |
| `/settings`, `/settings/fields`, `/settings/tags`, `/views`, `/lookups` | configuración |
| `/roles`, `/members`, `/teams`, `/me` | acceso |
| `/notifications`, `/search` | transversales |
| `/integrations/platform/events` | entrada de eventos de plataforma (firma HMAC) |

**No hay API pública ni webhooks** para terceros u otros productos (📄 E14). La autenticación de la API es la sesión OIDC del usuario. No existe autorización servicio a servicio (C09/DP17 abierta).

### 8.2. Eventos

Hay 50 tipos de eventos de dominio en el outbox ([domain-events.ts](../packages/contracts/src/domain-events.ts)), entre ellos `party.*`, `lead.*`, `opportunity.*` (incluidos `won` y `lost`) y `activity.*`. Hoy **sólo los consumen módulos internos** (notificaciones, índice de búsqueda, actividades). No hay transporte hacia otros productos (C08/DP16 abierta).

### 8.3. Autenticación, permisos y tenancy

- **Autenticación:** OIDC centralizada. El CRM sólo valida *tokens* ([oidc-identity-provider.ts](../apps/api/src/modules/platform/identity/oidc-identity-provider.ts)).
- **Permisos:** catálogo propio del CRM con alcance por permiso ([access.ts](../packages/contracts/src/access.ts)). Plantillas de rol: vendedor, supervisor, gerencia, administrador y sólo lectura. Un rol global de plataforma **no da acceso a datos** del CRM (D37).
- **Aislamiento:** RLS forzado en todas las tablas de negocio con `app_current_org()`, claves foráneas compuestas por organización y pruebas de aislamiento ([rls-isolation.test.ts](../apps/api/test/integration/rls-isolation.test.ts)).

### 8.4. Integraciones externas

| Integración | Estado |
|---|---|
| Correo saliente de **avisos del sistema** (SMTP; Mailpit en desarrollo) | ✅ |
| Almacenamiento S3 y antivirus ClamAV | ✅ |
| Gmail, Outlook, WhatsApp | 📄 P3 |
| Commerce, Desk, Projects, Flow | 📄 E17 (patrones en [integracion-plataforma.md §5.9–5.11](integracion-plataforma.md#59-sincronización-e-integración)) |
| Proveedor automático de tasas de cambio | 📄 E13 (D09 P2) |

---

## 9. Estado real de implementación

| Etapa | Contenido | Estado al 2026-12-17 |
|---|---|---|
| E0 | Monorepo, tenancy con RLS, auditoría, outbox, i18n, puertos de plataforma | ✅ aprobada |
| E1 | Interfaz base, sistema de diseño, acceso, roles y equipos | ✅ aprobada (2026-12-15) |
| E2 | Clientes y contactos, búsqueda, notas y archivos | ✅ aprobada (2026-12-16) |
| E3 | Actividades, agenda y notificaciones esenciales | ✅ aprobada (2026-12-16) |
| E4 | Leads y conversión | ✅ aprobada (2026-12-17) |
| E5 | Oportunidades y pipelines | 🟨 en curso: migración aplicada en desarrollo y API escrita (compila, pasa lint y límites de módulos). **Faltan** la interfaz web, las pruebas de integración (escritas, sin ejecutar) y el cierre de etapa. |
| E6–E19 | Catálogo, propuestas, dashboard, importación/exportación, personalización avanzada, renovaciones, correo, automatizaciones, objetivos, API pública e integraciones | 📄 sin código |

Funcionalidades **cuya existencia no puede confirmarse** en código ni en documentación (❓):
- Devoluciones.
- Listas de precios asignadas al cliente: el campo `price_list_id` de `Party` figura en el modelo planificado, pero no en el esquema actual.
- Cualquier concepto de "cuenta corriente" o saldo del cliente.

---

## 10. Observaciones y cuestiones que necesitan definición

Las **decisiones ya tomadas** que condicionan la integración (no rediscutir sin motivo) son D06/DP11 y las reglas de [integracion-plataforma.md §5](integracion-plataforma.md#5-identidad-global-y-propiedad-de-clientes-entre-productos-d06dp11):
- Propiedad por producto.
- Identidad global sin datos.
- Políticas denegadas por defecto.
- Un dueño por campo, sin sincronización bidireccional del mismo campo.
- Ningún acceso directo a bases de datos de otro producto.
- Proyecciones de sólo lectura.
- Clinic excluido.

**Cuestiones abiertas** relevantes para Commerce:

| # | Cuestión | Por qué importa | Referencia |
|---|---|---|---|
| 1 | **¿Qué campos del cliente mantiene cada producto?** El CRM guarda datos fiscales (`tax_id`, razón social), direcciones (incluida `billing`), correos y teléfonos. Commerce necesitará datos parecidos para vender o facturar. | Riesgo de que los mismos datos se editen en dos lugares. La regla "un dueño por campo" existe, pero **no hay asignación concreta de campos**. | D41 (políticas por par de productos), §5.9 |
| 2 | **¿Qué dispara la creación del cliente en Commerce?** La documentación menciona "oportunidad ganada → cliente en Commerce" y "al registrar un servicio". Hoy "ganada" es una declaración comercial, no una venta. | Define si Commerce recibe clientes que todavía no compraron. | integración §5.11, D03 |
| 3 | **Catálogo (E6) frente al catálogo de Commerce.** El CRM planifica productos, precios por lista y moneda, vigencias, descuentos y paquetes "para cotizar". | Superposición directa si Commerce también mantiene precios. No está definido cuál es dueño de cada campo del producto ni si el CRM leerá el catálogo de Commerce. | producto.md §6.8, decisiones §7 |
| 4 | **Facturación (`D05`).** No está decidido si es de Commerce. | Condiciona dónde viven las condiciones de pago, los datos fiscales y el estado de "cliente". | D05 |
| 5 | **Estado `customer` y `former_customer`.** Hoy lo decide el CRM (manual o al ganar). Si Commerce registra compras reales, podría ser la fuente más fiel. | Dos criterios distintos de "cliente" con el mismo nombre. | D03, D04, E9 |
| 6 | **Condiciones comerciales en `Party`** (condiciones de pago, moneda preferida, lista de precios planificada). | Son de la relación comercial, pero las usaría también una venta en Commerce. | modelo-datos §3.4 |
| 7 | **Identificador global (`DP15`) y transporte de eventos (`DP16`)**: sin contrato de plataforma. | Sin ellos no hay vínculo CRM–Commerce. `ExternalReference` está prevista como alternativa temporal. | R23 |
| 8 | **Autorización servicio a servicio (`DP17`)** y registro de políticas (`DP18`). | Requisito para cualquier consulta en vivo entre productos. | C09 |
| 9 | **Monedas y tasas.** El CRM mantiene sus propias tasas manuales por organización. | Si Commerce también las mantiene, puede haber importes en base distintos para el mismo hecho. No hay definición de una fuente común. | D09 |
| 10 | **Leads no se vinculan entre productos** (decisión documentada). | Si Commerce captura interesados propios (p. ej., un carrito abandonado), no hay un camino definido hacia el CRM. | integración §5.5 |
| 11 | **Duplicados entre productos.** La fusión local del CRM es reversible y debería transferir el vínculo global (aún inexistente). | La fusión de sujetos globales nunca fusiona entidades de negocio. Hay que acordar el comportamiento en Commerce. | integración §5.10 |

### 10.1. Lectura de propiedad de datos (según el diseño vigente)

| Tipo de información | Dueño según la documentación | Observación |
|---|---|---|
| Relación comercial (estado, responsable, equipo, segmento, actividades, notas, leads, oportunidades, propuestas, renovaciones) | CRM | Debe permanecer en el CRM. |
| Identidad del sujeto (identificador global) | Plataforma | Sin datos personales. |
| Datos de identificación y contacto del cliente | **Cada producto guarda los suyos** | Cuál es la fuente de verdad de cada campo está **sin definir** (cuestión 1). |
| Pedidos, transacciones, inventario | Commerce | El CRM a lo sumo recibe un resumen. |
| Catálogo | CRM para cotizar · Commerce para operar | Dueño por campo **sin definir** (cuestión 3). |
| Facturación y cobranzas | Sin decidir (`D05`) | — |
| Usuarios, organizaciones y planes | Plataforma | El CRM mantiene espejos. |
| Datos por organización | Siempre aislados | Los sujetos globales nunca cruzan organizaciones. |
