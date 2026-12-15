# Producto — Veltrix One · CRM

## 1. Visión

Veltrix One · CRM es el producto del ecosistema Veltrix One para gestionar la **relación comercial completa** de una organización: desde que aparece un interesado hasta que es cliente, renueva y compra más. No es una agenda de contactos ni un tablero de oportunidades aislado: une clientes, leads, oportunidades, propuestas, actividades, renovaciones, objetivos y reportes sobre un mismo historial comercial.

Promesa de producto: **"saber en qué está cada relación comercial y qué hay que hacer a continuación"**. Cada pantalla se evalúa contra esa promesa.

## 2. Público objetivo

- Organizaciones de servicios profesionales con procesos comerciales B2B o B2C: consultoras, agencias, estudios contables y profesionales, empresas de software y tecnología, empresas de capacitación.
- Tamaño de referencia: 25 a 100 personas (no es una restricción técnica ni comercial).
- Producto generalista y configurable; las particularidades sectoriales se resuelven con **plantillas sectoriales** (pipelines, etapas, fuentes, motivos, campos personalizados y categorías de actividad precargados), no con código específico por sector.

### 2.1. Perfiles de uso

Los perfiles determinan el Dashboard por defecto y los permisos sugeridos. No son roles fijos: los roles reales se configuran (ver [arquitectura.md §9](arquitectura.md#9-autorización-y-modelo-de-permisos)).

| Perfil | Necesidad principal | Alcance típico de visibilidad |
|---|---|---|
| Vendedor / ejecutivo comercial | Qué tengo que hacer hoy, mis oportunidades, mis clientes, registrar rápido. | Propios (y, según configuración, equipo). |
| Supervisor de equipo | Estado del pipeline del equipo, atrasos, oportunidades estancadas, rendimiento por vendedor. | Equipo(s) que supervisa. |
| Gerencia / dirección comercial | Pronóstico, resultados contra objetivos, conversión, evolución, comparativas. | Organización. |
| Administrador del CRM | Configurar pipelines, campos, permisos, plantillas, importaciones, auditoría. | Organización + configuración. |

## 3. Principios de producto

1. **Un solo historial comercial.** Toda interacción, cambio de etapa, propuesta o nota queda en la línea de tiempo del registro y de sus registros relacionados.
2. **Siempre hay una próxima acción.** Leads, oportunidades y renovaciones abiertas sin próxima actividad se señalan.
3. **Productividad antes que decoración.** Densidad útil, edición en línea, atajos de teclado y vistas guardadas. Nada de gráficos sin decisión asociada.
4. **Configurable, no programable.** Se configuran listas, etapas, campos, formularios, vistas, plantillas y reglas; no se construye un editor no-code de la aplicación.
5. **Permisos en todas partes.** Listados, búsqueda, reportes, exportaciones, notificaciones y automatizaciones respetan las mismas reglas de visibilidad.
6. **Coherencia de familia.** Identidad propia del CRM dentro del lenguaje común de Veltrix One; la plataforma central es dueña de identidad, organizaciones, suscripciones y seguridad de acceso.
7. **Sin duplicar el ecosistema.** Facturación, inventario, proyectos operativos, soporte e integraciones complejas pertenecen a otros productos.

## 4. Catálogo de módulos

Alcance aprobado, organizado por módulo. La columna **Etapa** remite a [implementacion.md](implementacion.md). Cuando un módulo se reparte entre prioridades, se detalla qué parte va en cada una.

| ID | Módulo | Prioridad | Etapas |
|---|---|---|---|
| M01 | Inicio (Dashboard) | P1 (por rol, KPIs principales) · P2 (widgets configurables avanzados) | E7, E12 |
| M02 | Clientes y contactos | P1 | E2 (base), E8 (personalización avanzada) |
| M03 | Leads | P1 | E4 |
| M04 | Oportunidades y pipelines | P1 · pronósticos avanzados P2 | E5, E12 |
| M05 | Propuestas y presupuestos | P1 | E6 |
| M06 | Catálogo comercial | P1 | E6 |
| M07 | Actividades y agenda | P1 | E3 |
| M08 | Servicios contratados y renovaciones (ciclo de vida) | P2 | E9 |
| M09 | Objetivos y rendimiento | P2 | E12 |
| M10 | Reportes | P1 (indicadores principales) · P2 (avanzados) | E7, E12 |
| M11 | Automatizaciones comerciales | P2 · inteligentes P3 | E11, E18 |
| M12 | Centro de comunicación | P2 · Gmail/Outlook/WhatsApp P3 | E10, E15, E16 |
| M13 | Notificaciones | P1 (esenciales) · P2 (push, resúmenes, frecuencia) | E3, E13 |
| M14 | Búsqueda global | P1 | E2 |
| M15 | Colaboración y documentos (notas, comentarios, menciones, adjuntos) | P1 (notas y documentos en registros) · P2 (comentarios, menciones, permisos de documentos avanzados) | E2, E13 |
| M16 | Importación y exportación | P1 (inicial) · API P3 | E7, E14 |
| M17 | Auditoría | P1 (registro desde E0, consulta en E7) | E0, E7 |
| M18 | Equipos, usuarios y permisos | P1 | E1 |
| M19 | Configuración y personalización | P1 (básica) · P2 (avanzada) | E1, E8 |
| M20 | Seguridad (integrada con plataforma) | P1 | E0, E7, E13 |
| M21 | Onboarding, datos de demostración y ayuda contextual | P1 (básico) · P2 (completo) | E7, E13 |
| M22 | Internacionalización y multimoneda | P1 (es/en, moneda por registro, tasas manuales) · P2 (completo) | E0, E13 |

### 4.1. Alcance funcional por módulo

> Fuente de verdad del alcance aprobado. No se reduce ni se rediscute; las interpretaciones necesarias están en §6.

**M02 — Clientes y contactos**
- Empresas y personas en un listado unificado (Todos, Empresas, Personas, Mis clientes).
- Una persona puede relacionarse con múltiples empresas; una empresa con múltiples contactos.
- Roles de contacto configurables (decisor, comprador, técnico, referencia, …) por relación persona–empresa.
- Jerarquías: grupos empresariales, sucursales y unidades de negocio.
- Información comercial, preferencias y condiciones (condiciones de pago, lista de precios, moneda e idioma preferidos, etc.).
- Etiquetas y campos personalizados.
- Historial comercial unificado (línea de tiempo).
- Detección y resolución (fusión) de duplicados.
- Documentos y notas internas.

**M03 — Leads**
- Entidad independiente de personas/empresas.
- Ciclo de vida configurable; estados iniciales: nuevo, pendiente de contacto, en contacto, calificado, convertido, descartado.
- Fuente de adquisición, responsable y equipo, seguimientos y actividades, motivos de descarte.
- Conversión a persona, empresa/contacto y oportunidad, **sin convertir automáticamente el registro en cliente**.
- Detección de duplicados y métricas de conversión.

**M04 — Oportunidades y pipelines**
- Múltiples pipelines por organización, con etapas y probabilidades configurables.
- Vistas tabla, Kanban y pipeline (embudo/resumen por etapa).
- Importe, moneda, responsable, equipo y fechas; motivos de pérdida; historial de cambios.
- Próximas actividades, detección de oportunidades estancadas, pronósticos.
- Filtros y vistas guardadas.

**M05 — Propuestas y presupuestos**
- Creación desde oportunidades; líneas con productos/servicios del catálogo o conceptos libres; cantidades, precios, descuentos.
- Múltiples monedas; condiciones comerciales; vencimiento.
- PDF con plantillas personalizables con la identidad de cada organización.
- Versionado e historial; aprobación interna; aceptación y rechazo; seguimiento de pendientes.
- Opción de marcar la oportunidad como ganada al aceptar una propuesta.
- Sin facturación ni contabilidad.

**M06 — Catálogo comercial**
- Productos y servicios con descripción y categorías.
- Precios en múltiples monedas; listas de precios por cliente o segmento; precios temporales (vigencia).
- Descuentos configurables; paquetes (servicios combinados).
- Conceptos personalizados directamente en propuestas.
- Sin inventario, pedidos ni transacciones (pertenecen a Commerce).

**M07 — Actividades y agenda**
- Tipos: llamada, reunión, correo, tarea. Responsable, prioridad, vencimiento.
- Calendario comercial; recordatorios y notificaciones; actividades recurrentes; asignación a otros integrantes.
- Seguimientos automáticos por vencimiento; historial cronológico por cliente; asociación a oportunidades.
- Indicadores de pendientes y atrasadas.
- Registro manual de llamadas y correos en P1; sincronización Gmail/Outlook en P3.

**M08 — Servicios contratados y renovaciones**
- Servicios contratados con fecha de inicio, vigencia y renovación.
- Alertas de vencimiento; historial de renovaciones.
- Oportunidades de upselling y cross-selling.
- Estado del cliente: activo, inactivo, en riesgo.
- Sin gestión jurídica de contratos, facturación ni ejecución operativa.

**M09 — Objetivos y rendimiento**
- Objetivos individuales y de equipo por período; resultado contra objetivo.
- Rendimiento por vendedor y equipo; pronósticos; motivos de pérdida; tiempos de conversión; evolución histórica.
- Indicadores de pipeline, conversión y actividad.

**M10 — Reportes y dashboards**
- Dashboard personalizado por rol; widgets configurables.
- Indicadores comerciales, pipeline y conversiones, rendimiento, pronósticos, actividades, objetivos, estancadas.
- Comparativas por período; filtros por equipo, vendedor y pipeline.

**M11 — Automatizaciones comerciales**
- Reglas por evento con condiciones combinables.
- Acciones: crear tareas, asignar responsables, modificar campos, notificar.
- Automatizaciones temporales (relativas a fechas); secuencias de seguimiento; asignación automática de leads.
- Historial de ejecuciones y errores; activación, pausa y edición.
- Lo complejo, externo o entre productos corresponde a Flow.

**M12 — Centro de comunicación**
- Envío de correos desde el CRM con plantillas.
- Registro automático de enviados y recibidos; asociación automática a contactos y oportunidades.
- Seguimiento de aperturas y clics cuando sea compatible.
- Futuro: Gmail, Outlook, WhatsApp Business.
- No es un cliente de correo completo ni una plataforma de mensajería.

**M13 — Notificaciones**
- Bandeja centralizada, leído/no leído, preferencias por usuario.
- Asignaciones, vencimientos, menciones, cambios relevantes, oportunidades estancadas.
- Canales: en la aplicación, push (web) y correo; resúmenes periódicos; control de duplicados y frecuencia.

**M14 a M22 — Transversales**
- Búsqueda global respetando permisos.
- Comentarios y menciones internas; notas privadas y compartidas; adjuntos y documentos con permisos.
- Importación (clientes, contactos, leads, oportunidades, actividades) con mapeo, previsualización, validación, duplicados, actualización de existentes e historial de errores. Exportaciones filtradas respetando permisos. API para integraciones futuras.
- Auditoría: altas, modificaciones, eliminaciones, valores anteriores/nuevos, cambios de responsable/equipo/permisos, acciones administrativas, eventos de seguridad, ejecuciones de automatizaciones; búsqueda, acceso restringido, registros protegidos.
- Equipos: múltiples equipos, miembros y supervisores, un responsable principal por registro, equipo opcional, transferencias, visibilidad propios/equipo/organización, permisos por rol/módulo/acción/alcance con excepciones.
- Personalización: campos personalizados por entidad, obligatorios por etapa o tipo, vistas guardadas por usuario y equipo, tablas y formularios configurables, motivos de pérdida, categorías y plantillas de actividades, opciones sectoriales.
- Multimoneda con moneda base organizacional y conversión en reportes; español e inglés desde el inicio; formatos regionales, fechas y zonas horarias.
- Onboarding guiado, datos de demostración, ayuda contextual.
- Seguridad: autenticación centralizada, 2FA, política de contraseñas, revocación remota de sesiones, dispositivos y sesiones, restricciones por IP, registro de intentos de acceso, alertas de actividad sospechosa, permisos granulares, protección de exportaciones y datos sensibles. Las capacidades de identidad son de la plataforma; el CRM las consume y aplica (ver [arquitectura.md §3](arquitectura.md#3-límites-con-la-plataforma-veltrix)).

## 5. Límites del producto

### 5.1. Lo que el CRM no hace

| Fuera de alcance | Dónde vive |
|---|---|
| Autenticación (OIDC/OAuth 2.0), directorio global de usuarios, organizaciones, suscripciones, habilitaciones y límites de planes, roles globales, facturación del SaaS | Plataforma Veltrix (decisiones aprobadas DP01–DP04, DP07) |
| Facturación, cobranzas, contabilidad | Fuera del ecosistema actual / Commerce (a validar, `D05`) |
| Inventario, pedidos, transacciones de venta | Commerce |
| Gestión jurídica de contratos | Fuera de alcance |
| Ejecución operativa de servicios, proyectos y tareas no comerciales | Projects |
| Tickets de soporte y posventa | Desk |
| Automatizaciones entre productos, integraciones externas complejas | Flow |
| Cliente de correo completo, mensajería propia | Proveedores externos (Gmail, Outlook, WhatsApp) |
| Editor no-code de la aplicación | No se construye |

### 5.2. Fronteras con otros productos (decisión aprobada D06/DP11)

- **Identidad compartida ≠ datos compartidos.** La plataforma puede ofrecer identificadores globales de personas y organizaciones y vincular entidades de distintos productos, sin ser dueña de datos de negocio. Compartir un identificador no comparte información personal ni comercial.
- El **CRM es dueño de la relación comercial**: clientes comerciales, contactos, leads, oportunidades, propuestas, actividades comerciales, servicios contratados y renovaciones.
- **Commerce** es dueño de sus clientes y de las entidades de ventas y transacciones. **Desk**, de sus solicitantes, contactos y relaciones de soporte. **Clinic**, de sus pacientes y datos asistenciales, que **nunca** se exponen automáticamente al CRM ni a otros productos.
- Las integraciones se hacen por API o eventos, con políticas de compartición explícitas (*deny by default*), nunca por acceso directo a bases de datos ([integracion-plataforma.md §5](integracion-plataforma.md#5-identidad-global-y-propiedad-de-clientes-entre-productos-d06dp11)).
- Una tarea del CRM es siempre **comercial** y está ligada a un registro comercial; la gestión de trabajo general es de Projects.

## 6. Interpretaciones de alcance

Decisiones de interpretación necesarias para que el alcance sea implementable. Las que requieren validación figuran en [decisiones-pendientes.md](decisiones-pendientes.md).

1. **"Clientes y contactos" como entidad unificada.** Empresas y personas comparten un supertipo *Registro de cliente* (`Party`) con responsable, equipo, etiquetas, estado de relación y condiciones comerciales. Permite el listado unificado, B2B y B2C con la misma lógica y vínculos simples desde oportunidades, propuestas y servicios.
2. **Estado de relación** del registro: `contacto` (sin relación comercial propia), `prospecto`, `cliente`, `ex cliente`. La conversión de un lead crea registros en `prospecto` (cumple "sin convertir automáticamente en cliente"). El paso a `cliente` ocurre por acción manual o, si la organización lo habilita, al ganar una oportunidad (`D03`).
3. **Salud del cliente** (activo / inactivo / en riesgo) aplica sólo a registros en estado `cliente`. Se calcula con reglas configurables sobre servicios vigentes, renovaciones y actividad, con posibilidad de fijarla manualmente (`D04`).
4. **Interacción, tarea y seguimiento.** Todas son *Actividades*. Una interacción es una actividad realizada (llamada, reunión, correo); una tarea es una acción pendiente; un seguimiento es una actividad futura vinculada a un registro.
5. **Pipeline dentro de Oportunidades.** No es módulo independiente; su configuración está en Configuración → Pipelines.
6. **Tipo de oportunidad**: nueva venta, renovación, upselling, cross-selling. Permite medir ventas a clientes existentes sin crear otra entidad.
7. **Aceptación de propuestas** en P1 se registra internamente (el usuario marca aceptada/rechazada con fecha y evidencia opcional). Un enlace público para que el cliente acepte en línea queda como decisión abierta (`D07`).
8. **Catálogo comercial ≠ catálogo de Commerce.** El CRM guarda lo necesario para cotizar. La sincronización (P3) sigue la regla de un producto dueño por campo ([integracion-plataforma.md §5.9](integracion-plataforma.md#59-sincronización-e-integración)).
9. **Monedas.** Cada importe guarda su moneda. Los reportes convierten a moneda base. En P1 las tasas son manuales; en P2 se completa la política de conversión y la obtención automática de tasas (`D09`).
10. **Idiomas.** La interfaz está en español e inglés desde la primera etapa (infraestructura i18n desde E0). "Internacionalización" en P2 se interpreta como completar formatos regionales avanzados, contenido configurable traducible y plantillas bilingües.

## 7. Glosario

| Término (UI) | Término técnico | Definición |
|---|---|---|
| Registro de cliente | `Party` | Supertipo de Empresa y Persona. Unidad sobre la que se mide la relación comercial. |
| Empresa | `Company` | Organización cliente o prospecto. Puede pertenecer a un grupo, ser sucursal o unidad de negocio de otra. |
| Persona | `Person` | Individuo; puede ser contacto de una o varias empresas o cliente directo (B2C). |
| Relación laboral | `PartyRelationship` (persona–empresa) | Vínculo persona–empresa con cargo, roles de contacto y vigencia. |
| Rol de contacto | `ContactRole` | Rol en la relación (decisor, comprador, técnico, referencia…), configurable. |
| Lead | `Lead` | Interesado no calificado, independiente de los registros de cliente hasta su conversión. |
| Oportunidad | `Opportunity` | Posible venta con importe, etapa, probabilidad y fecha estimada de cierre. |
| Pipeline / Etapa | `Pipeline` / `PipelineStage` | Proceso de venta configurable y sus pasos (abierta, ganada, perdida). |
| Oportunidad estancada | — | Oportunidad abierta que superó el tiempo máximo configurado para su etapa. La falta de próxima actividad es un indicador distinto ([indicadores.md](indicadores.md) K12/K13). |
| Indicador (KPI) | `K##` | Métrica con ficha funcional completa en [indicadores.md](indicadores.md); ninguna pantalla calcula métricas fuera de ese catálogo. |
| Identidad global | `GlobalSubject` / `IdentityLink` | Identificador de plataforma que indica que entidades de distintos productos representan al mismo sujeto externo; no implica compartir datos. |
| Propuesta | `Proposal` | Oferta comercial; contiene versiones. |
| Versión de propuesta | `ProposalVersion` | Contenido inmutable una vez enviada (líneas, totales, condiciones, PDF). |
| Servicio contratado | `ContractedService` | Servicio que un cliente tiene vigente, con fechas y renovación. |
| Renovación | `Renewal` | Instancia de renovación de un servicio con vencimiento, estado y oportunidad asociada. |
| Actividad | `Activity` | Llamada, reunión, correo o tarea. |
| Responsable | `owner` | Usuario principal a cargo del registro (exactamente uno). |
| Equipo | `Team` | Grupo comercial con miembros y supervisores; un registro puede asociarse opcionalmente a uno. |
| Alcance | `scope` | Nivel de visibilidad de un permiso: ninguno, propios, equipo, organización. |
| Vista guardada | `SavedView` | Combinación de filtros, columnas, orden y tipo de vista, personal, de equipo u organizacional. |
| Línea de tiempo | `TimelineEntry` | Historial unificado de eventos de un registro. |
| Pronóstico | — | Proyección de cierres por período a partir de importes, probabilidades y fechas. |
| Moneda base | — | Moneda de la organización usada para consolidar reportes. |
