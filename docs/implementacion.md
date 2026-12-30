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
| Lectura sin conexión en móvil (`D17`) | Hecho en E19 |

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

**Estado: aprobada el 2026-12-17**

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
- En el pronóstico, las abiertas con cierre estimado vencido no se suman (se cuentan aparte), lo ganado cuenta para quien era responsable al cerrar, y en períodos pasados no se muestran comprometido ni pipeline porque no se guardan fotos del pipeline (desde E12 salen de la foto del pronóstico).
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

**Estado: aprobada el 2026-12-18**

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

**Estado: aprobada el 2026-12-21**

| Parte | Estado |
|---|---|
| Indicadores P1 (K01–K35, K44, K45) según su ficha, con las elecciones V03, V05, V10, V11 (24 h) y V12 (60 días) aprobadas en D11 | Hecho. Prueba de integración de consistencia: las cifras coinciden con los listados filtrados equivalentes |
| Snapshots diarios de pipeline, caché e invalidación por eventos, leyenda de alcance, enlace a los registros de cada cifra | Hecho. La tarea de snapshot y el consumidor que invalida la caché no se ejercitaron de punta a punta |
| Inicio por perfil (vendedor, supervisor, gerencia, administrador), período y comparativa, mostrar, ocultar y reordenar widgets | Hecho. Sin recorrido en el navegador |
| Reportes P1: Resumen comercial, Pipeline y conversión, Rendimiento, Actividad, Pérdidas y descartes; exportación | Hecho. La descarga de la exportación de reportes a través del BFF no se probó |
| Importación (asistente completo) de empresas, personas, leads, oportunidades y actividades; plantillas de mapeo; historial; deshacer en 7 días (D21) | Hecho. Prueba de integración de permisos, alcance y deshacer (sólo se quitan los registros que nadie tocó). 50.000 filas en 3 min 19 s (validar 24,6 s + importar 173,9 s), con 1.000 filas inválidas en el reporte de errores. XLSX, almacenamiento S3 real y antivirus no se ejercitaron |
| Exportación con permisos `export` y `exports.large`, campos sensibles, límites y auditoría (D14) | Hecho. Prueba de integración |
| Auditoría: pantalla con filtros, detalle de cambios, pestaña Historial, retención de 2 años (D12), eventos de seguridad (exportaciones grandes, eliminaciones masivas, denegaciones reiteradas) | Hecho. Prueba de integración de auditoría. No hay una prueba que recorra todo el catálogo de acciones (criterio de finalización pendiente) |
| Onboarding: asistente del administrador, 5 plantillas sectoriales, datos de demostración, checklist en Inicio, recorridos por módulo, ayuda contextual | Hecho. Prueba de integración: aplicar una plantilla dos veces no duplica nada, y cargar y quitar la demostración deja la organización igual que antes, también con un registro real vinculado. Sin recorrido en el navegador |
| F10 y F12 en E2E | **Pendiente**: el proyecto no tiene Playwright, sólo `scripts/smoke-e2e.mjs` |
| D39 (step-up 2FA para exportaciones) | Documentado como dependencia de C01, que no existe todavía |

Reglas aplicadas que el plan no detallaba:
- Reportes:
  - Una cifra cuenta lo que quien consulta puede ver de esa entidad y además requiere `reports.view`.
  - El perfil de Inicio se deduce del rol `crm_admin` y del alcance de `reports.view`.
  - `PipelineSnapshot` incluye equipo y tipo de negocio en su grano, para que los filtros funcionen en fechas pasadas ([modelo-datos.md](modelo-datos.md)).
  - El snapshot del día D se toma en las primeras 6 horas de D+1; si no se toma, ese día queda sin dato histórico. K16 de períodos anteriores al primer snapshot muestra «sin dato histórico».
  - Las cifras llevan a los registros filtrados por el responsable actual y en la zona horaria del usuario.
  - Las cifras de propuestas llevan sólo a la pestaña correspondiente del listado.
  - El filtro de equipo en actividades usa el equipo de la actividad.
  - K20 cuenta lo vencido hace más de 24 h.
  - K35 se mide desde que se pidió la aprobación.
  - «Este año» es el año calendario y el trimestre es fiscal.
  - Si un indicador no admite un filtro aplicado, muestra el valor vacío con la nota «no se puede filtrar por esto», en lugar de una cifra engañosa.
  - Exportar un reporte queda auditado.
  - El widget «leads sin asignar» no aplica, porque todo lead tiene responsable.
- Importación:
  - Hasta 50.000 filas, 25 MB y 200 columnas por archivo.
  - Requiere el permiso de importar de la entidad, más el de crear para crear registros y el de editar para actualizarlos.
  - Al actualizar registros, los contactos y las etiquetas sólo se agregan, y una celda vacía no borra el valor existente.
  - Los leads convertidos o cerrados y las oportunidades cerradas no se pueden actualizar.
  - Las oportunidades se importan sólo abiertas y las actividades sólo planificadas o completadas.
  - Una etiqueta que no existe es un error de la fila. La etiqueta de la importación se crea si no existe.
  - Deshacer requiere el permiso de eliminar y manda los registros a la papelera.
  - El historial de importaciones muestra las propias o todas, según el permiso.
  - Las filas y el archivo se borran a los 30 días; el registro de la importación y la auditoría se conservan.
  - Si se mapea una columna de ID externo, queda guardada como `ExternalReference` del registro y sirve como clave de coincidencia en importaciones posteriores.
  - Al exportar y volver a importar, se quita el apóstrofo que agrega la exportación, así que los datos no cambian.
  - Rendimiento: las escrituras secundarias (auditoría, eventos, línea de tiempo) se acumulan y se guardan juntas por grupo de 20 filas, en 6 carriles. La medición de 3 min 19 s se hizo en Docker Desktop para Windows, que limita a unas 1.800 consultas por segundo dentro de transacciones. En producción debería ser más rápido, pero no se midió.
- Exportación:
  - Sin `exports.large`, hasta 5.000 filas (exportación inmediata). Con ese permiso, hasta 100.000 filas, generadas en segundo plano, y además queda un evento de seguridad.
  - El enlace de descarga dura 24 horas y sólo lo usa quien pidió la exportación.
  - Las exportaciones de leads y oportunidades no incluían campos personalizados; desde E8 los incluyen.
  - En CSV, las celdas que empiezan con `=`, `+`, `-`, `@`, tabulación o retorno de carro llevan un apóstrofo delante, para que una planilla no las ejecute como fórmula.
  - Las denegaciones reiteradas son 10 en 10 minutos.
- Onboarding:
  - Las plantillas sólo agregan: un embudo, valor de lista o campo que ya existe con la misma clave o el mismo nombre se omite. El embudo de la plantilla pasa a ser el predeterminado sólo si la organización no tiene oportunidades.
  - La demostración requiere una moneda base, queda a nombre del administrador que la carga y usa el embudo de la plantilla si se aplicó una. Sus fechas se fechan hacia atrás; el historial de etapas queda con la fecha de carga, porque es inmodificable.
  - Quitar la demostración se bloquea si un registro real depende de ella (por ejemplo, una oportunidad real sobre una empresa de demostración). Los vínculos de registros reales con la demostración se quitan, la auditoría se conserva y los archivos van a la papelera.
  - El checklist tiene tareas distintas para el administrador y para quien vende, y se calcula a partir de los datos, no de marcas manuales.
  - Cada recorrido se muestra una vez por usuario.
  - En el primer ingreso, el administrador va al asistente hasta que lo termine u omita.

Pendientes y deuda que quedan registrados:
- La migración `20261221020000_e7_onboarding` se editó después de aplicarla en la base de desarrollo (se agregó un índice único, que también se creó a mano). `prisma migrate` puede avisar que la suma de verificación no coincide; en una base nueva se aplica bien.
- La especificación OpenAPI no incluye todavía los módulos de E4–E6 (leads, oportunidades, propuestas, catálogo).
- Algunos componentes anteriores usan el token `text-warn-ink`, que no existe en el sistema de diseño.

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

**Estado: aprobada el 2026-12-22**

| Parte | Estado |
|---|---|
| Campos obligatorios por estado de lead, etapa y tipo de oportunidad; pantalla Configuración → Campos obligatorios | Hecho. Prueba de integración: crear en una etapa, cambiar de etapa (el mismo pedido que usan el tablero y la ficha), acción masiva sin cambios a medias, vaciar un campo exigido, tipo renovación y estado de lead. La importación y la fecha de cierre masiva usan el mismo control, pero no tienen una prueba propia |
| Formulario breve al quedar bloqueada una transición (tablero, ficha, ganar, perder, descartar, cambio de estado) y aviso en acciones masivas | Hecho. Sin recorrido en el navegador |
| Formularios configurables del panel de atributos (empresas, personas, leads, oportunidades y cada tipo de oportunidad); Configuración → Formularios | Hecho. Sin recorrido en el navegador |
| Creación rápida con los campos que exige el estado o la etapa inicial | Hecho |
| Campos personalizados en leads y oportunidades: ficha, creación rápida, columnas, filtros, búsqueda, importación y exportación | Hecho |
| Vistas de equipo y de organización, fijadas en la navegación, predeterminadas por rol; Configuración → Vistas compartidas | Hecho. Prueba de integración: una vista de equipo sólo la ven sus miembros y la publica su supervisor o quien tiene `settings.views.manage` |
| Tablas agrupadas con cantidad por grupo y, en oportunidades, importe y ponderado en moneda base | Hecho en clientes, leads, oportunidades y actividades. Sin recorrido en el navegador |
| Grupos O en filtros (listados, vistas, exportación, tablero y vista Pipeline) | Hecho |
| Paquetes de sector después del onboarding: Configuración → Paquetes de sector | Hecho. Reutiliza las plantillas de E7, que sólo agregan |
| Categorías y plantillas de actividades completas | Ya estaba completo desde E3 (todos los datos del modelo, pantalla de configuración y elección en el diálogo de actividad). No se agregó nada |

Reglas aplicadas que el plan no detallaba:
- Campos obligatorios:
  - Se exigen al crear y al entrar en el estado, la etapa o el tipo, por cualquier camino. Mientras el registro siga ahí, esos campos no se pueden vaciar. Los registros que ya estaban no cambian hasta que se editan o se mueven.
  - La comprobación se hace antes de escribir: una acción masiva no deja registros a medio cambiar. Los que fallan se informan aparte, con el motivo.
  - Las etapas de ganada y perdida también exigen sus campos, porque ganar y perder pasan por el mismo cambio de etapa.
  - Mover oportunidades por un cambio de configuración del administrador (archivar una etapa, cambiar de pipeline en bloque) no exige campos: no es una decisión comercial sobre esas oportunidades.
  - Un campo sensible no puede ser obligatorio, porque quien no lo ve no podría completarlo.
  - Al eliminar un campo personalizado se quitan sus exigencias.
  - La importación informa el error en la fila (`R16`); no omite la regla.
