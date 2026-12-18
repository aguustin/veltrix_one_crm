# Plan de implementación

Cubre el bloque F. Respeta el orden de prioridades aprobado (P1 → P2 → P3) y lo descompone en etapas `E##` que dejan software utilizable al final de cada una. Las referencias a pantallas remiten a [ux-ui.md](ux-ui.md), a entidades a [modelo-datos.md](modelo-datos.md) y a decisiones a [decisiones-pendientes.md](decisiones-pendientes.md).

---

## 1. Visión general

```mermaid
flowchart LR
  subgraph P1[Prioridad 1 — Núcleo comercial]
    E0[E0 Fundaciones] --> E1[E1 Shell, diseño y acceso]
    E1 --> E2[E2 Clientes y contactos]
    E2 --> E3[E3 Actividades, agenda y notificaciones]
    E3 --> E4[E4 Leads]
    E3 --> E5[E5 Oportunidades y pipelines]
    E4 --> E5
    E5 --> E6[E6 Catálogo y propuestas]
    E6 --> E7[E7 Dashboard, import/export, auditoría, onboarding]
  end
  subgraph P2[Prioridad 2 — Avanzada]
    E7 --> E8[E8 Personalización avanzada]
    E8 --> E9[E9 Ciclo de vida y renovaciones]
    E8 --> E10[E10 Centro de comunicación]
    E10 --> E11[E11 Automatizaciones]
    E9 --> E11
    E9 --> E12[E12 Objetivos, pronóstico y reportes avanzados]
    E11 --> E13[E13 Colaboración, multimoneda, i18n y notificaciones avanzadas]
    E12 --> E13
  end
  subgraph P3[Prioridad 3 — Expansión]
    E13 --> E14[E14 API pública y webhooks]
    E14 --> E15[E15 Gmail y Outlook]
    E14 --> E16[E16 WhatsApp Business]
    E14 --> E17[E17 Integraciones del ecosistema]
    E11 --> E18[E18 Automatizaciones inteligentes]
    E13 --> E19[E19 Evaluación app nativa]
  end
```

| Etapa | Prioridad | Tamaño relativo | Hito |
|---|---|---|---|
| E0 Fundaciones técnicas | P1 | M | — |
| E1 Shell, sistema de diseño y acceso | P1 | L | Gate de diseño (`D01`, `D02`) |
| E2 Clientes y contactos | P1 | L | — |
| E3 Actividades, agenda y notificaciones esenciales | P1 | M | **Alfa interna** (uso diario de cartera y agenda) |
| E4 Leads | P1 | M | — |
| E5 Oportunidades y pipelines | P1 | L | **Beta privada** (ciclo lead → oportunidad → cierre) |
| E6 Catálogo y propuestas | P1 | L | — |
| E7 Dashboard, importación/exportación, auditoría, onboarding | P1 | L | **Lanzamiento P1 (MVP comercial)** |
| E8 Personalización avanzada | P2 | M | — |
| E9 Ciclo de vida y renovaciones | P2 | M | — |
| E10 Centro de comunicación | P2 | L | — |
| E11 Automatizaciones comerciales | P2 | L | — |
| E12 Objetivos, pronóstico y reportes avanzados | P2 | L | — |
| E13 Colaboración, multimoneda, i18n completa y notificaciones avanzadas | P2 | M | **Lanzamiento P2** |
| E14–E19 | P3 | — | Según demanda y contratos de ecosistema |

Tamaños: S (< 2 semanas-persona), M (2–4), L (4–8). Son estimaciones relativas para ordenar, no compromisos.

**Paralelización posible** con dos o más desarrolladores: diseño de alta fidelidad (E1) en paralelo con E0; catálogo (mitad de E6) en paralelo con E5; E9 y E10 en paralelo; E12 en paralelo con E11.

---

## 2. Definición de terminado (aplica a todas las etapas)

Una funcionalidad está terminada sólo si:

1. Respeta permisos en API (acciones y predicados de lectura) y la UI oculta/deshabilita lo no permitido.
2. Pasa la suite de **aislamiento de tenants** y las pruebas de **matriz de permisos** de sus recursos.
3. Escribe **auditoría** y emite **eventos de dominio** para toda mutación.
4. Está traducida a **es** y **en**; fechas, números y monedas con formateadores regionales.
5. Implementa los **estados estándar** (carga, vacío, error, sin permiso, confirmación/deshacer) de [ux-ui.md §6.5](ux-ui.md#65-estados-estándar).
6. Funciona en móvil según [ux-ui.md §10](ux-ui.md#10-experiencia-móvil-web-responsive--pwa) (o está explícitamente excluida de móvil allí).
7. Cumple accesibilidad AA en sus componentes (axe sin violaciones críticas, navegación por teclado).
8. Tiene pruebas unitarias del dominio, de integración de casos de uso y E2E del flujo principal asociado.
9. Expone el contrato en `packages/contracts` y aparece en OpenAPI.
10. Incluye datos de demostración coherentes si la entidad es visible al usuario.
11. Respeta los presupuestos de rendimiento con el dataset sintético grande.

---

## 3. Etapas de Prioridad 1

### E0 — Fundaciones técnicas

**Objetivo.** Dejar una base sobre la que cualquier módulo se construye sin rehacer infraestructura: monorepo, tenancy, autenticación desacoplada, auditoría, eventos y i18n.

**Funcionalidades incluidas**
- Monorepo (pnpm + Turborepo), configuración compartida de TypeScript/ESLint (incluye reglas de límites de módulos y prohibición de cadenas literales en UI), Prettier.
- Docker Compose de desarrollo: PostgreSQL, Redis y Mailpit (`dev-platform` corre con `pnpm dev`). MinIO queda en el perfil opcional `storage`: sus imágenes públicas no se pudieron descargar y E0 no usa archivos; el servidor S3-compatible local se elige en la etapa que los incorpora.
- `apps/api` con entrypoints HTTP y worker; módulo `core` (contexto de request con `AsyncLocalStorage`, transacción por request, errores problem+json, paginación por cursor, UUIDv7, reloj inyectable).
- `packages/db`: esquema inicial (OrganizationRef, OrgSettings, Member, UserPreference, AuditLog, DomainEvent, ListValue), migraciones con RLS, rol de aplicación sin `BYPASSRLS`.
- **Spike de RLS con Prisma** (medición de latencia y comportamiento con pool) → decisión documentada (`R03`).
- Módulo `platform` ([integracion-plataforma.md §7](integracion-plataforma.md#7-desarrollo-desacoplado)):
  - Interfaces internas del `PlatformPort` (identidad, organizaciones, directorio, habilitaciones, roles globales, eventos de seguridad, receptor de eventos).
  - Adaptadores `Dev*` y `Null*`.
  - `tools/dev-platform`: proveedor OIDC/OAuth 2.0 de desarrollo con los claims conceptuales de C01, organizaciones y usuarios sembrados, simulación de eventos (alta y baja de usuarios, cambio de plan, revocación de sesión, `product.enabled`).
  - Receptor idempotente de eventos de plataforma; aprovisionamiento del tenant; reconciliación de miembros; pruebas de contrato orientadas al consumidor por interfaz.
- `apps/web`: Next.js con BFF de sesión (login OIDC, cookie de sesión, proxy `/api`), i18n (next-intl con catálogos de `packages/i18n`), proveedor de tema (claro/oscuro/sistema).
- Módulo `audit` (escritura) y **outbox** con dispatcher en el worker; BullMQ configurado; tarea programada de ejemplo.
- Observabilidad base: logs pino, OpenTelemetry, endpoints de salud, captura de errores.
- CI: lint, typecheck, pruebas (con Testcontainers), build de imágenes, suite de aislamiento inicial.
- Dataset sintético grande (generador) para pruebas de rendimiento.

**Dependencias.** Ninguna bloqueante. Las decisiones `DP01`–`DP04` y `DP07` están aprobadas como arquitectura objetivo y se implementan contra interfaces internas. La validación de los contratos reales (C01–C05) no bloquea E0: se hará antes de producción. `D31` (nube) está pospuesta: E0 funciona sólo con Docker en local y en CI.

**Resultado esperado.** Un usuario de la plataforma simulada inicia sesión, ve una página vacía del CRM en su idioma y tema; una mutación de prueba genera auditoría y evento de dominio procesado por el worker.

**Criterios de finalización**
- Login/logout y refresco de sesión funcionando con `dev-platform`.
- Prueba automatizada: un usuario de la organización A no puede leer filas de B ni siquiera con SQL crudo vía el cliente de aplicación (RLS efectiva).
- Evento de dominio escrito en transacción y consumido exactamente una vez (prueba de idempotencia).
- CI verde en < 15 min.
- `README` de arranque local en un comando.

**Estado (2026-12-15): implementada, con un criterio pendiente.**

| Criterio | Estado |
|---|---|
| Login, logout y refresco con `dev-platform` | Cumplido (`pnpm smoke`) |
| Aislamiento entre organizaciones | Cumplido (`rls-isolation.test.ts`) |
| Evento consumido exactamente una vez | Cumplido (`outbox.test.ts`) |
| CI verde en < 15 min | **Pendiente**: CI verde en 16,7 min en local; unos 15,6 min son la construcción de las tres imágenes. Se agregó una caché compartida de paquetes, cuyo efecto todavía no se midió. |
| Arranque local en un comando | Cumplido (`pnpm dev`) |

Pendientes técnicos: subir Node 20 (fuera de soporte) a una versión LTS vigente y quitar el *override* de `path-to-regexp` en `pnpm-workspace.yaml`; elegir el servidor S3-compatible local.

**Riesgos.** RLS + Prisma (costo de transacción por request) (`R03`); contratos de plataforma desconocidos (`R01`).

**Deja preparado.** Contexto de tenant, auditoría y eventos utilizables por todos los módulos; puerto de plataforma intercambiable; i18n y tema desde el primer componente.

---

### E1 — Shell, sistema de diseño y acceso

**Objetivo.** Validar la identidad visual y la navegación, construir los componentes base y el modelo de permisos completo antes de que existan módulos de negocio.

**Funcionalidades incluidas**
- **Gate de diseño** (`D01`, `D02`, `D16`): exploración de direcciones de navegación y candidatos de paleta **evaluados juntos dentro del sistema visual completo**, siguiendo el proceso de [ux-ui.md §3.2](ux-ui.md#32-navegación-lateral-d01): prototipos de 5 pantallas en claro y oscuro, densidades y móvil; prueba con usuarios; decisión documentada.
- **Feature gating** por habilitaciones del plan (`DP04`, C04): navegación y API ocultan o bloquean las funcionalidades no incluidas; comportamiento al bajar de plan según `D40`.
- **Roles globales y del producto** (`DP07`): arranque del administrador inicial y recuperación (`D38`, `D37`); usuarios con acceso pero sin rol del CRM.
- `packages/ui`: tokens (color por tema, tipografía, espaciado, radios, elevación, movimiento), componentes de [ux-ui.md §5](ux-ui.md#5-sistema-de-componentes): botón, campos, selectores, menú, modal, drawer, toast, banner, insignias, avatar/chips, estado vacío, esqueleto, pestañas, tabla de datos (sin vistas guardadas aún), barra de filtros (DSL), diálogo de confirmación. Storybook con estados y pruebas visuales/a11y.
- Shell: encabezado (búsqueda como placeholder funcional de navegación, crear, notificaciones vacías, ayuda, usuario), navegación lateral con colapso, responsive y barra inferior móvil, paleta de comandos (navegación y acciones de sistema).
- Módulo `access`: Team, TeamMembership, Role, RolePermission, PermissionOverride, RecordShare; catálogo de permisos en `packages/contracts`; `AccessContext` con caché y versión; `assert` y `predicate`; pruebas de matriz de permisos.
- Configuración: Organización (moneda base, zona horaria, año fiscal, idioma), Usuarios del CRM (asignar rol, equipos), Equipos, Roles (editor de matriz), Excepciones, "permisos efectivos", Listas configurables (editor genérico de `ListValue`), Monedas y tasas manuales.
- Preferencias personales (tema, idioma, zona horaria, densidad).
- Plantillas de roles iniciales (Vendedor, Supervisor, Gerencia, Administrador del CRM, Sólo lectura).

**Estado: aprobada el 2026-12-15**

| Parte | Estado |
|---|---|
| Prototipo de navegación y paleta | Elegidos el 2026-12-15: navegación integrada (`D01`) e índigo eléctrico (`D02`). Sin prueba con usuarios |
| Módulo `access` (API): catálogo, roles, excepciones, equipos, permisos efectivos | Hecho, con pruebas de matriz, escalamiento y aislamiento |
| Administrador inicial y recuperación | Hecho (`D37` y `D38` aprobadas). La pantalla "pendiente de rol" entra sola al asignarse el rol |
| Bloqueo por plan (`D40`) | Hecho en la API (sin la funcionalidad sólo se puede leer). La navegación admite ocultar módulos por plan; los módulos con funcionalidad de plan llegan en P2 |
| `RecordShare` | Pasa a E2: necesita tablas de registros a las que vincularse |
| Configuración de organización, listas, monedas y tasas (API) | Hecho. La moneda base se bloquea al cargar la primera tasa; el asistente para cambiarla es posterior (`D09`) |
| `packages/ui` y Storybook | Hecho (`pnpm --filter @crm/ui storybook`). Falta revisar axe historia por historia. La tabla suma virtualización, redimensionado y edición por celda en E2, con listados reales |
| Shell, Configuración y preferencias | Hecho. Los módulos P1 muestran un estado vacío hasta su etapa |
| Selector de productos, enlaces a seguridad de cuenta | Dependen de la plataforma (`DP09`) |

**Dependencias.** E0. Se resuelven dentro de la etapa: `D01`, `D02`, `D16`. `D01`, `D02`, `D16`, `D37`, `D38` y los supuestos `S04`–`S07` están aprobados. `DP07` está aprobada: los roles funcionales son del CRM.

**Resultado esperado.** Un administrador configura organización, equipos, roles y usuarios; cualquier usuario navega una carcasa terminada, con tema e idioma, aunque los módulos estén vacíos.

**Criterios de finalización**
- Alternativa de navegación y paleta aprobadas y documentadas en `ux-ui.md` (se actualiza el documento).
- Todos los componentes base con historias en Storybook, modo claro/oscuro, teclado y axe sin violaciones críticas.
- Pruebas de matriz de permisos generadas desde el catálogo pasan para los recursos de configuración.
- Cambio de rol de un usuario se refleja en ≤ 5 s sin volver a iniciar sesión.

**Riesgos.** Sobre-inversión en componentes antes de su uso real (mitigación: construir sólo los listados aquí; Kanban, calendario, línea de tiempo y gráficos se construyen en la etapa que los usa). Modelo de permisos demasiado complejo para administrar (`R08`; mitigación: plantillas de roles y herramienta de permisos efectivos).

**Deja preparado.** Componentes y patrones de listado/filtros reutilizables; autorización centralizada que todos los módulos consumen.

---

### E2 — Clientes y contactos

**Objetivo.** Entregar el directorio comercial completo con ficha rica: la base de todo lo demás.

**Funcionalidades incluidas**
- Modelo: Party, Company, Person, PartyRelationship(+roles), ContactPoint, Address, Tag/TagAssignment, CustomFieldDefinition (básico: tipos, obligatoriedad simple, creación rápida), Note/NoteLink, File/FileLink, TimelineEntry/Link, SearchDocument, DuplicateCandidate, MergeRecord, SavedView (personal).
- Listado unificado con pestañas Todos/Empresas/Personas/Mis clientes, filtros, columnas configurables, vistas guardadas personales, acciones masivas (responsable, equipo, etiquetas, estado de relación, eliminar), exportación **no** (llega en E7).
- Fichas de Empresa y Persona (patrón [ux-ui.md §6.2](ux-ui.md#62-ficha-de-registro-patrón-para-empresa-persona-lead-oportunidad-propuesta-servicio)) con pestañas Resumen, Actividad (línea de tiempo con notas y documentos; actividades llegan en E3), Contactos/Empresas, Estructura, Documentos, Historial. Pestañas de oportunidades/propuestas aparecen cuando existan sus módulos.
- Panel lateral de vista previa, edición en línea, creación rápida, transferir responsable.
- Jerarquías de empresas (grupo, sucursal, unidad de negocio).
- Notas privadas/compartidas, adjuntos (subida prefirmada, escaneo si `D23` se resuelve, si no tipos/tamaños restringidos), etiquetas.
- Campos personalizados (definición en Configuración, render en panel, creación rápida, tabla y filtros).
- Detección de duplicados (al crear y en lote diario) y fusión con deshacer.
- **Búsqueda global** (índice + paleta de comandos con resultados).
- Papelera (lógica) y restauración.

**Estado: aprobada el 2026-12-16**

| Parte | Estado |
|---|---|
| Modelo, API y permisos de clientes, vínculos, notas, documentos, etiquetas, campos, vistas y búsqueda | Hecho, con pruebas de integración de aislamiento, permisos, fusión y papelera |
| Listado, fichas, vista previa, creación rápida, duplicados, fusión, papelera y Configuración | Hecho. Recorrido manual en escritorio y móvil, sin pruebas automáticas de interfaz |
| Documentos | Subida y descarga comprobadas con el almacenamiento local. El antivirus (ClamAV) está integrado pero nunca se ejecutó |
| Próxima actividad, oportunidades y propuestas en listado y ficha | Aparecen con sus módulos (E3, E5, E6) |
| Rendimiento con 200.000 personas | p95 por debajo de 500 ms, salvo un caso: alcance propio + filtro de ciudad, 582 ms. Medido en local |
| Acciones masivas | Hasta 200 registros por vez, en el momento |
| Campos obligatorios condicionales y vistas compartidas | P2, como estaba previsto |
| Historias de Storybook de los componentes nuevos de E2 | Pendiente |

Reglas aplicadas que el plan no detallaba:
- Deshacer una fusión exige los permisos de fusionar y de eliminar. Los accesos compartidos del registro absorbido no se trasladan.
- Comparte un registro quien puede asignarlo o quien lo tiene a cargo y puede editarlo.
- Sólo quien escribió una nota la edita; quien edita el registro puede fijarla.
- Las etiquetas se crean desde Configuración, con el permiso de listas.
- Al borrar definitivamente un registro se borran también los que había absorbido.

**Dependencias.** E1. `D13` (retención de papelera), `D15` (consentimiento — sólo se reserva el campo), `D25` (visibilidad de referencias), `D32`.

**Resultado esperado.** Una organización puede cargar manualmente su cartera, organizarla por responsables y equipos, documentar notas y archivos, buscar cualquier cliente y resolver duplicados.

**Criterios de finalización**
- Flujo F02 de punta a punta en E2E.
- Búsqueda devuelve resultados respetando permisos (prueba: usuario con alcance `own` no encuentra registros ajenos no compartidos).
- Fusión traslada relaciones, notas, archivos, etiquetas y línea de tiempo; deshacer restaura el estado.
- Listado de 200.000 personas: primera página < 500 ms p95 con filtros comunes.

**Riesgos.** Complejidad del supertipo Party en Prisma (relaciones 1:1 y consultas unificadas) (`R09`); calidad de detección de duplicados (falsos positivos).

**Deja preparado.** Patrón de ficha, línea de tiempo, vínculos tipados, campos personalizados, búsqueda e índice — reutilizados por todas las entidades siguientes.

---

### E3 — Actividades, agenda y notificaciones esenciales

**Objetivo.** Hacer del CRM la herramienta diaria del vendedor: qué hacer hoy, registrar interacciones y no olvidar seguimientos.

**Funcionalidades incluidas**
- Modelo: Activity, ActivityLink, ActivityParticipant, ActivityRecurrence, Reminder, ActivityTemplate; Notification, NotificationDelivery, NotificationPreference.
- Compositor de actividad en fichas (nota, llamada, reunión, correo manual, tarea), registrar/programar, sugerencia de seguimiento.
- Actividades y agenda: Mi día, Lista, Calendario (día/semana/mes, arrastrar, calendarios del equipo para supervisores).
- Recurrencia (materialización en ventana), edición "esta/siguientes/todas".
- Asignación a otros integrantes; indicadores de vencidas/pendientes (navegación, Mi día).
- Recordatorios (en app y correo), detección de vencidas, **seguimientos automáticos por vencimiento** en su forma esencial: notificar al responsable (y opcionalmente supervisor) cuando una actividad vence sin completarse.
- Desnormalización `last_interaction_at` / `next_activity_at` en registros.
- Notificaciones esenciales: bandeja (leído/no leído), SSE, correo inmediato; tipos: asignación de registro, asignación de actividad, recordatorio, vencimiento; preferencias por tipo/canal (inmediata/desactivada); deduplicación y agrupación.
- Móvil: barra inferior, botón "+" de registro rápido, Mi día, preparación de reunión (con lo disponible).

**Estado: aprobada el 2026-12-16**

| Parte | Estado |
|---|---|
| Actividades, series, recordatorios, vencidas, plantillas, avisos, preferencias y permisos (API y tareas) | Hecho, con pruebas de integración de aislamiento, permisos y deduplicación, y unitarias de recurrencia con cambio de horario |
| Mi día, Lista, Calendario, panel, compositor, seguimiento, bandeja y Configuración | Hecho. Recorrido manual en escritorio y móvil, sin pruebas automáticas de interfaz |
| Avisos en vivo, recordatorio, vencimiento y correo | Comprobados en local con dos usuarios y Mailpit. Falta un proveedor de correo real |
| Campos personalizados en actividades | La columna existe; falta la interfaz |
| Acciones masivas y papelera de actividades | No incluidas. Eliminar se deshace desde el aviso |
| Lectura sin conexión en móvil (`D17`) | Pendiente: no hay caché local ni aviso de "Sin conexión" |

Reglas aplicadas que el plan no detallaba:
- Una tarea sin registro es personal: sólo la ve su responsable, tampoco un administrador (`D34`).
- Una actividad vence cuando pasa su hora; una reunión, cuando termina; una de día completo, al terminar el día.
- Los recordatorios llegan al responsable. En las de día completo se cuentan desde las 9:00.
- Se avisa una vez por vencimiento; reprogramar vuelve a habilitar el aviso. No se avisa de las vencidas hace más de 7 días.
- El aviso al supervisor viene desactivado. El correo viene activado sólo para asignaciones.
- Quien crea una actividad puede eliminarla durante 10 minutos aunque no tenga el permiso de eliminar.
- Una llamada, reunión o correo registrado como ya ocurrido no vuelve a pendiente.

**Dependencias.** E2. `D22` (calendario: FullCalendar, en uso).

**Resultado esperado.** Un vendedor organiza su día, registra llamadas y reuniones desde escritorio o móvil y recibe recordatorios.

**Criterios de finalización**
- Flujos F05 y F06 en E2E (escritorio y viewport móvil).
- Recordatorios con desvío < 1 min; recurrencias correctas en cambio de horario (DST) en pruebas.
- Notificación duplicada no se emite dos veces para el mismo evento (prueba de deduplicación).

**Riesgos.** Recurrencias y zonas horarias (`R10`); ruido de notificaciones (`R12`).

**Deja preparado.** Motor de notificaciones y tareas programadas por zona horaria; compositor reutilizado por leads, oportunidades y propuestas. **Hito: alfa interna.**

---

### E4 — Leads

**Objetivo.** Gestionar la captación y calificación de interesados y su conversión.

**Funcionalidades incluidas**
- Modelo: Lead, LeadStatus, LeadStatusHistory; ContactPoint de lead.
- Configuración de ciclo de vida (estados con categorías; estados iniciales aprobados), fuentes, motivos de descarte.
- Listado (tabla y Kanban por estado), filtros rápidos, acciones masivas (asignar, repartir equitativamente, cambiar estado, descartar con motivo).
- Ficha de lead con barra de estados, actividades, duplicados posibles.
- Captura rápida (escritorio y móvil).
- **Conversión** (modal, F01): persona/empresa nuevas o existentes, oportunidad opcional, traspaso de historial; registros resultantes en estado `prospecto`.
- Descarte con motivo y reapertura.
- Duplicados de lead (contra leads y contra personas/empresas).
- Métricas de conversión básicas disponibles para E7 (tiempos y tasas por fuente).

**Estado: aprobada el 2026-12-17**

| Parte | Estado |
|---|---|
| Leads, estados, historial de estados, captura, edición, transferencia, descarte, reapertura, papelera y purga (API y tareas) | Hecho, con pruebas de integración de aislamiento entre organizaciones y por alcance, permisos del vendedor y reparto |
| Conversión a persona y empresa (F01) con traspaso de actividades, notas, archivos y línea de tiempo | Hecho. Pruebas de conversión atómica (fallo a mitad sin efectos), F01 completo y purga posterior de lo creado |
| Listado, tablero, captura rápida, ficha, diálogos, ciclo de vida en Configuración, papelera, paleta, compositor y formulario de actividad con leads | Hecho. Recorrido manual en escritorio y móvil, sin pruebas automáticas de interfaz |
| Oportunidad opcional en la conversión | Hecho en E5 (la oportunidad se crea en el mismo paso y la ficha del lead enlaza a ella) |
| Métricas de conversión | Quedan los datos (fuente, primer contacto, calificación, conversión, historial de estados). Los indicadores se definen en E7 |
| Campos personalizados y vistas guardadas de leads | La columna de campos existe; faltan la interfaz y el tipo de vista |

Reglas aplicadas que el plan no detallaba:
- El responsable es obligatorio: no hay pestaña "Sin asignar". Los leads no se comparten con otros usuarios.
- Repartir asigna en el orden del listado, uno por persona por turno.
- Un lead convertido es de sólo lectura y no se elimina; admite notas. Si después se purga la persona o empresa creada, el lead sigue convertido sin ese vínculo.
- Lo nuevo de la conversión queda como prospecto. Vincular un contacto existente lo pasa a prospecto; un cliente conserva su estado.
- Correo, teléfono, etiquetas y ciudad pasan a la persona nueva; si no se crea persona, a la empresa nueva.
- La captura rápida separa nombre y apellido en el primer espacio.
- Al registrar el primer contacto se sugiere pasar al último estado abierto; no se cambia solo.
- Los duplicados se calculan al consultar (correo, teléfono, nombre y empresa), contra leads y contra clientes. No se guardan.
- Configurar el ciclo de vida usa el permiso de listas (`settings.lists.manage`). La asignación avisa con el mismo tipo de notificación que la de clientes.
- Un estado de lead se archiva, no se elimina. Convertido y descartado se alcanzan sólo con su acción.

**Dependencias.** E3. E5 debe existir para crear oportunidades en la conversión → **orden**: se implementa la conversión a persona/empresa en E4 y se activa la creación de oportunidad al cerrar E5 (bandera), o se invierte el orden E4/E5 si se prefiere. Recomendación: mantener E4 antes de E5 porque la oportunidad es opcional en la conversión.

**Resultado esperado.** Equipo comercial trabaja su embudo de leads y convierte calificados en clientes potenciales.

**Criterios de finalización**
- F01 completo (con oportunidad tras E5).
- Conversión atómica (prueba de fallo intermedio sin efectos parciales).
- Lead convertido en sólo lectura y con enlaces a resultados.

**Riesgos.** Confusión lead vs. persona (`R11`; mitigación: copy, ayuda contextual y conversión guiada).

**Deja preparado.** Datos de fuente y tiempos para reportes de conversión; base para asignación automática (E11).

---

### E5 — Oportunidades y pipelines

**Objetivo.** El corazón comercial: pipelines configurables, Kanban, cierre ganado/perdido y detección de estancadas.

**Funcionalidades incluidas**
- Modelo: Pipeline, PipelineTeam, PipelineStage, Opportunity, OpportunityContact, OpportunityStageHistory.
- Configuración de pipelines y etapas (editor con vista previa, eliminación con reasignación, disponibilidad por equipo).
- Listado: Kanban (por defecto), Tabla, vista Pipeline (embudo con conversión y tiempo por etapa); selector de pipeline; filtros rápidos; acciones masivas.
- Ficha de oportunidad: barra de etapas, contactos con roles, historial de etapas, actividades, documentos.
- Cierre ganado/perdido con diálogo, reapertura; motivos de pérdida.
- Estancadas (por días en etapa, K12) + notificación; "sin próxima actividad" (K13) como indicador separado.
- Campos `owner_at_close_id` / `team_at_close_id` fijados al cerrar (atribución de indicadores).
- Multimoneda en registro: importe + moneda, `amount_base` con tasa manual vigente (y fijada al cerrar).
- Pronóstico básico (`/opportunities/forecast`): ganado, comprometido, ponderado y pipeline por mes/trimestre y responsable.
- Vistas guardadas personales para oportunidades; pestaña Oportunidades en fichas de clientes; activación de creación de oportunidad en conversión de lead.

**Estado: terminada, pendiente de aprobación (2026-12-17)**

| Parte | Estado |
|---|---|
| Pipelines y etapas: modelo, pipeline inicial «Ventas», editor en Configuración › Pipelines con vista previa, orden, disponibilidad por equipo, duplicar, archivar moviendo las abiertas y eliminar etapa moviéndolas | Hecho. Recorrido manual |
| Oportunidades: alta, edición, contactos con rol, transferencia, cambio de etapa y de pipeline, duplicar, papelera, purga y acciones masivas (asignar, etapa, cierre estimado, etiquetas, eliminar) | Hecho, con pruebas de integración de aislamiento entre organizaciones, alcance del vendedor y permisos (probabilidad y reapertura) |
| Ganar y perder (F07): diálogo con fecha, importe final, motivo, actividades pendientes (dejar o cancelar), tarea de recontacto y D03 (casilla marcada que pasa el cliente a «cliente») | Hecho. Prueba de integración de D03 y de la tasa fijada al cierre |
| Multimoneda (D09): tasa del día de cierre fijada; abiertas a la tasa vigente; aviso de tasa de más de 31 días (V04); sin tasa, el importe no se suma | Hecho. Prueba de integración |
| Historial de etapas con tiempo exacto por etapa | Hecho. Prueba con reloj simulado (criterio de la etapa) |
| Estancadas (V01, cada hora) con aviso al responsable; «sin próxima actividad» (V02) como señal aparte; aviso a supervisores de ganadas y perdidas del equipo (desactivado por defecto) | Hecho |
| Listado: tablero (predeterminado), tabla y vista Pipeline (K01–K03, K14, K15); pestañas, filtros y búsqueda | Hecho. Recorrido manual en escritorio y móvil |
| Tablero: arrastre con mouse y teclado (Espacio, flechas, Enter, Escape) con anuncios para lectores de pantalla, menú «Mover a», movimiento optimista con reversión, Ganada y Perdida como zonas que abren su diálogo, totales en moneda base y carga por columna | Hecho. Con 500 oportunidades abiertas la consulta del tablero tarda 82 ms (criterio: < 1,5 s), medido en prueba de integración |
| Ficha: barra de etapas, avisos, actividad con compositor, contactos, etapas, documentos, historial y datos editables | Hecho. Recorrido manual |
| Pronóstico básico (D10): ganado, comprometido, ponderado y pipeline, por mes o trimestre y por responsable o equipo, con la definición de cada métrica a la vista y lo excluido contado | Hecho. Recorrido manual con cifras verificadas a mano |
| Pestaña Oportunidades en la ficha del cliente; oportunidad en la conversión de leads; actividades vinculables a oportunidades; búsqueda global y paleta | Hecho |
| F03 y F07 de punta a punta en navegador automatizado (criterio de la etapa) | No automatizado: se recorrieron a mano, incluido el arrastre por teclado. Queda pendiente la prueba E2E |
| Vistas guardadas de oportunidades | Pendiente: el listado guarda columnas en el navegador, pero no hay vistas con nombre (igual que en leads) |

Reglas aplicadas que el plan no detallaba:
- Ganada y Perdida se alcanzan sólo con su acción. Soltar una tarjeta en esas zonas abre el diálogo; no hay cierre sin él.
- La fecha de cierre no puede ser futura. Reabrir pide el permiso propio y elegir una etapa abierta, y borra fecha, motivo, tasa y responsable al cierre.
- Ajustar la probabilidad pide `opportunities.edit_probability`; dejarla vacía vuelve a la de la etapa.
- Enviar un cliente a la papelera envía también sus oportunidades; al recuperarlo vuelven sólo las que se fueron con él. Purgar un lead del que salió una oportunidad no se permite.
- El tablero y la vista Pipeline muestran sólo abiertas y un pipeline; la tabla puede mostrar cerradas y todos los pipelines.
- En el pronóstico, las abiertas con cierre estimado vencido no se suman (se cuentan aparte), lo ganado cuenta para quien era responsable al cerrar, y en períodos pasados no se muestran comprometido ni pipeline porque no se guardan fotos del pipeline.
- Una oportunidad estancada avisa una sola vez por episodio; vuelve a avisar sólo si sale de la etapa y se estanca de nuevo.

**Dependencias.** E4 (para la conversión completa), E3.

**Resultado esperado.** Ciclo completo lead → oportunidad → ganada/perdida operable por equipos. **Hito: beta privada.**

**Criterios de finalización**
- F03 y F07 en E2E (incluye arrastre por teclado en Kanban).
- Kanban de 500 oportunidades abiertas carga en < 1,5 s y el movimiento es optimista con reversión ante error.
- Historial de etapas permite calcular tiempo por etapa exacto (prueba con reloj simulado).

**Riesgos.** Rendimiento del Kanban con muchas tarjetas (`R13`); definiciones de pronóstico no validadas (`D10`).

**Deja preparado.** Historial de etapas y snapshots para reportes; tipo de oportunidad (renovación, upsell) para E9; estructura de campos obligatorios por etapa (para E8).

---

### E6 — Catálogo y propuestas

**Objetivo.** Cotizar con el catálogo de la organización, con aprobación interna, PDF con identidad propia y versionado.

**Funcionalidades incluidas**
- Catálogo: categorías, productos y servicios, paquetes, listas de precios (por moneda, asignadas a clientes o segmentos), precios temporales, reglas de descuento; ficha de producto; editor de lista de precios.
- Resolución de precio (dominio puro con pruebas exhaustivas).
- Propuestas: listado con pestañas, editor dedicado (secciones, líneas de catálogo/paquete/concepto libre, descuentos por línea y global, condiciones), versiones inmutables con comparación, vencimientos (tarea programada), reglas de aprobación y flujo de aprobación con notificaciones, registro de aceptación/rechazo (con opción de marcar ganada), seguimiento de pendientes.
- Plantillas de propuesta (editor acotado + vista previa) y plantillas de condiciones; numeración configurable.
- Generación de PDF en el worker (Chromium), descarga y registro de envío manual (el envío por correo llega en E10).
- Pestañas Propuestas en oportunidad y cliente.

**Estado: terminada, pendiente de aprobación (2026-12-18)**

| Parte | Estado |
|---|---|
| Catálogo: categorías en árbol, productos, servicios y paquetes, listas de precios por moneda asignadas a clientes o segmentos, precios temporales (D33), reglas de descuento, ficha de producto con usos e historial, editor de lista con cambio masivo | Hecho. Recorrido manual |
| Resolución de precio y totales como dominio puro (`@crm/shared/commerce`), sin impuestos (D42) | Hecho, con pruebas de propiedades de totales (redondeo por moneda, descuentos combinados, paquetes) |
| Propuestas: listado con pestañas, editor con secciones y líneas de catálogo, paquete o concepto libre, descuentos de línea y global, versiones con comparación, renovar, duplicar, papelera | Hecho. Recorrido manual; prueba de integración de alcance (el vendedor no ve lo ajeno, quien tiene alcance de organización sí) |
| Aprobación: reglas ordenables, pasos por aprobador, notificaciones, pedir cambios | Hecho. Prueba de integración (quien la envía no puede aprobarla) |
| Envío manual, aceptación con «marcar ganada», rechazo, retiro, vencimiento cada hora | Hecho. Prueba de integración de F04 y recorrido manual con la aplicación |
| Versión enviada inmodificable (API y base) | Hecho con triggers. Prueba de integración por la API y por SQL directo, también como dueño de la base |
| Plantillas por bloques con vista previa, condiciones, numeración (D08), marca en la plantilla (DP10) | Hecho |
| PDF en el worker con Chromium; la vista previa y el PDF salen del mismo HTML | Hecho. Comparación visual a mano: la vista previa y el PDF coinciden (el PDF enviado no lleva la marca de agua del borrador). Primer PDF listo 3,6 s después del envío, con Chromium en frío. Sin prueba visual automatizada ni medición de p95 (fuera del alcance de pruebas acordado) |
| Pestañas Propuestas en oportunidad y cliente; búsqueda y paleta | Hecho |

Reglas aplicadas que el plan no detallaba:
- El número se asigna al crear la propuesta; una eliminada deja un hueco en la numeración.
- Al enviar se descarta el PDF del borrador (lleva marca de agua) y se genera uno nuevo de la versión bloqueada, que se adjunta a la oportunidad.
- Los PDF de propuestas y las evidencias de aceptación no se pueden eliminar desde Documentos.
- La evidencia de una aceptación se elige entre los archivos ya subidos a la oportunidad.
- Purgar una oportunidad o un cliente purga sus propuestas, también las enviadas. Sus PDF quedan sin vínculos y los elimina la limpieza periódica de archivos.
- Los decimales por moneda llegan como máximo a 2 (monedas de 3 decimales como KWD se redondean a 2).

**Dependencias.** E5. Marca de la organización (`DP10`; si no existe, se carga en la plantilla). `D07` (aceptación online: fuera de E6 salvo decisión), `D33`.

**Resultado esperado.** El vendedor crea una propuesta desde la oportunidad en minutos, la hace aprobar si corresponde, genera el PDF con la marca de su empresa y registra la respuesta del cliente.

**Criterios de finalización**
- F04 en E2E incluyendo aprobación y aceptación con "marcar ganada".
- Cálculos de totales cubiertos por pruebas de propiedades (redondeos por moneda, descuentos combinados, paquetes).
- PDF idéntico a la vista previa (prueba visual) y generado < 10 s p95.
- Versión enviada inmodificable (prueba de API y de base).

**Riesgos.** Complejidad del editor de plantillas (`R14`; mitigación: editor por bloques acotado, no diseño libre); imagen del worker pesada por Chromium.

**Deja preparado.** Líneas con recurrencia para crear servicios contratados (E9); PDF adjuntable a correos (E10).

---

### E7 — Dashboard, importación/exportación, auditoría, onboarding

**Objetivo.** Completar P1 para lanzamiento: visión de la situación comercial, carga masiva de datos, trazabilidad consultable y primer uso guiado.

**Funcionalidades incluidas**
- Módulo `reporting`: implementación de los indicadores P1 de [indicadores.md](indicadores.md) (K01–K35, K44, K45) exactamente según su ficha, snapshots diarios de pipeline (desde el despliegue de E5 si es posible, para tener histórico al lanzar), caché, leyenda de alcance y enlace a registros excluidos.
- **Inicio por rol** (vendedor, supervisor, gerencia, administrador) con los widgets de [ux-ui.md §8](ux-ui.md#8-dashboard-por-rol) disponibles en P1 (sin objetivos ni renovaciones), filtros de período y comparativa, personalización básica (mostrar/ocultar/reordenar).
- **Reportes P1**: Resumen comercial, Pipeline y conversión (incluye conversión de leads por fuente y tiempos), Rendimiento, Actividad, Pérdidas y descartes; navegación a registros desde cada cifra; exportación de datos de reportes.
- **Importación** (asistente completo de [ux-ui.md §7.19](ux-ui.md#719-importación-y-exportación--m16)) para empresas, personas, leads, oportunidades y actividades; plantillas de mapeo; historial; deshacer importación.
- **Exportación** filtrada respetando permisos y campos sensibles; límites; auditoría; permisos `export` y `exports.large`.
- **Auditoría**: pantalla de consulta con filtros, detalle de cambios, pestaña Historial en fichas, categorías; eventos de seguridad propios del CRM (exportaciones grandes, eliminaciones masivas, denegaciones reiteradas).
- **Onboarding**: asistente del administrador, plantillas sectoriales (paquetes de configuración), datos de demostración eliminables, checklist en Inicio, ayuda contextual base y recorridos breves.
- Endurecimiento: pruebas de rendimiento con dataset grande, revisión de seguridad, accesibilidad global, revisión de textos es/en.

**Dependencias.** E2–E6. **Bloqueante:** validación de las fichas de indicadores y de las elecciones V01–V12 (`D11`). Conviene hacerla durante E5–E6 (`R25`). También: `D12` (retención), `D14` (protección de exportaciones), `D21`, `D26`, `D39`, contratos C07 (IP y eventos de seguridad).

**Resultado esperado.** **Lanzamiento P1**: una organización nueva se configura sola, importa su base desde Excel y opera el ciclo comercial completo con visibilidad gerencial.

**Criterios de finalización**
- F10 y F12 en E2E; importación de 50.000 filas < 5 min con reporte de errores.
- Cifras de Inicio y Reportes coinciden con los listados filtrados equivalentes (pruebas de consistencia).
- Auditoría completa en todas las mutaciones de P1 (prueba que recorre el catálogo de acciones).
- Organización demo creada y eliminada sin residuos.

**Riesgos.** Divergencia de métricas entre pantallas (`R15`); importaciones con datos regionales heterogéneos.

**Deja preparado.** Infraestructura de widgets para widgets configurables (E12); snapshots para evolución histórica; mapeos reutilizables para la API (E14).

---

## 4. Etapas de Prioridad 2

### E8 — Personalización avanzada

**Objetivo.** Adaptar el CRM a cada organización y sector sin código.

**Incluye:** campos obligatorios por etapa, por estado de lead y por tipo (FieldRequirement) con mini-formularios en transiciones; formularios configurables (FormLayout) del panel de atributos y creación rápida; vistas guardadas de equipo y organización, vistas fijadas en navegación, vistas por defecto por rol; tablas configurables con agrupación y totales; categorías y plantillas de actividades completas; opciones sectoriales ampliadas (aplicar paquetes después del onboarding); grupos O en filtros.
**Dependencias:** E7. **Resultado:** administradores modelan su proceso; los equipos comparten vistas.
**Criterios:** transición bloqueada sin campos obligatorios en Kanban, ficha, acciones masivas, importación y API (todos los caminos). Vista de equipo visible sólo para miembros.
**Riesgos:** reglas obligatorias que rompen importaciones/automatizaciones (`R16`; regla: importación y automatizaciones reportan error de validación por fila/ejecución, no omiten la regla).
**Deja preparado:** validación centralizada por transición, usada por automatizaciones (E11).

### E9 — Ciclo de vida y renovaciones

**Objetivo.** Gestionar clientes después de la venta: servicios, vencimientos, renovaciones, expansión y salud.

**Incluye:** ContractedService, ServiceTerm, Renewal, HealthRuleSet, PartyHealthHistory; módulo *Servicios y renovaciones*; registro de servicios desde cierre ganado y desde líneas de propuesta aceptada (F08); alertas de vencimiento; iniciar renovación (oportunidad tipo renovación) o renovación directa (F09); no renovado con motivo; oportunidades de upselling/cross-selling desde la ficha; salud de cliente (reglas + manual) con explicación; regla de estado `cliente`/`ex cliente`; widgets de renovaciones en Inicio; reporte de renovaciones.
**Dependencias:** E7 (E8 deseable). `D03`, `D04`.
**Criterios:** F08 y F09 en E2E; recálculo de salud diario e inmediato ante eventos relevantes; historial de renovaciones con variación de importe.
**Riesgos:** reglas de salud percibidas como arbitrarias (`R17`; mitigación: explicación visible y override manual).
**Deja preparado:** eventos de servicio para automatizaciones y para integración con Commerce/Desk.

### E10 — Centro de comunicación

**Objetivo.** Enviar y registrar correos comerciales desde el CRM con plantillas y asociación automática.

**Incluye:** `MailProvider` comercial; redactor desde fichas y Comunicación; plantillas personales/compartidas con variables y vista previa; envío de propuestas por correo con PDF; envío programado; registro automático de enviados; registro de recibidos por respuesta rastreable y/o BCC (`D30`); asociación automática por direcciones e hilos; seguimiento de aperturas/clics opcional; rebotes y fallos; firma de correo por usuario; listado de Comunicación.
**Dependencias:** E7. `D28`, `D29`, `D30`, `D15`, `DP08`.
**Criterios:** correo enviado queda en la línea de tiempo de persona, empresa y oportunidad vinculadas; respuesta del cliente se asocia al hilo; envío respeta remitente verificado.
**Riesgos:** entregabilidad y configuración DNS por cliente (`R18`); privacidad del seguimiento (`R19`).
**Deja preparado:** acción "enviar correo con plantilla" para automatizaciones y secuencias (E11); estructura de hilos para Gmail/Outlook (E15).

### E11 — Automatizaciones comerciales

**Objetivo.** Automatizar tareas repetitivas del proceso comercial dentro del CRM.

**Incluye:** motor de reglas (disparadores por evento, cambio de campo, fecha relativa, programación), condiciones Y/O, acciones del catálogo cerrado, versionado, prueba con registro, salvaguardas (profundidad, límites, ciclos), historial de ejecuciones y errores, pausa/activación/edición; plantillas de reglas; **secuencias de seguimiento** con condiciones de salida; **asignación automática de leads** (round-robin/ponderado, por condiciones); seguimientos automáticos por vencimiento configurables (amplía E3).
**Dependencias:** E8 (validaciones), E9 (eventos de servicios), E10 (acción de correo).
**Criterios:** F11 en E2E; ejecución idempotente ante reintentos; una regla en ciclo se detiene por profundidad y queda en "con errores"; asignación round-robin equitativa en concurrencia (prueba con 100 leads simultáneos).
**Riesgos:** efectos masivos no deseados (`R20`); solapamiento con Flow (`R05`).
**Deja preparado:** catálogo de disparadores/acciones exponible a Flow (E17) y base para automatizaciones inteligentes (E18).

### E12 — Objetivos, pronóstico y reportes avanzados

**Objetivo.** Gestión del rendimiento: metas, proyecciones y análisis comparativo.

**Incluye:** Goal y GoalProgressSnapshot (individuales y de equipo, por período, recurrentes); pantalla de Objetivos y widgets; pronóstico completo (snapshots, ajustes del supervisor si `D10` lo aprueba, comparación con objetivo); evolución histórica y comparativas por período; tiempos de conversión detallados; reportes guardados con constructor acotado y biblioteca; widgets configurables en Inicio y tableros por defecto por rol definidos por administradores.
**Dependencias:** E7, E9 (métricas de renovación). `D10`, `D11`.
**Criterios:** avance de objetivo coincide con el listado de oportunidades que lo componen; snapshots permiten ver el pipeline de cualquier día pasado desde E7.
**Riesgos:** expectativas de BI general (`R21`; el constructor es acotado por diseño).

### E13 — Colaboración, multimoneda, i18n completa y notificaciones avanzadas

**Objetivo.** Cerrar P2 con las capacidades transversales avanzadas.

**Incluye:**
- Colaboración: comentarios con hilos en registros, menciones con notificación, documentos con permisos avanzados (restringidos), pestaña Documentos consolidada.
- Multimoneda completa: tasas automáticas por proveedor (`D09`), política de conversión configurable, cambio de moneda base con asistente, conversión transparente en todos los reportes.
- i18n completa: contenido configurable traducible en todas las listas y plantillas, plantillas de propuesta y correo bilingües, formatos regionales avanzados, revisión de calidad lingüística.
- Notificaciones avanzadas: push web (PWA), resúmenes diarios/semanales en hora local, control de frecuencia, horario silencioso, posponer.
- Seguridad adicional: aprobación de exportaciones y marca de agua si `D14` lo define; alertas de actividad sospechosa del CRM hacia administradores.
- Onboarding y ayuda completos (recorridos por todos los módulos P2).
**Dependencias:** E11, E12. **Hito: lanzamiento P2.**
**Criterios:** mención notifica sólo si el mencionado tiene acceso; resúmenes llegan a la hora local configurada; reportes multi-moneda consistentes con la política elegida.

---

## 5. Etapas de Prioridad 3 (expansión)

| Etapa | Objetivo | Dependencias clave | Preparación existente |
|---|---|---|---|
| **E14 API pública y webhooks** | Exponer `/api/v1` documentado con autenticación de clientes, límites por plan, webhooks firmados. | `D24`, `DP04` | Contratos Zod/OpenAPI, outbox, idempotencia. |
| **E15 Gmail y Outlook** | Sincronización bidireccional de correos (y calendario si `D19`), envío desde la cuenta del usuario. | E10, E14, verificación de apps OAuth con Google/Microsoft | Modelo de hilos, asociación automática, `MailboxConnection`. |
| **E16 WhatsApp Business** | Registro y envío de mensajes vía API oficial asociados a contactos. | Proveedor/BSP (`D35`), plantillas aprobadas por Meta | Patrón de comunicación y vínculos tipados. |
| **E17 Integraciones del ecosistema** | Vinculación por identidad global (`IdentityLink`) y políticas de compartición; Commerce (creación dirigida, resumen de compras), Projects (ganada → proyecto), Desk (tickets en ficha, señales de salud), Flow (eventos y acciones). **Clinic: sin integración por defecto.** Ver [integracion-plataforma.md §5](integracion-plataforma.md#5-identidad-global-y-propiedad-de-clientes-entre-productos-d06dp11). | `D06`/`DP11` (aprobado), `DP15`–`DP18`, `D41` | Adaptadores `Null*` reemplazables, `ExternalReference`, eventos de dominio, webhooks. |
| **E18 Automatizaciones inteligentes** | Sugerencias de próxima acción, priorización de leads, detección de riesgo, redacción asistida. Alcance a definir. | E11, datos históricos suficientes, `D36` | Historial de etapas, actividades, snapshots. |
| **E19 Evaluación de app nativa** | Decidir con métricas de uso móvil de la PWA si se justifica una app nativa. | Métricas de uso P1–P2 | PWA y API completas. |

---

## 6. Primera etapa recomendada

**Comenzar por E0 — Fundaciones técnicas**, con el **gate de diseño de E1 en paralelo** (prototipos de navegación y paleta), porque:

1. Tenancy con RLS, auditoría en transacción, outbox e i18n son costosos de introducir después y los usa cada módulo.
2. El adaptador de plataforma de desarrollo desbloquea todo P1 sin esperar contratos de la plataforma central, aislando ese riesgo.
3. El spike de RLS + Prisma (`R03`) es el principal riesgo técnico del plan y debe resolverse antes de escribir módulos.
4. El diseño visual puede validarse mientras tanto sin bloquear la construcción.

**Para iniciar E0 no queda ninguna decisión bloqueante:** la autenticación (DP01) y el resto de los contratos con la plataforma se desarrollan contra interfaces y adaptadores, y el proveedor de nube (D31) está pospuesto sin impacto en E0. Sólo falta aprobar este plan, incluida la estructura de monorepo propuesta.

---

## 7. Calendario de validaciones

Qué tiene que estar resuelto antes de **iniciar** (I) o de **cerrar** (C) cada etapa. Detalle en [decisiones-pendientes.md](decisiones-pendientes.md).

| Etapa | Decisiones y contratos |
|---|---|
| E0 | — |
| E1 | C: `D01`, `D02`, `D16` (UX/UI) · `D37`, `D38` · S04–S07 · DP09, DP12, DP14 (o alternativa local) |
| E2 | I: `D13`, `D23`, `D25`, `D32` · reservar campos de `D15` |
| E3 | I: `D17`, `D34`, `D28` (o DP08) · C: `D22` (UX/UI) · **D31 antes del primer entorno compartido (alfa interna)** |
| E5 | I: `D03`, `D09` (P1), `D10` (P1) · iniciar validación de las fichas de indicadores (V01–V12) |
| E6 | I: `D08`, `D33` · DP10 (o marca cargada en la plantilla) |
| E7 | I: **`D11` validado** · `D12`, `D14`, `D21`, `D26`, `D39` · C07 |
| Lanzamiento P1 | C01–C06 validados con la plataforma real · catálogo de habilitaciones C04 · `D40` |
| E9 | `D04` |
| E10 | `D07`, `D15`, `D29`, `D30` |
| E11 | `D20` |
| E12 | `D10` (P2) |
| E13 | `D09` (P2) |
| E14–E18 | `D24`, `D19`, `D35`, `D41`, DP15–DP18, `D36` |