- Formularios:
  - Sólo ordenan y agrupan el panel de atributos. No ocultan ningún campo: un campo personalizado nuevo, o uno que no se ubicó, va al final de la última sección.
  - La creación rápida sigue la marca «creación rápida» de cada campo, más los campos que exige el estado o la etapa inicial.
  - Sin configurar, se usa la disposición que tenía cada ficha. Un tipo de oportunidad sin disposición propia usa la general.
- Vistas:
  - Una vista de equipo la publica un supervisor de ese equipo o quien tiene `settings.views.manage`, y la ven sólo los miembros activos del equipo. Una vista de la organización requiere ese permiso.
  - Sólo quien la publicó, un supervisor del equipo (en las de equipo) o quien tiene el permiso puede cambiarla o eliminarla. Los demás pueden usarla y fijarla.
  - La vista predeterminada de un rol debe ser de la organización. Si deja de serlo, deja de ser predeterminada. Se aplica sólo al entrar al listado sin filtros ni vista en la dirección.
  - Hasta 20 vistas fijadas por usuario.
  - Para elegir las predeterminadas, `settings.views.manage` también permite ver la lista de roles.
- Agrupación:
  - Hasta 100 grupos, de más a menos registros, con «sin valor» al final. Las filas de cada grupo se cargan al abrirlo.
  - Los totales de oportunidades siguen las reglas del tablero: las abiertas con la tasa de hoy y las cerradas con su importe congelado. Las que no tienen importe o tasa cuentan, pero no suman, y se indica cuántas son.
- Filtros: un grupo O tiene de 2 a 10 condiciones y no se anida.

Pendientes y deuda que quedan registrados:
- La migración `20261222010000_e8_customization` se editó después de aplicarla en la base de desarrollo (se quitó la columna `quick_create` de `form_layout`); en esa base se quitó a mano y se actualizó la suma de verificación.
- La OpenAPI incluye las rutas de E8, pero sigue sin los módulos de E4–E6.

### E9 — Ciclo de vida y renovaciones

**Objetivo.** Gestionar clientes después de la venta: servicios, vencimientos, renovaciones, expansión y salud.

**Incluye:** ContractedService, ServiceTerm, Renewal, HealthRuleSet, PartyHealthHistory; módulo *Servicios y renovaciones*; registro de servicios desde cierre ganado y desde líneas de propuesta aceptada (F08); alertas de vencimiento; iniciar renovación (oportunidad tipo renovación) o renovación directa (F09); no renovado con motivo; oportunidades de upselling/cross-selling desde la ficha; salud de cliente (reglas + manual) con explicación; regla de estado `cliente`/`ex cliente`; widgets de renovaciones en Inicio; reporte de renovaciones.
**Dependencias:** E7 (E8 deseable). `D03`, `D04`.
**Criterios:** F08 y F09 en E2E; recálculo de salud diario e inmediato ante eventos relevantes; historial de renovaciones con variación de importe.
**Riesgos:** reglas de salud percibidas como arbitrarias (`R17`; mitigación: explicación visible y override manual).
**Deja preparado:** eventos de servicio para automatizaciones y para integración con Commerce/Desk.

**Estado: terminada y aprobada (2026-12-22)**

| Parte | Estado |
|---|---|
| Modelo: servicios, períodos, renovaciones, reglas de salud e historial de salud, con RLS | Hecho. Migración `20261222020000_e9_lifecycle`, probada en contenedor. Prueba de aislamiento entre organizaciones |
| Módulo Servicios y renovaciones (`/renewals`): Próximas renovaciones (30/60/90 días y vencidas), Servicios contratados (estado, cliente, producto, responsable, búsqueda) e Historial con variación de importe | Hecho. Sin recorrido en el navegador |
| Ficha del servicio (`/renewals/services/:id`): resumen, períodos, renovaciones, auditoría; editar, dar de baja, papelera | Hecho. Sin recorrido en el navegador |
| F08: registrar servicios al ganar (diálogo de ganar) y al aceptar una propuesta que marca ganada, precargados con las líneas recurrentes; alta manual desde el listado o la ficha del cliente | Hecho. Prueba de integración del registro desde un cierre ganado, con alcance por responsable |
| Avisos de vencimiento (`renewal_due`, en la app y por correo) según los días de aviso de cada servicio | Hecho. Prueba de integración |
| F09: iniciar renovación (oportunidad de tipo renovación en el pipeline configurado) o renovación directa; ganar renueva, perder deja no renovado | Hecho. Prueba de integración: importe del período nuevo, variación y bloqueo de reapertura |
| Renovación automática informativa: registra el período siguiente, avisa al responsable y se puede deshacer marcando no renovado | Hecho. Prueba de integración |
| No renovado y baja, con motivo de lista | Hecho |
| Upselling y cross-selling desde la ficha del servicio y la pestaña Servicios del cliente | Hecho |
| Salud del cliente (`D04`): cálculo diario y ante actividades, oportunidades y servicios; explicación; ajuste manual con motivo; Configuración → Renovaciones y salud | Hecho. Prueba de integración del cálculo, el ajuste manual y el historial |
| Regla automática cliente / ex cliente | Hecho. Prueba de integración de ida y vuelta, auditada |
| Inicio: widget Renovaciones. Reportes: sección Renovaciones y salud (K39–K43) | Hecho. Sin prueba propia |
| Papelera, fusión y purga de clientes con servicios | Hecho |

Reglas aplicadas que el plan no detallaba:
- Servicios y períodos:
  - El importe recurrente es por cada cobro de la repetición. El importe del período es el recurrente por la cantidad de cobros que entran en la duración. Un pago único o un servicio sin duración usa el importe recurrente.
  - Sin duración ni fin, el servicio es indefinido y no tiene renovaciones. La renovación automática exige duración.
  - El estado `renewed` del modelo no se usa: un servicio renovado sigue activo con un período nuevo. Estados: activo, por vencer (dentro de los días de aviso), vencido (pasó el fin sin decidir), no renovado y dado de baja.
  - Un servicio no renovado sigue vigente hasta el fin del período pagado.
  - Editar el importe o el fin corrige el período en curso mientras su renovación no esté decidida.
  - Los servicios no tienen campos personalizados ni última/próxima actividad propias: la interacción se mide en el cliente.
- Renovaciones:
  - La oportunidad de renovación nace con el importe del período que vence. Al ganarla, el período nuevo toma el importe final, con la tasa congelada al cerrar (`D09`).
  - Perder la oportunidad deja el servicio no renovado con el motivo de pérdida.
  - Una oportunidad cuya renovación ya se decidió no se puede reabrir. Si se envía a la papelera, la renovación vuelve a pendiente.
  - La renovación directa usa, por defecto, la misma duración e importe.
  - Una renovación automática se deshace sólo mientras el período siguiente no esté en gestión.
- Salud y estado del cliente:
  - La salud es sólo de clientes. Si se cumplen varias reglas, gana En riesgo. El ajuste manual queda hasta volver al cálculo, y se muestra qué diría el cálculo.
  - Ex cliente: tuvo servicios, ninguno vigente y ninguna venta ganada en el plazo de Activo. Vuelve a cliente con un servicio nuevo o una venta ganada. Queda en la auditoría con la regla que lo cambió.
  - Un cliente con servicios vigentes no se puede enviar a la papelera.
  - La fusión mueve los servicios al registro que queda (y los devuelve al deshacerla); la purga de clientes borra sus servicios.
- Reportes:
  - En Inicio, gerencia ve K39 del trimestre según el inicio del año fiscal y K41. Vendedores y supervisores ven K40 y los próximos vencimientos a 30 días.
  - La tasa de churn queda fuera: no tiene ficha de indicador aprobada.
- Integración (`Deja preparado`): los cambios de servicios, renovaciones y salud se publican como eventos de dominio en el outbox (alta, cambio, baja, papelera, cambio de estado, renovado, no renovado, renovación iniciada, renovación por vencer, cambio de salud). Su uso por Commerce y Desk es una dependencia de la plataforma: no hay contrato definido para consumirlos.

Pendientes y deuda que quedan registrados:
- La migración de E9 no se aplicó en la base de desarrollo, que no estaba levantada. Sólo se probó en contenedor.
- No se probaron en el navegador los recorridos F08 y F09. El criterio pide E2E y sólo hay pruebas de integración de la API.

### E10 — Centro de comunicación

**Objetivo.** Enviar y registrar correos comerciales desde el CRM con plantillas y asociación automática.

**Incluye:** `MailProvider` comercial; redactor desde fichas y Comunicación; plantillas personales/compartidas con variables y vista previa; envío de propuestas por correo con PDF; envío programado; registro automático de enviados; registro de recibidos por respuesta rastreable y/o BCC (`D30`); asociación automática por direcciones e hilos; seguimiento de aperturas/clics opcional; rebotes y fallos; firma de correo por usuario; listado de Comunicación.
**Dependencias:** E7. `D28`, `D29`, `D30`, `D15`, `DP08`.
**Criterios:** correo enviado queda en la línea de tiempo de persona, empresa y oportunidad vinculadas; respuesta del cliente se asocia al hilo; envío respeta remitente verificado.
**Riesgos:** entregabilidad y configuración DNS por cliente (`R18`); privacidad del seguimiento (`R19`).
**Deja preparado:** acción "enviar correo con plantilla" para automatizaciones y secuencias (E11); estructura de hilos para Gmail/Outlook (E15).

**Estado: terminada y aprobada (2026-12-23)**

| Parte | Estado |
|---|---|
| Modelo: hilos, vínculos del hilo, mensajes, adjuntos, eventos de seguimiento, plantillas y direcciones de entrada, con RLS | Hecho. Migración `20261222030000_e10_communication`, probada en contenedor. Prueba de aislamiento entre organizaciones |
| `MailProvider` comercial (`D29`): proveedor e identidad del remitente como interfaces; SMTP en desarrollo. Sale desde la dirección del CRM con el nombre de quien escribe ("Ana · Organización") y responde a la dirección del hilo | Hecho. Prueba de integración de los encabezados |
| Redactor desde las fichas de cliente, lead, oportunidad y propuesta, y desde Comunicación: contactos sugeridos, CC y CCO, plantilla, firma, documentos de los registros, seguimiento, envío programado y tarea si no responden | Hecho. Sin recorrido en el navegador |
| Plantillas personales, de equipo y de la organización, con variables de un catálogo cerrado y vista previa con un registro | Hecho. Sin prueba propia |
| Propuesta por correo: registra el envío de la versión y adjunta su PDF | Hecho. Sin prueba propia; la prueba de propuestas pasa después del cambio en el registro del envío |
| Envío programado, cancelación y barrido de envíos pendientes cada minuto | Hecho. Sin prueba propia |
| Registro automático de lo enviado en la línea de tiempo de persona, empresa y oportunidad | Hecho. Prueba de integración |
| Recibidos por la dirección de respuesta del hilo y por la dirección BCC personal (`D30`), por un endpoint MIME genérico | Hecho. Prueba de integración: la respuesta se asocia al hilo, se descarta repetida, el HTML llega saneado y el responsable recibe el aviso |
| Asociación automática por direcciones (contactos y leads) y por hilo (dirección del hilo, o `In-Reply-To`/`References` para lo que llega por BCC) | Hecho. Prueba de integración de la respuesta por la dirección del hilo. Sin prueba de lo que llega por BCC |
| Seguimiento de aperturas y clics (`D15`): habilitación de la organización con aviso de precisión y privacidad, casilla en cada correo, píxel y enlaces firmados | Hecho. Sin prueba propia |
| Rebotes (aviso DSN) y fallos tras los reintentos: estado del mensaje, actividad retirada y aviso al remitente | Hecho. Prueba de integración del rebote y de direcciones falsas o alteradas |
| Firma por usuario y dirección BCC en Preferencias; Configuración → Comunicación | Hecho. Sin recorrido en el navegador |
| Comunicación (`/communication`): correos con filtros (míos, enviados, con respuesta, sin vincular) y búsqueda; panel del hilo con estados, aperturas y clics, adjuntos, cambiar registros, cancelar programado y responder; pestaña Plantillas | Hecho. Sin recorrido en el navegador |
| Avisos `email_received` (agrupados por hilo) y `email_failed`, en la app y por correo. La actividad del correo enlaza al hilo | Hecho |

Reglas aplicadas que el plan no detallaba:
- Envío:
  - Las respuestas llegan a la dirección del CRM, no al buzón de quien escribió. Por eso cada respuesta avisa al responsable del hilo.
  - Una propuesta por correo sale en el momento: no se puede programar. Queda registrada como enviada aunque el correo falle después; el fallo se avisa.
  - Hasta 20 destinatarios por campo, 10 adjuntos y 20 MB en total. Sólo se adjuntan documentos de los registros vinculados que pasaron el análisis antivirus. Si un adjunto o el PDF todavía no están listos, el envío espera hasta 15 minutos y después falla.
  - Programar admite de 1 minuto a 90 días. Sólo quien programó puede cancelar; si era el único mensaje, el hilo desaparece.
  - No se puede enviar a direcciones del CRM.
- Registro y vínculos:
  - El vínculo es del hilo: un mensaje nuevo y un cambio de registros alcanzan a todo el hilo. Una oportunidad suma su cliente, y una persona suma su empresa principal (o la única).
  - Cada mensaje enviado o recibido de un hilo vinculado es una actividad de tipo correo completada. Un hilo sin registros no crea actividades ni aparece en ninguna línea de tiempo; se ve en Comunicación con el filtro Sin vincular.
  - Lo que llega por BCC desde la dirección de quien es dueño de la dirección BCC se registra como enviado; lo demás, como recibido.
  - Se guardan hasta 10 adjuntos recibidos de hasta 10 MB cada uno, de los tipos permitidos, y pasan por el análisis antivirus antes de descargarse.
- Seguridad y privacidad:
  - El HTML recibido se sanea en la API y se muestra en un marco aislado, sin scripts y sin cargar imágenes remotas.
  - Las direcciones de respuesta y BCC son tokens aleatorios; la de rebotes va firmada. Los enlaces seguidos llevan firma: sin firma válida no hay redirección.
  - El seguimiento sólo cuenta si la organización lo tiene habilitado y el correo lo pidió. Quien abre o hace clic no se identifica más allá del mensaje.
- Plantillas: las compartidas (equipo u organización) las crea y edita quien tiene el permiso nuevo `settings.communication.manage`. Una variable sin dato queda vacía y se avisa; una que no existe queda como texto. El editor no inserta en el cursor: las variables se copian desde un menú.

Dependencias que quedan registradas:
- `D28`: proveedor de correo de la plataforma. De él dependen el formato real del correo entrante (hoy un endpoint genérico con el MIME completo y un secreto compartido), el estado "entregado" y los rebotes por webhook, y el identificador del mensaje en el proveedor.
- `D29`: enviar desde el dominio verificado de la organización depende de la verificación de dominios de la plataforma. Queda detrás de la interfaz de identidad del remitente.
- El envío es "al menos una vez": si el proceso cae entre la entrega al proveedor y el registro del envío, el reintento puede duplicar el correo. El bloqueo temporal por mensaje evita los dobles entre el barrido y los reintentos, no ese caso.

Deja preparado:
- E11: el envío acepta una plantilla y el servicio de plantillas resuelve sus variables para un registro. La acción de automatización se arma sobre ambos; hoy el envío necesita un usuario que lo firme.
- E15: los hilos guardan `Message-ID`, `In-Reply-To` y los vínculos a nivel de hilo; el origen `gmail` y `outlook` queda para esa etapa.

Pendientes y deuda que quedan registrados:
- La migración de E10 no se aplicó en la base de desarrollo, que no estaba levantada. Sólo se probó en contenedor.
- No hubo recorrido en el navegador ni E2E. Sin prueba propia: plantillas, envío programado, seguimiento y propuesta por correo.
- Los adjuntos recibidos se suben al almacenamiento dentro de la transacción: si esta se revierte, el objeto queda huérfano.

### E11 — Automatizaciones comerciales

**Objetivo.** Automatizar tareas repetitivas del proceso comercial dentro del CRM.

**Incluye:** motor de reglas (disparadores por evento, cambio de campo, fecha relativa, programación), condiciones Y/O, acciones del catálogo cerrado, versionado, prueba con registro, salvaguardas (profundidad, límites, ciclos), historial de ejecuciones y errores, pausa/activación/edición; plantillas de reglas; **secuencias de seguimiento** con condiciones de salida; **asignación automática de leads** (round-robin/ponderado, por condiciones); seguimientos automáticos por vencimiento configurables (amplía E3).
**Dependencias:** E8 (validaciones), E9 (eventos de servicios), E10 (acción de correo).
**Criterios:** F11 en E2E; ejecución idempotente ante reintentos; una regla en ciclo se detiene por profundidad y queda en "con errores"; asignación round-robin equitativa en concurrencia (prueba con 100 leads simultáneos).
**Riesgos:** efectos masivos no deseados (`R20`); solapamiento con Flow (`R05`).
**Deja preparado:** catálogo de disparadores/acciones exponible a Flow (E17) y base para automatizaciones inteligentes (E18).

**Estado: terminada y aprobada (2026-12-23)**

| Parte | Estado |
|---|---|
| Modelo: reglas, versiones, ejecuciones, pasos de ejecución, secuencias, pasos, inscripciones y grupos de reparto, con RLS | Hecho. Migración `20261223010000_e11_automations`, probada en contenedor |
| Disparadores por evento (alta, cambio, cambio de responsable, de estado o de etapa, actividad vencida, propuesta enviada, aceptada o rechazada), por cambio de campo, por fecha relativa y por programación diaria o semanal. Entidades: leads, clientes, oportunidades y servicios | Hecho. Prueba de integración de los disparadores por evento y por cambio de campo. Sin prueba de fecha relativa ni de programación |
| Condiciones Y/O con el mismo filtro de los listados | Hecho. Sin prueba propia |
| Catálogo cerrado de acciones: crear tarea, asignar responsable (persona, grupo o responsable del cliente), cambiar un campo, agregar o quitar etiqueta, avisar, enviar correo con plantilla, inscribir o retirar de una secuencia, iniciar renovación. Cada acción puede tener demora | Hecho. Prueba de integración de crear tarea, asignar por grupo y etiquetas. Sin prueba de cambiar campo, avisar, correo y renovación por el motor |
| Versionado: cada cambio de contenido guarda una versión nueva; cada ejecución queda atada a su versión | Hecho |
| Prueba con un registro: qué condiciones cumple y qué haría cada acción, sin ejecutar nada | Hecho. Sin prueba propia |
| Salvaguardas: profundidad 3, 10 ejecuciones por registro, regla y día, 500 acciones por minuto por organización, "con errores" tras 5 fallos seguidos, ciclos directos rechazados al guardar, hasta 5000 registros al aplicar a existentes | Hecho. Prueba de integración del ciclo entre dos reglas: se corta por profundidad y la regla queda con errores y avisa. Sin prueba de los demás límites |
| Idempotencia: una ejecución por versión, disparo y registro; los pasos se toman con bloqueo | Hecho. Prueba de integración: evento entregado dos veces y ejecución y paso repetidos en paralelo dan una sola tarea |
| Historial de ejecuciones con sus pasos y errores, y reintento de los pasos fallidos | Hecho. Sin prueba del reintento |
| Activar (con impacto y opción de aplicar a los existentes), pausar, editar y eliminar | Hecho. Sin recorrido en el navegador |
| Plantillas de reglas: seguimiento tras enviar propuesta, reparto de leads nuevos, aviso de actividad vencida, recordatorio de cierre, inicio de renovación | Hecho |
| Secuencias para leads, personas y oportunidades: pasos de tarea, correo o aviso con espera en días corridos o hábiles, ventana de envío, salida por respuesta, cambio de etapa o conversión, y salida manual. Inscripción desde la ficha o por regla | Hecho. Sin prueba propia del avance ni de las salidas |
| Asignación automática de leads por grupos round-robin o ponderados, con condiciones de la regla (`D20`: sólo reciben quienes están activos en el grupo) | Hecho. Prueba de integración: 100 leads en paralelo se reparten 25 por persona entre 4 activas, y la inactiva no recibe |
| Seguimientos automáticos por vencimiento (amplía E3): disparador "actividad vencida" y plantilla de aviso | Hecho. Sin prueba propia |
| Automatizaciones (`/automations`): pestañas Reglas, Secuencias, Grupos e Historial; editor de reglas y de secuencias; secuencias del registro en las fichas; pestaña Secuencias en Comunicación; la línea de tiempo muestra qué automatización hizo cada cambio | Hecho. Sin recorrido en el navegador |
| Avisos `automation_errored` (regla con errores o pausada por el sistema) y `automation_notice` (acción "avisar") | Hecho. Prueba de integración del aviso por profundidad |

Reglas aplicadas que el plan no detallaba:
- Autoridad:
  - La regla actúa con los permisos de su responsable, que es quien la guardó o la activó por última vez. Se validan al guardar y antes de cada ejecución: si los perdió, la regla se pausa y se le avisa. Los registros fuera de su alcance se saltean.
  - Las secuencias actúan con los permisos de su responsable. Los correos automáticos, de reglas y de secuencias, salen en nombre del responsable del registro y no se envían a direcciones dadas de baja; sin dirección válida el paso se saltea.
  - Inscribir a mano pide poder editar el registro.
- Ejecución:
  - Las acciones pasan por los mismos servicios que usa la interfaz: validaciones, auditoría, eventos y línea de tiempo son los de siempre.
  - Pausar una regla saltea los pasos con demora que tenía pendientes. Si el límite de 500 acciones por minuto se alcanza, el paso se posterga un minuto.
  - Un error en un paso de una secuencia retira la inscripción con motivo "error".
  - Los campos sensibles no se pueden usar en disparadores, condiciones ni acciones.
  - Cambiar etiquetas de leads y oportunidades ahora publica el evento de cambio, como ya hacían los clientes; sin eso el disparador por etiquetas no funcionaba.
- La prueba de 100 leads crea y procesa los leads con 10 en paralelo, no 100 a la vez: el límite es el pool de conexiones de la prueba, no el reparto, que bloquea el grupo en cada asignación.

Dependencias que quedan registradas:
- `DP11` / Flow (E17): el catálogo de disparadores y acciones está en los contratos (`TRIGGERS_BY_ENTITY`, `ACTIONS_BY_ENTITY`). Cómo lo consume Flow depende de un contrato de la plataforma que no existe todavía.
- Días hábiles: son de lunes a viernes. No hay calendario de feriados en la plataforma ni en el CRM.

Deja preparado:
- E17: catálogo cerrado de disparadores y acciones por entidad, con esquemas zod.
- E18: el motor, la prueba con registro y el historial sirven de base para automatizaciones inteligentes.

Pendientes y deuda que quedan registrados:
- La migración de E11 no se aplicó en la base de desarrollo, que no estaba levantada. Sólo se probó en contenedor.
- No hubo recorrido en el navegador ni E2E de F11. Sin prueba propia: secuencias, disparadores por fecha y programación, reintento, y las acciones de correo, cambio de campo, aviso y renovación por el motor.
- `automation_run` no está particionada; el modelo lo preveía. Queda para cuando el volumen lo pida.

### E12 — Objetivos, pronóstico y reportes avanzados

**Objetivo.** Gestión del rendimiento: metas, proyecciones y análisis comparativo.

**Incluye:** Goal y GoalProgressSnapshot (individuales y de equipo, por período, recurrentes); pantalla de Objetivos y widgets; pronóstico completo (snapshots, ajustes del supervisor si `D10` lo aprueba, comparación con objetivo); evolución histórica y comparativas por período; tiempos de conversión detallados; reportes guardados con constructor acotado y biblioteca; widgets configurables en Inicio y tableros por defecto por rol definidos por administradores.
**Dependencias:** E7, E9 (métricas de renovación). `D10`, `D11`.
**Criterios:** avance de objetivo coincide con el listado de oportunidades que lo componen; snapshots permiten ver el pipeline de cualquier día pasado desde E7.
**Riesgos:** expectativas de BI general (`R21`; el constructor es acotado por diseño).

**Estado: terminada (2026-12-23) y aprobada (2026-12-28)**

| Parte | Estado |
|---|---|
| Modelo: `Goal`, `GoalProgressSnapshot`, `ForecastSnapshot`, `ForecastAdjustment` y `SavedReport`; `DashboardLayout` admite disposición por rol. Todo con RLS | Hecho. Migración `20261223020000_e12_goals_reports`, probada en contenedor |
| Objetivos individuales y de equipo por mes, trimestre fiscal, año calendario o período propio (hasta 366 días), sobre K04, K05, K10, K22, K26 y K43, con filtros por pipeline, tipo de oportunidad o tipo de actividad según la métrica. Recurrentes: al terminar el período se crea el siguiente | Hecho. Sin prueba de la recurrencia |
| Avance (K36), esperado lineal (K37), estado "en camino" desde el 90 % de lo esperado y proyección (K38: K17 para importe ganado, ritmo lineal para cantidades) (`V09`) | Hecho |
| Atribución de los objetivos de equipo configurable por objetivo: por equipo del registro o sumando a los miembros actuales (`V08`) | Hecho. Prueba de integración (criterio de E12): en las tres atribuciones, el avance es la suma de las oportunidades que lo componen, y el listado al que lleva la cifra trae las mismas |
| Pantalla de Objetivos (`/reports/goals`) con detalle: evolución diaria, aporte de cada miembro, oportunidades que suman. Widget de Objetivos en Inicio | Hecho. Sin recorrido en el navegador |
| Pronóstico completo: foto diaria por mes y trimestre (ganado, comprometido, ponderado y pipeline), períodos pasados desde esa foto, columna de meta y brecha, evolución del período en curso | Hecho. Prueba de integración: la foto del día guarda lo mismo que el cálculo en vivo (ganado del mes, y avance de los tres objetivos) |
| Ajuste del supervisor (`D10`): columna aparte por período y persona o equipo, con comentario obligatorio e historial; nunca reemplaza lo calculado. Permiso especial `forecast.adjust` | Hecho. Sin prueba propia |
| Evolución histórica y comparativas por período | Hecho con lo de E7 (comparación con el período anterior o el mismo del año anterior, y stock en fechas pasadas desde la foto de pipeline). El constructor agrega series por semana o mes |
| Tiempos de conversión detallados: sección "Tiempos de conversión" con K09, K23 y K24 por responsable, equipo, fuente y pipeline (según admita cada uno), con mediana, promedio, cantidad y evolución mensual; K14 por etapa con promedio | Hecho. Sin prueba propia |
| Constructor acotado y biblioteca (`/reports/library`): indicador del catálogo K, hasta 2 agrupaciones que el indicador admita, filtros y gráfico de barras, líneas o tabla. Privado, de un equipo o de toda la organización | Hecho. Sin prueba propia |
| Inicio configurable: widgets de Objetivos y de reportes fijados (hasta 6), volver al tablero predeterminado, y tablero por defecto por rol definido por quien administra vistas | Hecho. Sin prueba propia ni recorrido en el navegador |

Reglas aplicadas que el plan no detallaba:
- Objetivos:
  - Se asignan a un responsable o a un equipo, como cualquier registro, así que `goals.view` se aplica con el mismo alcance que el resto. Crear para varias personas a la vez genera un objetivo por persona, con meta común o propia.
  - Una meta en otra moneda se convierte con la tasa del primer día del período. Sin tasa, el objetivo muestra "sin dato".
  - La métrica, el período y la asignación no se editan: se crea otro objetivo. Eliminar un objetivo recurrente corta la serie.
  - Una serie recurrente no crea el período siguiente si la persona o el equipo ya no están activos.
  - Con atribución por miembros no hay enlace "Ver en el listado": el listado filtra por un solo responsable. El detalle muestra igual las oportunidades que suman.
- Pronóstico:
  - Las metas del pronóstico salen de los objetivos de importe ganado con el mismo tipo de período, el mismo inicio y los mismos filtros de pipeline y tipo.
  - El ajuste se permite sólo en períodos en curso o futuros, y se oculta cuando se filtra por pipeline o tipo de oportunidad, porque se hace sobre el total.
  - Comprometido y Pipeline de un período pasado salen de la foto del último día del período. Antes de la primera foto, no hay dato.
- Reportes guardados:
  - No guardan período: se ven con el período de la página o de Inicio.
  - Compartir no muestra datos de más: cada persona ve las cifras de su propio alcance. Compartir con toda la organización pide `reports.view` de organización o `settings.views.manage`.
  - Quedan fuera del constructor los indicadores sin agrupación ni filtro posibles: K14, K15, K28, K34, K42, K44 y K45.
  - Hasta 100 reportes por persona.
- Inicio: se usa la disposición propia; si no hay, la del rol; si no hay, la del perfil. Un tablero de rol sólo fija reportes compartidos con toda la organización, y se le quitan los widgets que el perfil del rol no muestra.
- Las plantillas de rol suman los permisos de objetivos y `forecast.adjust` a Supervisor y Gerencia. Los roles de las organizaciones que ya existen no se actualizan solos.

Dependencias que quedan registradas:
- No hay dependencias nuevas con la plataforma central.

Deja preparado:
- E13: los objetivos y el pronóstico ya convierten a la moneda base con la tasa del día. La multimoneda completa amplía eso.
- E14: los reportes guardados y los objetivos tienen contratos zod y rutas en OpenAPI.

Pendientes y deuda que quedan registrados:
- La migración de E12 sólo se aplicó en contenedor, no en la base de desarrollo.
- No hubo recorrido en el navegador. Sin prueba propia: recurrencia, ajustes, tiempos de conversión, constructor, biblioteca, tableros por rol.
- La foto de pipeline no tiene prueba de punta a punta (viene de E7). La de E12 se probó llamándola directamente, sin pasar por la tarea programada.
- Algunos indicadores del constructor tienen el tipo (flujo, stock o en vivo) asignado sin ficha que lo confirme: K39 como flujo, y K13, K18, K20, K27, K30, K32 y K40 como en vivo. Revisarlo con [indicadores.md](indicadores.md) antes de ampliar el constructor.
- La foto de objetivos se calcula sobre toda la organización y el valor en vivo con el alcance de quien mira. Para un objetivo de equipo, quien sólo ve lo propio puede ver una evolución distinta del valor de hoy.
- En la agrupación del constructor, los registros sin valor (por ejemplo, sin fuente) cuentan en el total pero no tienen fila.
- Un reporte fijado en Inicio puede tardar hasta 60 segundos en actualizarse (caché).
- La pantalla de equipos no muestra sus objetivos.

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

**Estado: terminada y aprobada (2026-12-28)**

| Parte | Estado |
|---|---|
| Modelo: `Comment`, `Mention`, `PushSubscription` y `BaseCurrencyChange`, con RLS; columnas nuevas en `OrgSettings`, `UserPreference`, `Notification`, `NotificationDelivery`, `ActivityTemplate` y `EmailTemplate` ([modelo-datos.md](modelo-datos.md)) | Hecho. Migraciones `20261228010000_e13_collaboration_notifications_currency`, `20261228020000_e13_stage_history_rebase` y `20261228030000_e13_system_notification_read`, aplicadas en la base de desarrollo |
| Comentarios con hilo de un nivel en clientes, leads, oportunidades, propuestas, actividades y servicios. Edita quien escribió; borra quien escribió o quien puede editar el registro | Hecho. Prueba de integración |
| Menciones en comentarios, notas y actividades, con sugerencias mientras se escribe. Sólo notifican a quien tiene acceso al registro; a quien no lo tiene se le avisa al autor. Una nota privada no notifica. Editar el texto no vuelve a notificar | Hecho. Prueba de integración (criterio de E13): la mención no notifica a quien no ve el registro; sí lo hace después de que el registro pasa a ser suyo |
| Documentos restringidos con el permiso especial `files.restricted` (Admin y Gerencia en las plantillas de rol) | Hecho. Sin prueba propia |
| Pestaña Documentos en clientes, leads y oportunidades: archivos propios; en el cliente, también los de sus oportunidades visibles, los PDF de sus propuestas y los adjuntos de sus correos visibles (hasta 500) | Hecho. Sin prueba con datos reales |
| Tasas automáticas (`D09` P2): interfaz `RateProvider`, adaptadores `none` y `dev`, tarea cada hora que trae las del día una vez por organización. Una tasa manual nunca se pisa | Hecho. El proveedor real queda como dependencia |
| Política de conversión: ganadas o perdidas a la tasa del cierre o a la de hoy; sin tasa del día, la anterior o "sin dato". Por defecto, lo de P1. Se aplica en reportes, pronóstico y objetivos | Hecho. Sin prueba propia de los reportes con cada política (criterio de E13 sin verificar con datos) |
| Cambio de moneda base con asistente: muestra las fechas sin tasa y no avanza hasta que se cargan; corre en segundo plano, se audita y se permite una vez cada 30 días | Hecho. Prueba de integración: importes cerrados, historial de etapas y tasas reexpresados con la tasa de su fecha; el segundo cambio se rechaza |
| i18n: plantillas de actividad con traducción, plantillas de correo con variante por idioma (se elige por el idioma del destinatario), formato regional propio en Preferencias | Hecho. Las propuestas ya eran bilingües por versión desde E6 |
| Push web (PWA): manifiesto, service worker, suscripción por dispositivo, Web Push con VAPID detrás de `PushSender` (`DP08`) | Hecho. Sin prueba en el navegador ni envío real |
| Resúmenes diario y semanal por correo a la hora local elegida (por defecto 08:00; el semanal, los lunes), frecuencia por tipo y canal, horario silencioso, posponer desde la bandeja | Hecho. Sin prueba propia de la hora local (criterio de E13 sin verificar) |
| Alertas de actividad sospechosa a quienes tienen `audit.view`: exportaciones (5 en 60 min), borrados (50 en 10 min) y accesos denegados (10 en 10 min), umbrales configurables. Cada alerta queda en auditoría y se informa como evento de seguridad | Hecho. Sin prueba propia |
| Recorridos de ayuda de renovaciones, comunicación, automatizaciones, catálogo y notificaciones; artículo de ayuda de notificaciones | Hecho. Sin recorrido en el navegador |

Reglas aplicadas que el plan no detallaba:
- Comentarios:
  - El permiso para comentar es el de ver el registro.
  - Un comentario borrado que tiene respuestas queda como "eliminado" para no romper el hilo.
  - Se audita crear, editar y borrar.
- Menciones:
  - Hasta 20 por texto, sólo de miembros activos.
  - Quien no tiene acceso queda registrado sin notificación. Si después gana acceso, no se le avisa retroactivamente.
  - En una actividad sólo se menciona al editarla: al crearla todavía no tiene id.
- Documentos: las restricciones no se heredan. Un archivo restringido de una oportunidad sigue restringido en la pestaña del cliente.
- Monedas:
  - El cambio de moneda base borra las tasas anteriores a la primera tasa de la nueva moneda: no se pueden reexpresar.
  - Las oportunidades abiertas no se tocan: se valúan en vivo.
- Notificaciones:
  - Push sólo se ofrece si están las claves VAPID y la persona tiene al menos un dispositivo suscripto.
  - El horario silencioso posterga el correo y el push, no la bandeja.
  - Posponer admite hasta 30 días. Al vencer, la notificación vuelve a la bandeja como no leída.
  - Un resumen junta hasta 50 notificaciones no leídas que la persona todavía puede ver. Si el envío falla, se reintenta en la siguiente vuelta.
- Seguridad: los umbrales se leen con caché de 60 segundos. Quien dispara la alerta no la recibe.
- `D14` no pide aprobación de exportaciones ni marca de agua, así que no se implementaron.

Dependencias que quedan registradas:
- Proveedor real de tasas (`D09`): los gratuitos sin clave (BCE/Frankfurter) no publican ARS. Se agrega como otro adaptador de `RateProvider`.
- Push y correo comunes de la plataforma (`DP08`): mientras no existan, el CRM usa sus propias claves VAPID.

Deja preparado:
- E14: comentarios, documentos, posponer, horarios, push, política de monedas y cambio de moneda base tienen contratos zod y rutas en OpenAPI.

Pendientes y deuda que quedan registrados:
- No hubo recorrido en el navegador: editor con menciones, pestañas de comentarios y documentos, asistente de moneda base, push y recorridos.
- Sin prueba propia:
  - hora local de los resúmenes;
  - frecuencia y horario silencioso;
  - posponer;
  - envío push;
  - alertas de seguridad;
  - reportes con cada política;
  - formatos regionales.
- Si una oportunidad se cierra mientras corre un cambio de moneda base, puede quedar con la base anterior.
- En la línea de tiempo, los archivos restringidos de registros relacionados siguen ocultos aunque se tenga el permiso.
- Las traducciones de plantillas se editan para el otro idioma de la interfaz (es/en); no hay más idiomas.
- No hay plantillas de términos bilingües: `TermsTemplate` no tiene idioma.

---

## 5. Etapas de Prioridad 3 (expansión)

| Etapa | Objetivo | Dependencias clave | Preparación existente |
|---|---|---|---|
| **E14 API pública y webhooks** | Exponer `/api/v1` documentado con autenticación de clientes, límites por plan, webhooks firmados. | `D24`, `DP04` | Contratos Zod/OpenAPI, outbox, idempotencia. |
| **E15 Gmail y Outlook** | Sincronización bidireccional de correos (y calendario si `D19`), envío desde la cuenta del usuario. | E10, E14, verificación de apps OAuth con Google/Microsoft | Modelo de hilos, asociación automática, `MailboxConnection`. |
| **E16 WhatsApp Business** | Registro y envío de mensajes vía API oficial asociados a contactos. | Proveedor/BSP (`D35`), plantillas aprobadas por Meta | Patrón de comunicación y vínculos tipados. |
| **E17 Integraciones del ecosistema** | Vinculación por identidad global (`IdentityLink`) y políticas de compartición; Commerce (creación dirigida, resumen de compras), Projects (ganada → proyecto), Desk (tickets en ficha, señales de salud), Flow (eventos y acciones). **Clinic: sin integración por defecto.** Ver [integracion-plataforma.md §5](integracion-plataforma.md#5-identidad-global-y-propiedad-de-clientes-entre-productos-d06dp11). | `D06`/`DP11` (aprobado), `DP15`–`DP18`, `D41` | Adaptadores `Null*` reemplazables, `ExternalReference`, eventos de dominio, webhooks. |
| **E18 Automatizaciones inteligentes** | Próxima acción sugerida, prioridad de leads y riesgo de oportunidades, con reglas y estadísticas propias de cada organización. La redacción asistida queda fuera (`D36`). | E11, datos históricos suficientes, `D36` | Historial de etapas, actividades, auditoría. |
| **E19 Evaluación de app nativa** | Preparar la decisión: criterios con fichas exactas (U01–U06), medición agregada del uso móvil de la PWA, reporte y lectura sin conexión (`D17`). La decisión se toma con uso real (`D43`). | Uso real en producción para decidir | PWA y API completas. |

### E14 — API pública y webhooks

**Objetivo.** Exponer `/api/v1` documentado con autenticación de clientes, límites por plan y webhooks firmados.
**Dependencias:** `D24` (aprobada el 2026-12-28), `DP04`; contrato C11 de la plataforma ([integracion-plataforma.md](integracion-plataforma.md#c11--clientes-de-api-del-crm-d24)).

**Estado: terminada y aprobada (2026-12-29)**

| Parte | Estado |
|---|---|
| Modelo: `ApiClient`, `WebhookSubscription` y `WebhookDelivery` con RLS; estado `integration` en `Member` ([modelo-datos.md](modelo-datos.md)) | Hecho. Migración `20261228040000_e14_public_api_webhooks`, aplicada en la base de desarrollo |
| Autenticación: la plataforma emite tokens Client Credentials (C11) y el CRM los valida con el mismo JWKS. Cada cliente es una cuenta técnica de la organización, con un rol del CRM y alcances de lectura o escritura por módulo. En auditoría figura como integración | Hecho. Prueba de integración: un cliente no entra a otra organización, ni revocado, ni sin `crm.api` en el plan. Prueba manual con un token de dev-platform |
| Alcances: clientes, leads, oportunidades, propuestas, actividades, servicios y catálogo. Una consulta por `POST …/query` cuenta como lectura. Nada de configuración, administración, perfil, exportación ni importación | Hecho. Prueba de integración de la matriz |
| Límites por plan: `crm.api` y `crm.webhooks` habilitan cada parte; cuota diaria `crm.api_requests_day` por organización; ráfaga fija de 120 pedidos por minuto por cliente. Al pasarse: `429` con `RateLimit-*` y `Retry-After` | Hecho. Prueba de integración de la cuota y la ráfaga |
| `Idempotency-Key` en todo `POST` (regla de [arquitectura.md §10](arquitectura.md#10-api-y-contratos)), guardada 24 h | Hecho. Sin prueba propia |
| Webhooks firmados (`Veltrix-Signature: t=…,v1=HMAC-SHA256`): el cuerpo lleva tipo, id del registro, fecha, versión y nombres de campos cambiados, sin valores. Sólo llegan eventos de registros que el rol del cliente ve | Hecho. Prueba de integración: visibilidad por rol y por alcance, sin duplicados, nada sin `crm.webhooks` |
| Entregas: reintentos, registro de entregas, reenvío manual, ping y rotación del secreto. Se desactiva tras 20 fallas seguidas y avisa a quien lo creó | Hecho. Sin prueba propia de los reintentos ni de la desactivación |
| Protección de las URL: sólo `https`, sin credenciales ni direcciones internas. La IP se valida al conectar, sin redirecciones | Hecho. Prueba de integración de las direcciones y las URL |
| Pantalla Configuración → Integraciones (permiso `settings.integrations.manage`, sólo Admin): clientes, webhooks, entregas | Hecho. Sin recorrido en el navegador |
| OpenAPI 3.1 en `/api/v1/openapi.json`: esquema `apiClient` (Client Credentials), `Idempotency-Key`, `429` y el webhook `crmEvent` | Hecho. Verificado al levantar la API |
| dev-platform: endpoint de tokens, alta y baja de clientes en la consola; el plan `scale` incluye `crm.api`, `crm.webhooks` y 10 000 pedidos por día | Hecho |

Reglas aplicadas que el plan no detallaba:
- Clientes:
  - Hasta 25 clientes activos y 25 webhooks por organización.
  - El rol del cliente no puede tener más permisos que el de quien lo crea.
  - El cliente puede ser dueño de los registros que crea.
  - Revocar un cliente pausa sus webhooks. Un cambio o una revocación tarda hasta 30 s en verse en todos los procesos.
  - Los `scope` del token se ignoran hasta que C11 los defina.
- Rutas para cualquier miembro: sólo se abren a clientes las de lectura de listas, directorio y formularios. Los comentarios no se abren.
- Webhooks:
  - Hasta 8 intentos (1 min, 5 min, 30 min, 2 h, 6 h, 12 h y 24 h). El ping no se reintenta.
  - Tiempo de espera de 10 s. Se leen hasta 1 KB de la respuesta.
  - Las entregas se guardan 30 días.
  - La eliminación de un registro sólo llega a clientes cuyo rol ve todo el módulo: el registro ya no se puede consultar para comprobar el acceso.
  - El secreto se muestra una sola vez y se guarda cifrado (`INTEGRATIONS_ENCRYPTION_KEY`).
- En producción, el arranque falla con la clave de cifrado de desarrollo o con `WEBHOOK_ALLOW_PRIVATE_URLS`.

Dependencias que quedan registradas:
- C11 (registro de clientes, significado de `scope`, evento de revocación, rotación de secretos y URL de tokens). Mientras no exista, se usa dev-platform.

Deja preparado:
- E15–E17: los webhooks y la cuenta técnica sirven para conectores. La idempotencia ya cubre los reintentos de sistemas externos.

Pendientes y deuda que quedan registrados:
- No hubo recorrido en el navegador de la pantalla de Integraciones.
- No se probó punta a punta: dar de alta un cliente en el CRM, pedirle un token a dev-platform y llamar a la API con ese cliente. Sí se probó que el token se verifica y se reconoce como cliente.
- Sin prueba propia:
  - idempotencia;
  - reintentos;
  - desactivación por fallas y aviso;
  - entrega real a una URL;
  - encabezados de límite.
- La cuota diaria se cuenta por día UTC, no en la zona de la organización.
- No hay pantalla de uso histórico de la API: sólo los pedidos de hoy.

### E15 — Gmail y Outlook

**Objetivo.** Sincronizar los correos del buzón de cada persona con el CRM y enviar desde su cuenta.
**Dependencias:** E10, E14; verificación de las apps OAuth con Google (CASA anual, porque `gmail.readonly` es un alcance restringido) y con Microsoft. `D19` (calendario) sigue en pausa: no entra en esta etapa.

Decisiones (2026-12-29):
- **Apps OAuth:** son del CRM, y el CRM guarda los tokens cifrados. Todo queda detrás de la interfaz `MailboxAdapter`, con un adaptador de desarrollo. La verificación con Google y Microsoft es una dependencia externa, no de la plataforma.
- **Qué se registra:** sólo los mensajes con algún contacto conocido de la organización o que siguen un hilo del CRM.
  - No se registran los internos.
  - Cada persona puede excluir direcciones o dominios.
  - Al conectar se traen los últimos 30 días.
- **Envío:** con el buzón conectado, lo que se envía desde el CRM sale desde esa cuenta. Si la conexión está rota, falla y se avisa: nunca cambia de remitente sin que la persona lo sepa. Sin buzón conectado sigue el remitente del CRM (`D29`).

**Estado: terminada y aprobada (2026-12-29)**

| Parte | Estado |
|---|---|
| Modelo: `MailboxConnection` con RLS; `EmailMessage.mailbox_connection_id`; orígenes `gmail` y `outlook` ([modelo-datos.md](modelo-datos.md)) | Hecho. Migración `20261229010000_e15_mailbox`, aplicada en la base de desarrollo |
| Conexión con OAuth y PKCE desde Preferencias. El pedido sólo lo completa quien lo inició, una vez, en 10 minutos. Los tokens se guardan cifrados y nunca salen del servidor. Conectar y desconectar quedan en auditoría como seguridad | Hecho. Prueba de integración |
| Adaptadores: Gmail API (`messages.list` al conectar y `history.list` después), Microsoft Graph (`delta` de Recibidos y Enviados) y Mailpit en desarrollo | Hecho. Gmail y Graph no se probaron contra los servicios reales (no hay apps registradas). El de Mailpit se probó contra Mailpit |
| Sincronización cada 2 minutos por buzón. La decisión se toma con las cabeceras: del correo que no se registra, el cuerpo no se baja | Hecho. Prueba de integración: contactos conocidos, internos, desconocidos, excluidos y respuestas a un hilo del CRM |
| Envío desde la cuenta (MIME completo): queda en los Enviados de la persona. Al volver en la sincronización se reconoce y no se duplica, aunque el proveedor le cambie el `Message-ID` | Hecho. Prueba de integración |
| Sin buzón disponible al enviar, el mensaje falla y se avisa. Con el buzón para reconectar, el redactor lo advierte y no deja enviar. Si el proveedor rechaza los tokens, el buzón queda para reconectar y se avisa una vez (`mailbox_disconnected`) | Hecho. Prueba de integración |
| Quien deja la organización deja de sincronizar: se borra la conexión y se revocan sus tokens | Hecho. Prueba de integración |
| Plan: funcionalidad `crm.integrations.mailbox` (`DP04`, dentro de `crm.integrations.*`). Sin ella no se ofrece, no se sincroniza y se envía con el remitente del CRM | Hecho. dev-platform la incluye en los planes growth y scale |
| Web: tarjeta en Preferencias (conectar, estado, exclusiones, desconectar), página de vuelta del proveedor, remitente y aviso en el redactor, motivo de falla legible en el hilo | Hecho. Sin recorrido en el navegador |
| OpenAPI: rutas de `/communication/me/mailbox` | Hecho. Verificado al levantar la API |

Reglas aplicadas que el plan no detallaba:
- Registro:
  - Un mensaje que incluye una dirección excluida no se registra, aunque también tenga contactos conocidos.
  - Si el mismo correo llega a dos buzones de la organización, se registra una vez (por `Message-ID`).
  - Lo sincronizado no genera el aviso "correo recibido": ya está en el buzón de la persona.
  - El hilo nuevo es de la dueña del buzón; una respuesta a un hilo existente se suma a ese hilo. El alcance de `communication.view` se aplica igual que en E10.
- Hasta 5 páginas por vuelta. Si quedan más, sigue otra vuelta enseguida. Si la posición incremental vence, se recorre de nuevo desde la última sincronización.
- Se omiten los mensajes de más de 30 MB, los borradores, el spam y la papelera.
- Con el buzón conectado no se usa la dirección de respuesta rastreable: las respuestas llegan al buzón y se sincronizan.
- Reconectar la misma cuenta conserva la posición. Otra cuenta empieza de nuevo y revoca la anterior.
- Permiso: conectar requiere `communication.send`.

Dependencias que quedan registradas:
- Registrar las apps OAuth del CRM en Google Cloud y en Microsoft Entra, y pasar la verificación de Google (CASA) y la de editor de Microsoft. Hasta entonces, sólo funciona en desarrollo (Mailpit) o con cuentas de prueba.

Deja preparado:
- E16: el patrón de buzón por persona (adaptador, tokens cifrados, sincronización por cabeceras) sirve para otros canales.

Pendientes y deuda que quedan registrados:
- No hubo recorrido en el navegador ni prueba con cuentas reales de Google o Microsoft.
- Graph no informa `In-Reply-To` en la consulta incremental: una respuesta de alguien desconocido a un hilo del CRM no se registra en Outlook. En Gmail sí.
- Los rebotes de lo enviado desde la cuenta llegan al buzón de la persona y no se registran como rebote.
- Si Graph cambia el `Message-ID` de un envío a un destinatario que no es contacto, las respuestas abren un hilo nuevo.
- No hay sincronización por notificaciones (Pub/Sub de Gmail, suscripciones de Graph): se consulta cada 2 minutos.
- No hay pantalla para que un administrador vea o desconecte los buzones de otros.

### E16 — WhatsApp Business

**Objetivo.** Recibir y enviar mensajes de WhatsApp con la API oficial, asociados a clientes, leads y oportunidades.
**Dependencias:** E10, E14; cuenta de WhatsApp Business en Meta, verificación del negocio, registro de cada número y aprobación de las plantillas en Meta. `D35` decide el proveedor.

Decisiones (2026-12-29, `D35`):
- **Proveedor:** Cloud API de Meta, sin BSP. Queda detrás de un cliente propio (`WhatsAppCloudApi`), y dev-platform simula la API en desarrollo.
- **Números:** son de la organización y los configura un administrador. Cada conversación queda a cargo del responsable del contacto o de quien la inició.
- **Desconocidos:** un teléfono que no coincide con nadie queda "Sin vincular", sin responsable. Sólo lo ve quien tiene `communication.view` con alcance de organización, y desde ahí se vincula o se crea un lead.
- **Consentimiento:** dentro de las 24 h desde el último mensaje del contacto se escribe libre. Fuera de ese plazo sólo se puede usar una plantilla aprobada, y antes hay que registrar el consentimiento (cómo se dio, cuándo y quién, auditado). "BAJA" (o una baja manual) lo impide.

**Estado: terminada y aprobada (2026-12-30)**

| Parte | Estado |
|---|---|
| Modelo: `WhatsAppNumber`, `WhatsAppTemplate`, `WhatsAppConversation`, `WhatsAppConversationLink`, `WhatsAppMessage` y `WhatsAppConsent`, con RLS ([modelo-datos.md](modelo-datos.md)) | Hecho. Migración `20261229020000_e16_whatsapp`, aplicada en la base de desarrollo |
| Webhook público `integrations/whatsapp/webhook`: verificación de la URL (GET) y mensajes y estados firmados con el secreto de la app (`X-Hub-Signature-256` sobre el cuerpo crudo). Se encola una vez por cuerpo | Hecho. Prueba de integración (firma) y prueba con el simulador |
| La organización se resuelve por el `phone_number_id`, con una función `SECURITY DEFINER`. Todo lo demás corre dentro de esa organización (RLS) | Hecho. Prueba de integración: el mismo teléfono a dos organizaciones queda en cada una |
| Recepción: texto, botones, ubicación; imágenes y documentos se guardan como archivos y pasan por el antivirus (`D23`). No se duplica un mensaje repetido por Meta | Hecho. Prueba de integración (texto y duplicados). La bajada de archivos no tiene prueba |
| Vinculación por teléfono exacto (E.164) con clientes y leads, ampliada como en correo (persona → empresa) | Hecho. Prueba de integración: un número parecido no se vincula |
| Envío de texto dentro de las 24 h y de plantillas aprobadas, con la cantidad de datos que pide cada una. Sale por la cola `whatsapp` con reintentos. Los rechazos de Meta no se reintentan | Hecho. Prueba de integración |
| Estados enviado → entregado → leído, que no retroceden; las fallas guardan el motivo | Hecho. Prueba de integración |
| Consentimiento: registrar y dar de baja desde la conversación; "BAJA" y equivalentes lo revocan solos. Todo queda en auditoría | Hecho. Prueba de integración |
| Aviso `whatsapp_received` a quien tiene la conversación (agrupado por conversación) | Hecho. Prueba de integración |
| Configuración → Comunicación: números (alta verificada con Meta, token cifrado, activar o desactivar), URL del webhook y sincronización de plantillas | Hecho. Sin recorrido en el navegador |
| Web: pestaña WhatsApp en Comunicación (filtros, "Sin vincular", búsqueda), conversación con burbujas, redactor según la ventana, plantillas con vista previa, consentimiento, vínculos y "Crear lead"; pestaña WhatsApp en las fichas de cliente, lead y oportunidad, con "Escribir por WhatsApp" | Hecho. Sin recorrido en el navegador |
| Plan: funcionalidad `crm.integrations.whatsapp` (`DP04`, dentro de `crm.integrations.*`) | Hecho. dev-platform la incluye en los planes growth y scale |
| dev-platform: Graph simulado (número, envío con estados que llegan solos, plantillas, archivos) y formulario para simular un mensaje entrante | Hecho. Probado contra la API y el worker |
| OpenAPI: rutas de `/whatsapp` y `/settings/whatsapp` | Hecho. Verificado al levantar la API |

Reglas aplicadas que el plan no detallaba:
- Hasta 10 números por organización. Archivos recibidos de hasta 16 MB, de los tipos que ya admite el CRM; audio y video se registran como mensaje sin guardar el archivo.
- Palabras de baja: "baja", "stop", "unsubscribe" y "cancelar suscripcion", como mensaje completo, sin distinguir mayúsculas, acentos ni signos.
- Quien se dio de baja vuelve a poder recibir respuestas sólo si escribe después de la baja.
- Las plantillas se crean y aprueban en Meta. El CRM las copia (sólo lectura) al agregar el número y con "Sincronizar plantillas".
- Lo recibido "Sin vincular" no avisa a nadie. Quien escribe en una conversación sin responsable, o la vincula, se hace cargo (o el responsable del registro vinculado).
- Por ahora no se envían archivos: sólo texto y plantillas con datos en el cuerpo.
- Los mensajes no generan actividades en la bitácora ni eventos de dominio. Se ven en la pestaña WhatsApp de cada ficha.
- Permisos: ver requiere `communication.view`; escribir, vincular y registrar el consentimiento requieren `communication.send`; los números, `settings.communication.manage`.

Dependencias que quedan registradas:
- Crear la app y la cuenta de WhatsApp Business en Meta, verificar el negocio y registrar cada número. Cargar la URL del webhook y suscribirla a `messages`.
- Configurar en producción `WHATSAPP_GRAPH_URL`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` y `API_PUBLIC_URL`. Con los valores de desarrollo, la API no arranca en producción.
- Para que cada organización conecte su número sola hace falta el registro como proveedor de tecnología de Meta (Embedded Signup). Hasta entonces, los datos y el token se cargan a mano.
- Hacer aprobar las plantillas en Meta.

Pendientes y deuda que quedan registrados:
- No hubo recorrido en el navegador ni prueba con la Cloud API real.
- La conversación abierta se actualiza consultando cada 10 segundos. No hay tiempo real.
- Se muestran los últimos 200 mensajes de cada conversación.
- Un token vencido o revocado hace fallar los envíos con el motivo de Meta, pero no avisa al administrador.

### E17 — Integraciones del ecosistema

**Objetivo.** Vincular clientes con la identidad global de la plataforma y conectar el CRM con Commerce, Desk, Projects y Flow, con políticas de compartición y sin exponer Clinic.
**Dependencias:** `D06`/`DP11` (aprobados); `DP15` (identidad global), `DP18` (registro de políticas y consentimientos), `DP17`/C09 (autorización entre productos) y `D41` (políticas por par de productos). **Ninguno de esos contratos existe**: todo queda detrás de puertos con adaptadores `Dev*` (dev-platform) y `Null*` ([integracion-plataforma.md §5](integracion-plataforma.md#5-identidad-global-y-propiedad-de-clientes-entre-productos-d06dp11)).

Decisiones (2026-12-30):
- **Alcance:** la base (vínculo, políticas, proyecciones) y los cuatro productos, simulados en dev-platform.
- **Políticas:** viven en la plataforma. El CRM sólo las lee (`SharingPolicyService`) y las aplica; no tiene pantalla propia. En desarrollo se habilitan y revocan desde la consola de dev-platform.
- **Creación dirigida:** botón manual en la oportunidad ganada. Para hacerla automática se usa Flow.
- **Vinculación:** manual o por creación dirigida. Sin vinculación automática por huella.

**Estado: terminada y aprobada (2026-12-30)**

| Parte | Estado |
|---|---|
| Modelo: `IdentityLink` y `SharedProjection` con RLS; `metadata` en `ExternalReference` ([modelo-datos.md §3.14](modelo-datos.md#314-integraciones-futuras)) | Hecho. Migración `20261230010000_e17_ecosystem`, aplicada en la base de desarrollo |
| Puertos `GlobalIdentityService`, `SharingPolicyService` y `ProductGateway`, con adaptadores `Dev*` y `Null*` (`ECOSYSTEM_ADAPTER`) | Hecho |
| Vínculo del cliente: buscar candidatos, vincular y desvincular, con auditoría. Uno activo por cliente y por sujeto. La fusión de clientes pasa el vínculo al sobreviviente | Hecho. Prueba de integración del aislamiento, los duplicados y los permisos |
| Clinic: no figura en ninguna lista de productos; sus sujetos y su nombre no salen en los candidatos; un evento con origen Clinic se descarta y la base rechaza una proyección con ese origen | Hecho. Prueba de integración |
| Desk: tickets abiertos en la ficha (consulta en vivo) y señal de tickets críticos (evento `desk.support_summary.changed` → proyección) | Hecho. Prueba de integración de la señal, el orden y el borrado |
| Commerce: resumen de compras por trimestre (consulta en vivo) y creación del cliente y del pedido borrador con las líneas de la propuesta aceptada | Hecho. Prueba de integración de la creación |
| Projects: creación del proyecto desde la oportunidad ganada | Hecho. Sin prueba propia (mismo camino que Commerce) |
| Flow: `GET /flow/catalog` (disparadores = eventos de webhook; acciones = operaciones de la API pública). Flow entra como cliente de API de E14 | Hecho. Sin prueba propia |
| Eventos `subject.merged` y `sharing_policy.changed` por el mismo sobre que C08 | Hecho. Revocar la política está probado; la fusión de sujetos, no |
| Web: pestaña Ecosistema en el cliente (vínculo, soporte, compras) y tarjeta "Continuar en otros productos" en la oportunidad ganada | Hecho. Sin recorrido en el navegador |
| dev-platform: identidad global, políticas, Desk, Commerce y Projects simulados, con consola (revocar políticas, abrir tickets críticos, fusionar sujetos) | Hecho. Probado contra la API y el worker |

Reglas aplicadas que el plan no detallaba:
- Permisos nuevos: `identity.link` (además de editar el cliente; plantillas Supervisor y Gerencia), `identity.unlink` (sólo Administrador), `customers.view_linked_support` y `customers.view_linked_purchases` (Vendedor, Supervisor y Gerencia). La creación dirigida usa `opportunities.edit` sobre la oportunidad. Los roles de organizaciones ya creadas no los reciben solos: se agregan en Roles.
- Finalidades y campos que pide el CRM: `customer_handoff`, `project_handoff`, `purchase_summary` y `support_summary` (`SHARING_PURPOSES`). El origen envía sólo los campos que la política permite; como destino, el CRM vuelve a filtrar.
- La creación dirigida es idempotente por oportunidad y producto: un segundo intento da `handoff_exists`. Commerce necesita el sujeto: si el cliente no está vinculado, se crea uno y queda vinculado (`created_from`). Projects no lo necesita.
- Sin propuesta aceptada, a Commerce se envía sólo el cliente.
- Consultas en vivo: tiempo de espera de 5 s, 20 tickets y 8 trimestres como máximo; no se guardan en el CRM.
- Desvincular corta primero en la plataforma (si no responde, nada cambia) y borra las proyecciones recibidas.
- Cuando un sujeto se fusiona y el CRM ya tenía otro cliente con el sobreviviente, se corta el vínculo del absorbido; el duplicado local se resuelve con la fusión de clientes.
- En producción, `ECOSYSTEM_ADAPTER=dev` impide el arranque.

Dependencias que quedan registradas:
- `DP15`: servicio de identidad global (búsqueda de candidatos, creación, vínculos, fusiones).
- `DP18`: registro de políticas y consentimiento del titular. El simulador no modela el consentimiento.
- `DP17`/C09: autorización entre productos. dev-platform usa la API key de la plataforma.
- `D41`: campos y finalidades concretos por par de productos.
- Que Desk consulte el responsable comercial (CRM → Desk) necesita C09 para que otro producto llame al CRM. No se implementó.

Pendientes y deuda que quedan registrados:
- No hubo recorrido en el navegador.
- Sin prueba propia: Projects, catálogo de Flow, fusión de sujetos y traspaso del vínculo al fusionar clientes.
- Deshacer una fusión de clientes no devuelve el vínculo al absorbido.
- Al purgar un cliente de la papelera, el vínculo se borra en el CRM pero no se avisa a la plataforma.
- Si la plataforma no responde al actualizar el vínculo tras una fusión de clientes, queda desfasada (se registra en el log).


### E18 — Automatizaciones inteligentes

**Objetivo.** Ayudar a decidir qué hacer con cada lead y oportunidad, sin actuar por el usuario.
**Dependencias:** E11 (motor de reglas) y `D36`. No depende de la plataforma ni de servicios externos.

Decisiones (`D36`, 2026-12-30):
- **Alcance:** próxima acción sugerida, prioridad de leads y riesgo de oportunidades. La redacción asistida queda fuera. Si vuelve, se usaría Claude detrás de un adaptador, opcional por organización y sólo a pedido del usuario.
- **Método:** reglas y estadísticas de la propia organización. El motivo siempre está a la vista y ningún dato sale del CRM.
- **Acción:** el CRM sólo sugiere. Aceptar abre el alta de la actividad ya completada, y el usuario la confirma. Las reglas de E11 pueden reaccionar a `priority_changed` (leads) y `risk_flagged` (oportunidades).

**Estado: terminada y aprobada (2026-12-30)**

| Parte | Estado |
|---|---|
| Modelo: puntuación, prioridad y motivos en `Lead`; riesgo en `Opportunity`; umbrales en `OrgSettings.intelligence`; `SuggestionDismissal` con RLS ([modelo-datos.md §3.15](modelo-datos.md#315-automatizaciones-inteligentes)) | Hecho. Migración `20261230020000_e18_intelligence`, aplicada en la base de desarrollo |
| Prioridad de leads: puntuación de 0 a 100 con sus motivos. Se recalcula con cada evento del lead o de sus actividades y una vez por día | Hecho. Prueba de integración |
| Riesgo de oportunidades: cinco motivos con sus datos (días, mediana, veces, porcentaje) | Hecho. Prueba de integración del vencimiento de la fecha de cierre; los otros cuatro motivos, sin prueba propia |
| Próxima acción sugerida: hasta tres por registro; aceptar o descartar | Hecho. Prueba de integración del descarte, el aislamiento y el vencimiento |
| E11: disparadores `priority_changed` (con prioridad de destino) y `risk_flagged` | Hecho. Prueba de integración: una ejecución aunque el evento llegue repetido |
| Filtros y orden: prioridad y puntuación en leads; "En riesgo" en oportunidades | Hecho. Sin prueba propia |
| Web: prioridad en la ficha y en el listado del lead; aviso e insignia de riesgo; tarjeta "Próxima acción sugerida"; pestaña "Prioridad y riesgo" en Automatizaciones; editor de reglas | Hecho. Sin recorrido en el navegador |

Reglas aplicadas que el plan no detallaba:
- **Puntuación del lead:** parte de 40.
  - Fuente: hasta ±20 según cómo convierte frente al promedio de la organización. Requiere 20 leads cerrados en el último año y se suaviza con pocos casos.
  - Datos de contacto: +5 por email, +5 por teléfono y +5 por empresa.
  - Contacto e interacción: +10 si ya fue contactado, +10 por una interacción en los últimos 7 días, -15 sin interacción durante el umbral de días y -10 si sigue sin contactar después de 3 días.
  - Próxima actividad: +5 si tiene una programada.
  - Prioridad: alta desde 70 y baja por debajo de 40. Un lead cerrado pierde la puntuación.
- **Riesgo** (sólo en oportunidades abiertas):
  - sin interacción durante el umbral de días (14 por defecto);
  - fecha de cierre vencida;
  - más de 1,5 veces la mediana de la etapa (con al menos 10 casos en el año);
  - fecha de cierre postergada dos veces o más en 30 días;
  - importe un 20 % menor en 30 días.
- **Escritura y eventos:**
  - La puntuación y el riesgo no cuentan como edición: no cambian `updatedAt` ni `version`, no emiten `*.updated` y no quedan en el historial.
  - `lead.priority_changed` se emite sólo cuando la prioridad cambia. La primera puntuación de un lead con más de 24 h no lo emite, para no inundar E11 al ponerse en marcha.
  - `opportunity.risk_flagged` se emite sólo al pasar a estar en riesgo.
- **Próxima acción:**
  - La actividad sugerida (primer contacto y próximo paso de la etapa) sale de lo que hizo la organización cuando hay al menos 10 casos. Si no los hay, se propone un tipo fijo y no se presenta como estadística.
  - Descartar exige poder editar el registro y oculta la sugerencia para todos durante 14 días, o hasta que cambie su contexto.
- **Umbrales:** se ven con `automations.view` y se editan con `automations.manage`. Los cambios quedan en auditoría (`settings.intelligence_updated`) y disparan el recálculo de la organización. No hay permisos nuevos.

Pendientes y deuda que quedan registrados:
- No hubo recorrido en el navegador.
- La puntuación y el riesgo se calculan en el worker: la ficha los muestra recién en la siguiente consulta.
- Quien ya guardó sus columnas del listado de leads no ve "Puntuación" hasta agregarla.
- No se conserva el historial de puntuaciones. Si se quiere medir la calidad de la prioridad, hace falta un indicador definido.
- Postergaciones e importe salen de la auditoría de los últimos 30 días. Si se acorta la retención, esos motivos pierden datos.


### E19 — Evaluación de app nativa

**Objetivo.** Decidir con datos si se justifica una aplicación nativa además de la PWA.
**Dependencias:** `D43` y, para decidir, uso real en producción. No depende de la plataforma.

Decisiones (`D43`, 2026-12-30):
- **Alcance:** E19 prepara la evaluación y no la decide. Define los criterios con fichas exactas, mide el uso móvil de la PWA y arma el reporte. La decisión se toma cuando haya uso real.
- **Medición:** agregada por organización, día, tipo de dispositivo, sistema, modo y acción. No identifica personas, registros ni navegadores, y no sale del CRM.
- **Sin conexión:** E19 incluye la lectura sin conexión de `D17`, para evaluar la PWA tal como se aprobó.

**Estado: terminada y aprobada (2026-12-30)**

| Parte | Estado |
|---|---|
| Modelo: `UsageDaily` con RLS; `app_usage_report` (totales entre organizaciones, sin identificarlas) y `app_purge_usage` ([modelo-datos.md §3.16](modelo-datos.md#316-uso-de-la-pwa)) | Hecho. Migración `20261230030000_e19_usage`, aplicada en la base de desarrollo |
| Medición en la web: un "activo" por día y navegador, fichas abiertas, Mi día, altas de actividades y leads, llamadas iniciadas, páginas vistas sin conexión e instalación. Se acumula en el navegador y se envía cada minuto, al salir de la pestaña y al volver la conexión | Hecho. La suma en la base se comprobó con una prueba temporal; el envío desde el navegador, no |
| Indicadores U01–U06 ([indicadores.md §3.7](indicadores.md#37-uso-de-la-pwa-e19-d43)) y reporte `pnpm usage:report` (en texto o `--json`), con el resultado según los criterios | Hecho. Probado contra la base de desarrollo (sin datos: "Datos insuficientes") |
| Lectura sin conexión (`D17`): el service worker guarda las páginas y los datos consultados y los muestra sin conexión, con el aviso "Sin conexión"; los cambios se rechazan con un mensaje | Hecho. Prueba unitaria del service worker (borrado al cambiar de sesión, `no-store`, vencimiento). Sin recorrido en un navegador |

**Criterios propuestos** (a validar antes de decidir):
1. **Datos suficientes:** al menos 8 semanas completas con datos y 5 organizaciones con uso. Si no se cumple, el resultado es "Datos insuficientes".
2. **Relevancia:** U01 (participación móvil) de al menos 25 %. Si no se llega, se sigue con la PWA.
3. **Brecha que la PWA no cubre.** Con relevancia y alguna de estas brechas, se evalúa una app nativa para esa brecha:
   - U05 de 5 o más cada 100 días móviles. Indica necesidad de escribir sin conexión, que la PWA no ofrece (`S10`).
   - U06 de 20 o más cada 100 días. Indica que el registro automático de llamadas, que sólo es posible en Android nativo, ahorraría trabajo.
   - iOS con 40 % o más del uso móvil y U04 en iOS menor a 30 %. Indica que los avisos push no llegan porque en iOS exigen la PWA instalada.
4. Con relevancia y sin brechas, se sigue con la PWA y se mejoran los flujos móviles.

Lo que la PWA no puede hacer y una app nativa sí, para leer el reporte:
- **Push:** en iOS sólo funciona con la PWA instalada (iOS 16.4 o posterior).
- **Segundo plano:** no hay sincronización en segundo plano en iOS.
- **Escritura sin conexión:** no está implementada (`S10`).
- **Llamadas:** no hay acceso al registro de llamadas.
- **Integración con el sistema:** no hay integración con contactos ni widgets.
- **Lo que no es brecha:** ubicación, cámara para adjuntar y notificaciones en Android funcionan en la PWA.

Reglas aplicadas que el plan no detallaba:
- **Qué se guarda en el dispositivo:**
  - Se guardan las páginas visitadas (hasta 60) y las respuestas JSON de la API (hasta 400), durante 7 días como máximo.
  - Nunca se guardan respuestas `no-store` (las consultas en vivo de Desk y Commerce ahora lo declaran), archivos ni descargas, las rutas de sesión ni los contadores de uso.
  - Se borra todo al iniciar o cerrar sesión y ante un 401. Así, otra persona en el mismo navegador no ve los datos de la anterior.
- **Sin conexión:**
  - Los cambios se rechazan al intentarlos, con el mensaje "Sin conexión: el cambio no se guardó"; los formularios no se deshabilitan.
  - Una página que no se abrió antes muestra una página propia de "Sin conexión".
- **Medición:**
  - La fecha es la local del navegador. Se aceptan hasta 7 días de atraso; un lote con fechas fuera de ese rango se rechaza entero.
  - Retención: 400 días.
  - El reporte no muestra organizaciones, sólo cuántas tuvieron uso (máximo semanal).
- **Registro del service worker:** ahora se registra al abrir el CRM, no sólo al activar el push.

Dependencias que quedan registradas:
- Si la plataforma ofrece analítica central, los mismos agregados se pueden enviar ahí. No hay contrato.

Pendientes y deuda que quedan registrados:
- No hubo recorrido en un navegador, ni en móvil ni sin conexión.
- Los datos guardados en el dispositivo no se cifran; se borran al cambiar de sesión. Si una sesión expira sin que se abra el CRM, quedan hasta 7 días.
- La decisión sobre la app nativa sigue abierta: se toma con el reporte cuando haya 8 semanas de uso real.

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
