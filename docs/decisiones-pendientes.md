# Decisiones, supuestos, dependencias y riesgos

Cubre el bloque G y la matriz de decisiones del proyecto. Cuando una decisión cambia de estado, se actualiza acá y en el documento dueño del tema.

## 0. Cómo leer este documento

Cada decisión pertenece a **una** de cuatro categorías:

| Categoría | Significado | Símbolo |
|---|---|---|
| **A. Aprobada** | Decidida por el responsable del producto. Se aplica sin volver a discutirla. | ✅ |
| **B. Propuesta pendiente de validación** | Existe una recomendación documentada; hay que confirmarla antes de la etapa indicada, que queda **bloqueada** hasta entonces. | 🟡 |
| **C. Se resuelve durante UX/UI** | Se decide con prototipos y pruebas dentro de la etapa indicada; no bloquea etapas anteriores. | 🎨 |
| **D. Posponible sin bloquear** | Puede esperar sin afectar el desarrollo hasta la etapa indicada; mientras tanto se usa la alternativa neutral descrita. | ⏸ |

---

## 1. Matriz de decisiones

| ID | Decisión | Cat. | Antes de | Estado / resumen |
|---|---|---|---|---|
| DP01 | Autenticación centralizada OIDC/OAuth 2.0 | A | — | ✅ Arquitectura aprobada. Contrato a validar (C01). |
| DP02 | Organizaciones administradas sólo por la plataforma, con ids globales | A | — | ✅ Contrato a validar (C02). |
| DP03 | Directorio de usuarios centralizado; preferencias y configuración por producto | A | — | ✅ Contrato a validar (C03). |
| DP04 | Suscripciones, habilitaciones, funcionalidades y límites en la plataforma | A | — | ✅ Contrato a validar (C04). |
| DP07 | Roles globales separados de los roles funcionales del producto | A | — | ✅ Detalle en C05. |
| D06 / DP11 | Identidad compartida separada de las entidades de negocio; cada producto dueño de las suyas | A | — | ✅ Modelo en [integracion-plataforma.md §5](integracion-plataforma.md#5-identidad-global-y-propiedad-de-clientes-entre-productos-d06dp11). Detalle operativo en D41. |
| D11 | Todo KPI con especificación funcional completa | A (exigencia) / B (contenido) | E7 | ✅ Exigencia aprobada. ✅ 2026-12-17: V01, V02, V04, V06 y V07. ✅ 2026-12-18: especificaciones P1 de [indicadores.md](indicadores.md) (K01–K35, K44, K45) y V03, V05, V10, V11 y V12, tal como están. ✅ 2026-12-23 (E12): V08 y V09 tal como están. Reportes guardados: sólo indicadores del catálogo, con hasta 2 agrupaciones que el indicador admita. |
| D31 | Proveedor de nube: se pospone; arquitectura portable | A (posponer) / D (elección) | Primer entorno compartido | ✅ Posponer. ⏸ Elección (ver §2.3). |
| D01 | Estilo de navegación lateral | C | Cierre de E1 | ✅ 2026-12-15: **A, integrada colapsable** ([ux-ui.md §3.2](ux-ui.md#32-navegación-lateral-d01)). |
| D02 | Paleta y tokens definitivos (claro, oscuro, automático) | C | Cierre de E1 | ✅ 2026-12-15: **índigo eléctrico** sobre neutros Grafito; [ux-ui.md §4](ux-ui.md#4-sistema-visual). |
| D16 | Variante de español en la UI | C | E1 | ✅ 2026-12-15: español neutro con tuteo. |
| D22 | Librería de calendario | C | E3 | ✅ 2026-12-16: FullCalendar 6 con los estilos propios. |
| D03 | ¿Ganar convierte al registro en `cliente`? | B | E5 | ✅ 2026-12-17: casilla en el diálogo de cierre, marcada por defecto. |
| D04 | Reglas de salud del cliente | B | E9 | ✅ 2026-12-22: la propuesta de §2.2, con umbrales configurables, override manual con motivo y explicación visible. Si cumple varias reglas, gana *en riesgo*. |
| D07 | Aceptación online de propuestas | B | E10 | ✅ 2026-12-22: sigue interna; la aceptación online pasa a P3. El envío por correo de E10 adjunta el PDF. |
| D08 | Numeración de propuestas | B | E6 | ✅ 2026-12-18: prefijo configurable + año + correlativo que vuelve a 1 cada año (`PRO-2026-0001`). |
| D09 | Política de tasas de cambio | B | E5 (P1), E13 (P2) | ✅ 2026-12-17 (P1): cerradas a la tasa del cierre; abiertas a la vigente; sin tasa del día, la anterior más reciente (V04). ✅ 2026-12-28 (P2): tasas automáticas detrás de la interfaz `RateProvider`, con tarea diaria y un adaptador de desarrollo; el proveedor real queda como dependencia (BCE/Frankfurter no publica ARS) y una tasa manual nunca se pisa. Cada organización elige dos cosas: las ganadas a la tasa del cierre o a la de hoy, y, sin tasa del día, la anterior más reciente o «sin dato». Por defecto, lo de P1. El cambio de moneda base reconvierte cada importe con la tasa de la nueva moneda en su fecha: si faltan tasas no avanza, corre en segundo plano, se audita y se permite una vez cada 30 días. |
| D10 | Modelo de pronóstico y ajustes por supervisor | B | E5 / E12 | ✅ 2026-12-17 (P1): ganado + comprometido + ponderado. ✅ 2026-12-23 (E12): ajuste de supervisión como columna «Ajustado» aparte, por período y persona o equipo, con comentario obligatorio e historial; nunca reemplaza lo calculado. |
| D12 | Retención de auditoría y notificaciones | B | E7 | ✅ 2026-12-18: auditoría 2 años, fijo; variar por plan queda como dependencia de C04. Notificaciones 90/180 días (aplicado en E3). |
| D13 | Retención de papelera y reversión de fusiones | A | E2 | ✅ 2026-12-16: 30 días. Plazo en `TRASH_RETENTION_DAYS`. |
| D14 | Protección de exportaciones | B | E7 | ✅ 2026-12-18: permisos `export` y `exports.large`, límite de filas por rol, campos sensibles sólo con su permiso, auditoría de cada exportación y evento de seguridad en las grandes. Sin aprobación ni marca de agua. |
| D15 | Privacidad, consentimiento, seguimiento de correos | B | E2 (campos), E10 | ✅ 2026-12-22 (E10): seguimiento de aperturas y clics opcional, apagado por defecto, lo activa el administrador por organización con aviso de precisión y privacidad; quien envía lo elige en cada correo. 🟡 Consentimiento: los campos siguen reservados hasta el asesoramiento legal. |
| D17 | Lectura offline en móvil | B | E3 | ✅ Sólo caché de lectura, sin escritura offline. Implementada en E19: se borra al cambiar de sesión y dura 7 días como máximo. |
| D20 | La asignación automática considera ausencias | B | E11 | ✅ 2026-12-23: **no**; sólo "activo en el grupo de reparto". |
| D21 | Deshacer importación | B | E7 | ✅ 2026-12-18: 7 días; se eliminan sólo los registros creados que nadie modificó después, y se informan los demás. |
| D23 | Antivirus de adjuntos | A | E2 | ✅ 2026-12-16: Obligatorio antes de permitir descargas; motor portable (ClamAV) detrás de una interfaz; sin antivirus sólo fuera de producción. |
| D25 | Visibilidad de registros referenciados fuera de alcance | A | E2 | ✅ 2026-12-16: Nombre como referencia, sin ficha. En duplicados se ve además quién lo tiene a cargo; en los contactos vinculados, el correo y el teléfono principales. |
| D26 | Campos sensibles en auditoría | A | E7 | ✅ 2026-12-16: Enmascarados; visibles con el permiso de campos sensibles. |
| D28 | Proveedor de correo | B | E3 (sistema) | 🟡 Interfaz `MailProvider` con SMTP estándar implementada en E3. Falta elegir el proveedor; puede ser la plataforma (DP08). |
| D29 | Remitente de correos comerciales | B | E10 | ✅ 2026-12-22: remitente del CRM con el nombre del usuario y `Reply-To` a la dirección rastreable. El dominio verificado de la organización queda detrás de una interfaz, como dependencia de D28. |
| D30 | Registro de correos recibidos antes de Gmail/Outlook | B | E10 | ✅ 2026-12-22: respuesta rastreable por envío y dirección BCC personal. La recepción entra por un punto genérico que recibe el MIME completo; el *inbound parsing* depende del proveedor (D28). |
| D32 | Unicidad de la identificación fiscal | A | E2 | ✅ 2026-12-16: Única por organización, salvo sucursales, unidades de negocio y lo que está en la papelera. |
| D33 | Modelado de precios temporales | B | E6 | ✅ 2026-12-18: por producto y lista, un precio habitual abierto y precios temporales con inicio y fin que no se superponen entre sí; en sus fechas el temporal reemplaza al habitual. |
| D42 | Impuestos en propuestas | B | E6 | ✅ 2026-12-18: propuestas sin impuestos; precios y totales netos, aclarado en las condiciones. Los impuestos llegan con la facturación (D05). |
| D34 | Actividades sin vínculo comercial | B | E3 | ✅ 2026-12-16: sólo tareas personales, visibles únicamente para su responsable y fuera de las líneas de tiempo. |
| D37 | Acceso implícito de los administradores globales al CRM | B | E1 | ✅ 2026-12-15: sin acceso a datos sin rol del CRM; pueden reasignar el administrador del CRM (auditado). |
| D38 | Aprovisionamiento y administrador inicial al habilitar el producto | B | E1 | ✅ 2026-12-15: los propietarios al momento de habilitar reciben "Administrador del CRM"; ser propietario después no lo otorga. |
| D39 | *Step-up* de autenticación para acciones sensibles | B | E7 | 🟡 Depende de C01 (`amr`/`acr` y *step-up*), que todavía no existe. En E7 queda el punto de control detrás de `IdentityProvider`, sin exigir nada hasta que el contrato exista. |
| D40 | Comportamiento al bajar de plan | B | Lanzamiento P1 | 🟡 Funcionalidad en sólo lectura, sin pérdida de datos. |
| D05 | Facturación: ¿Commerce o fuera del ecosistema? | D | E17 | ⏸ No afecta P1–P2. |
| D18 | Formularios web públicos de captura de leads | D | E13 | ⏸ P3 salvo evidencia de necesidad. |
| D19 | Sincronización de calendario | D | E15 | ⏸ 2026-12-29: no entra en E15, que sólo cubre el correo. |
| D24 | Autenticación de la API pública | D | E14 | ✅ 2026-12-28: la plataforma emite las credenciales (OAuth Client Credentials, audiencia del CRM) y el CRM sólo las valida; el contrato queda como dependencia (C11). Cada cliente es una cuenta técnica de la organización con un rol del CRM y alcances de lectura o escritura por módulo, y en la auditoría figura como integración. Límites: funcionalidades `crm.api` y `crm.webhooks`, cuota diaria `crm.api_requests_day` por organización y ráfaga de 120 pedidos por minuto por cliente. Los webhooks envían sólo tipo, id, fecha, versión y nombres de los campos cambiados, y sólo de registros que el rol del cliente ve. |
| D27 | Hash encadenado de auditoría | D | Cuando un cliente lo exija | ⏸ |
| D35 | Proveedor de WhatsApp Business | D | E16 | ✅ 2026-12-29: Cloud API de Meta, sin BSP, detrás de `WhatsAppProvider` con un simulador en dev-platform. El alta de la cuenta y la verificación del negocio y de cada número en Meta son una dependencia externa. Los números son de la organización: los configura un administrador y cada conversación queda a cargo del responsable del contacto o de quien la inició. Los mensajes de números desconocidos quedan "Sin vincular" para quienes ven la comunicación de toda la organización. Para iniciar con plantilla fuera de la ventana de 24 h hace falta el consentimiento registrado (fecha y origen, auditado); la baja ("BAJA" o marcada a mano) lo impide. |
| D36 | Alcance de las automatizaciones inteligentes | D | E18 | ✅ 2026-12-30: próxima acción sugerida, priorización de leads y detección de riesgo en oportunidades, calculadas con reglas y estadísticas propias de cada organización, siempre con el motivo visible y sin enviar datos a terceros. El CRM sólo sugiere: el usuario acepta o descarta, y las reglas de E11 pueden reaccionar. La redacción asistida queda fuera de E18; si se retoma, la preferencia es Claude detrás de un adaptador, activable por organización y sólo a pedido del usuario. |
| D41 | Políticas concretas de compartición por par de productos (campos y finalidades) | D | E17 | 🟡 2026-12-30: las políticas viven en la plataforma (`DP18`) y el CRM sólo las lee y aplica, sin pantalla propia. El CRM pide cuatro finalidades con sus campos (`SHARING_PURPOSES`); los campos definitivos por par siguen pendientes. Creación dirigida con un botón en la oportunidad ganada; vinculación manual o por creación dirigida, sin vinculación automática. Detalle en [implementacion.md, E17](implementacion.md#e17--integraciones-del-ecosistema). |
| D43 | Aplicación nativa: cómo y cuándo decidir | D | E19 | ✅ 2026-12-30: E19 prepara la evaluación y no la decide. Se definen los criterios con fichas de indicadores exactas, se mide el uso móvil de la PWA y se arma el reporte. La decisión se toma con uso real. La medición es agregada (por organización, día, tipo de dispositivo, modo y acción), no identifica personas y no sale del CRM. E19 incluye la lectura sin conexión (`D17`) para evaluar la PWA tal como se aprobó. |

---

## 2. Detalle de decisiones

### 2.1. Aprobadas

- **Plataforma (DP01, DP02, DP03, DP04, DP07):** el CRM no implementa autenticación, directorio global ni gestión de organizaciones. Los contratos necesarios, los claims, los eventos y las preguntas abiertas están en [integracion-plataforma.md §3](integracion-plataforma.md#3-contratos-requeridos-de-la-plataforma). No se asume que esos servicios existan: el desarrollo usa adaptadores (§7 de ese documento).
- **Propiedad de clientes (D06/DP11):** el CRM es dueño de la relación comercial; Commerce, Desk y Clinic son dueños de sus entidades. La plataforma ofrece identificadores globales y vínculos sin datos de negocio. Compartir un identificador no comparte datos. Los datos clínicos de Clinic quedan excluidos a nivel de producto.
- **Indicadores (D11):** ningún indicador se implementa sin una ficha completa en [indicadores.md](indicadores.md).
- **Proveedor de nube (D31):** se pospone y se diseña una arquitectura portable ([arquitectura.md §26](arquitectura.md#26-entornos-despliegue-portabilidad-y-cicd)).

### 2.2. Propuesta de reglas de salud (D04)

- *Activo:* servicio vigente o compra ganada en los últimos 12 meses.
- *En riesgo:* renovación vencida sin gestionar, o servicio vigente sin interacción en 60 días.
- *Inactivo:* sin servicios vigentes ni compras en 12 meses.
- Configurable, con override manual explicado.

### 2.3. Criterios para elegir el proveedor de nube (D31)

La elección se toma antes del **primer entorno compartido** (staging para la alfa interna, al final de E3). Para decidir hay que relevar:

| Requisito | Pregunta |
|---|---|
| Ubicación de datos | ¿Dónde deben residir los datos de los clientes (Argentina, LATAM, UE)? ¿Hay requisitos de Clinic que condicionen a todo el ecosistema? |
| Disponibilidad | Objetivo de servicio (propuesto 99,9 %), RPO/RTO, multi-zona. |
| Seguridad y cumplimiento | Cifrado, gestión de claves, certificaciones requeridas por los clientes, auditoría de acceso. |
| Servicios gestionados equivalentes | PostgreSQL gestionado con `pg_trgm`, `unaccent`, `citext` y RLS; almacenamiento compatible con S3; Redis compatible con BullMQ; contenedores. |
| Operación | Despliegue de contenedores, logs y métricas compatibles con OpenTelemetry, backups con PITR. |
| Costos | Estimación por organización (base de datos, almacenamiento, cómputo de workers y PDF, transferencia, correo). |
| Ecosistema | ¿La plataforma central y otros productos ya eligieron proveedor? Conviene alinearse. |

Mientras tanto, el desarrollo y la CI funcionan con Docker en local sin depender de ningún proveedor.

---

## 3. Dependencias con la plataforma central

| ID | Capacidad | Estado | Contrato | Bloquea |
|---|---|---|---|---|
| DP01 | Autenticación OIDC/OAuth 2.0 | ✅ Arquitectura aprobada; contrato pendiente | C01 | Producción |
| DP02 | Organizaciones e ids globales | ✅ Aprobada; contrato pendiente | C02 | Producción |
| DP03 | Directorio de usuarios | ✅ Aprobada; contrato pendiente | C03 | E1 con la plataforma real |
| DP04 | Suscripciones, habilitaciones, límites | ✅ Aprobada; catálogo de claves pendiente | C04 | Lanzamiento P1 |
| DP05 | Restricciones por IP | 🟡 Abierta: ¿las aplica la plataforma o cada producto? | C07 | E7 |
| DP06 | Eventos de seguridad (consulta y reporte) | 🟡 Abierta | C07 | E7 |
| DP07 | Roles globales y roles de producto | ✅ Aprobada; D37 y D38 aprobadas | C05 | E1 |
| DP08 | Correo y push comunes | 🟡 Abierta | C10 | E3 (sistema) |
| DP09 | Selector de productos y shell de familia | 🟡 Abierta | C10 | E1 |
| DP10 | Marca de la organización | 🟡 Abierta. 2026-12-18: mientras no exista C10, logo y colores se cargan en la plantilla de propuesta, detrás de una interfaz | C10 | — |
| DP11 | Integración entre productos | ✅ Principio aprobado. 2026-12-30: mecanismo del lado del CRM implementado en E17 detrás de adaptadores; los contratos siguen pendientes | §5 de integración | E17 |
| DP12 | Sistema de diseño de familia | 🟡 Abierta | C10 | E1 |
| DP13 | Revocación de sesiones | 🟡 Mecanismo pendiente | C06 | Producción |
| DP14 | Idioma y zona horaria del usuario | 🟡 Abierta | C03 | E1 |
| DP15 | Servicio de identidades globales de sujetos | 🟡 Propuesta en §5.4 de integración; simulado en dev-platform desde E17 | — | E17 |
| DP16 | Transporte de eventos de plataforma | 🟡 Abierta | C08 | Integración real |
| DP17 | Autorización servicio a servicio | 🟡 Abierta; en desarrollo, API key de dev-platform (E17) | C09 | E17 |
| DP18 | Registro de políticas de compartición y consentimientos | 🟡 Abierta; simulado en dev-platform sin consentimiento (E17) | §5.7 de integración | E17 |

La checklist de preguntas está en [integracion-plataforma.md §6](integracion-plataforma.md#6-checklist-de-contratos-a-validar-con-la-plataforma).

---

## 4. Supuestos de trabajo

| ID | Supuesto | Impacto si es falso |
|---|---|---|
| S01 | El CRM es una aplicación web propia de la familia Veltrix One, con despliegue independiente. | Cambian el shell, el BFF y el despliegue. |
| S02 | No existe código previo del CRM ni un sistema de diseño compartido. | Se reutiliza lo existente y se reducen E0/E1. |
| S03 | El usuario trabaja en una organización a la vez (la activa la define la plataforma, C01). | Una vista multi-organización cambia el contexto de request. |
| S04 | ✅ (2026-12-15) Cada usuario con acceso al CRM tiene exactamente un rol del CRM, más excepciones. | Varios roles requieren reglas de unión. |
| S05 | ✅ (2026-12-15) Un usuario puede pertenecer a varios equipos y supervisar varios. | Un único equipo simplifica el modelo. |
| S06 | ✅ (2026-12-15) El alcance `team` incluye los registros de los equipos del usuario y los de los miembros que supervisa. | Cambio localizado en `access`. |
| S07 | ✅ (2026-12-15) El equipo del registro no tiene por qué coincidir con los equipos del responsable. | Agregar validación. |
| S08 | Volúmenes por organización ≤ 200 usuarios, 200.000 personas, 50.000 oportunidades, 1 M de actividades. | Adelantar búsqueda dedicada y réplicas. |
| S09 | Períodos de reportes y objetivos en la zona horaria de la organización. | Las cifras dejarían de coincidir entre usuarios. |
| S10 | No hay escritura offline. | Sincronización con resolución de conflictos (costo alto). |
| S11 | Las propuestas siempre nacen de una oportunidad. | `opportunity_id` pasaría a ser opcional. |
| S12 | El identificador global de organizaciones y usuarios es opaco y estable. | Si cambiara, habría que migrar las referencias del espejo. |

---

## 5. Ambigüedades funcionales y su interpretación

| Tema | Interpretación adoptada | Referencia |
|---|---|---|
| Convertir sin convertir en cliente | Los registros quedan en `prospecto`. | producto §6.2 |
| Clientes activos/inactivos/en riesgo | Reglas configurables + override. | D04 |
| Vista "pipeline" distinta del Kanban | Embudo por etapa con conversión y tiempos (K14, K15). | ux-ui §7.4 |
| Aceptación de propuestas | Interna en P1. | D07 |
| Correos recibidos sin Gmail/Outlook | Respuesta rastreable + BCC. | D30 |
| Listas de precios por segmento | Lista configurable `segment`. | modelo §3.3 |
| Opciones sectoriales | Paquetes de configuración. | producto §2 |
| Seguimientos por vencimiento (P1) vs. automatizaciones (P2) | P1: notificación al vencer; P2: reglas configurables. | E3, E11 |
| Menciones (P1) vs. comentarios (P2) | La notificación de mención llega con los comentarios en E13. | E13 |
| Bilingüe desde el inicio vs. i18n en P2 | UI es/en desde E0; P2 completa el contenido configurable y los formatos. | producto §6.10 |
| Multimoneda en P1 vs. P2 | P1: moneda por registro + tasas manuales; P2: automáticas. | D09 |
| "Estancada" | Sólo por días en la etapa; "sin próxima actividad" es otro indicador. | indicadores V06 |
| "Cliente" en el ecosistema | Cada producto tiene su entidad; se vinculan por identidad global. | integración §5 |

---

## 6. Riesgos

| ID | Riesgo | Prob. | Impacto | Mitigación |
|---|---|---|---|---|
| R01 | Contratos de plataforma distintos a los supuestos o tardíos | Alta | Alto | Interfaces y adaptadores; pruebas de contrato orientadas al consumidor; checklist §6 de integración. |
| R02 | Alcance amplio para la capacidad del equipo | Alta | Alto | Hitos usables (alfa E3, beta E5, MVP E7). |
| R03 | RLS + Prisma degrada el rendimiento | Baja | Alto | **Medido en E0**: ~3 ms adicionales por transacción en local; se mantiene RLS completa ([arquitectura.md §7](arquitectura.md#7-multi-tenancy)). Repetir con volumen real. |
| R04 | Duplicación del maestro de clientes entre productos | Media | Alto | **Mitigado por diseño** (D06/DP11): propiedad por producto + identidad global sin datos. Persiste el riesgo de que DP15 no exista → ver R23. |
| R05 | Solapamiento con Flow | Media | Medio | Catálogo cerrado de acciones internas. |
| R06 | Fuga por canales derivados | Media | Muy alto | Predicado único; pruebas sobre todos los canales. |
| R07 | Sobrecarga de configuración | Media | Alto | Plantillas sectoriales, onboarding. |
| R08 | Permisos difíciles de administrar | Media | Alto | Plantillas de roles, permisos efectivos. |
| R09 | Supertipo Party complejo en Prisma | Media | Medio | Repositorio encapsulado, SQL unificado. |
| R10 | Recurrencias y zonas horarias | Media | Medio | RRULE probada, reloj simulado. |
| R11 | Confusión lead vs. persona | Alta | Medio | Lenguaje, ayuda, conversión guiada. |
| R12 | Exceso de notificaciones | Alta | Medio | Deduplicación, agrupación, resúmenes. |
| R13 | Rendimiento del Kanban | Media | Medio | Carga incremental, virtualización. |
| R14 | Editor de plantillas que crece sin límite | Media | Medio | Editor por bloques acotado. |
| R15 | Métricas inconsistentes entre pantallas | Media | Alto | **Mitigado por** [indicadores.md](indicadores.md) + módulo único + pruebas de consistencia. |
| R16 | Campos obligatorios contra importaciones y automatizaciones | Media | Medio | Validación central en todos los caminos. |
| R17 | Salud del cliente percibida como arbitraria | Media | Medio | Explicación visible, override. |
| R18 | Entregabilidad de correos | Media | Alto | Dominio verificado, monitoreo. |
| R19 | Privacidad del seguimiento de correos | Media | Medio | Opcional, revisión legal. |
| R20 | Automatizaciones con efectos masivos | Media | Alto | Prueba previa, límites, pausa automática. |
| R21 | Expectativa de BI general | Media | Medio | Constructor acotado. |
| R22 | Exposición de datos clínicos de Clinic a otros productos | Baja | Crítico | Exclusión a nivel de producto, sin huellas por defecto, sin revelar existencia, auditoría de acceso cruzado (integración §5.7). |
| R23 | El servicio de identidad global (DP15) no existe a tiempo | Media | Medio | Modo `Null`; vínculos opcionales; `ExternalReference` como alternativa temporal para integraciones puntuales. |
| R24 | La portabilidad impide aprovechar servicios gestionados útiles | Baja | Bajo | Se admiten servicios gestionados que expongan APIs estándar (PostgreSQL, S3, Redis, OTLP). |
| R25 | Los indicadores se validan tarde y bloquean E7 | Media | Medio | Validar V01–V12 durante E5–E6. |

---

## 7. Duplicaciones posibles entre productos

| Capacidad en el CRM | Solapamiento con | Frontera |
|---|---|---|
| Tareas y actividades | Projects | Sólo actividades comerciales vinculadas (D34). |
| Catálogo | Commerce | El CRM cotiza; Commerce opera inventario y pedidos. Sincronización con un dueño por campo (integración §5.9). |
| Clientes | Commerce, Desk, Clinic | Cada producto es dueño de lo suyo; se vinculan por identidad global; Clinic aislado. |
| Salud y posventa | Desk | El CRM mide la salud comercial; Desk puede aportar señales (P3). |
| Automatizaciones | Flow | El CRM resuelve lo interno; Flow lo multi-producto y lo externo. |
| Notificaciones y correo de sistema | Plataforma (DP08) | Bandeja propia del CRM; los canales de entrega pueden delegarse. |
| Usuarios, seguridad, sesiones, organizaciones, planes | Plataforma | El CRM sólo consume. |
| Sistema de diseño | Familia Veltrix One (DP12) | Tokens neutros comunes; acento propio del CRM. |

---

## 8. Permisos y aislamiento: puntos de atención

1. Todo canal de lectura usa el predicado de acceso (listados, conteos, totales, búsqueda, selectores, reportes, exportaciones, notificaciones, resúmenes, archivos, SSE, línea de tiempo, auditoría).
2. Selectores y referencias fuera de alcance según D25.
3. Tras una transferencia, el responsable anterior conserva el acceso a las actividades que creó.
4. Supervisores según S06.
5. Las automatizaciones no escalan privilegios: se valida al guardarlas y se pausan si el creador pierde el permiso.
6. Las exportaciones materializan el predicado al momento de la solicitud y auditan el filtro usado.
7. La caché de permisos se invalida por versión.
8. Los workers trabajan siempre con contexto de organización.
9. **Los roles globales no otorgan acceso a datos comerciales** (D37).
10. **Los datos recibidos de otros productos** son proyecciones de sólo lectura, sujetas a política, a consentimiento y a los permisos del CRM, y se eliminan al desvincular (integración §5.8).

---

## 9. Riesgos de experiencia de usuario

- Densidad contra claridad en las tablas → columnas por defecto mínimas por rol.
- Muchos lugares para una misma acción → principio de hogar canónico ([ux-ui.md §2.4](ux-ui.md#24-hogar-canónico-de-cada-entidad-y-conexiones)).
- Diálogos obligatorios en el Kanban → mini-formularios con valores sugeridos.
- Móvil → foco en las tareas de [ux-ui.md §10](ux-ui.md#10-experiencia-móvil-web-responsive--pwa).
- Primera experiencia vacía → datos de demostración, plantillas sectoriales, importación guiada.
- Indicadores con valores distintos entre usuarios por alcance → la leyenda "Datos de tu alcance" ([indicadores.md §1.4](indicadores.md#14-alcance-de-datos-y-atribución--r-acc)).

---

## 10. Funcionalidades que conviene ordenar más tarde dentro de su prioridad

| Funcionalidad | Recomendación | Motivo |
|---|---|---|
| Seguimiento de aperturas y clics | Al final de E10, opcional | Valor limitado, riesgo legal. |
| Aceptación online de propuestas | Decidir en E10 (D07) | Superficie pública. |
| Ajustes manuales de pronóstico | E12 | Requieren uso real del pronóstico básico. |
| Reportes guardados con constructor | Después de los predefinidos | Los predefinidos cubren la mayoría de los casos. |
| Agrupación en tablas y filtros O | E8 | Complejidad de UI. |
| Hash encadenado de auditoría | Bajo demanda (D27) | Los permisos de base de datos alcanzan al inicio. |
| Formularios web de captura | P3 (D18) | La importación y la carga manual cubren P1. |
| Aplicación nativa | E19 prepara la evaluación; se decide con uso real (`D43`) | La PWA cubre los casos definidos. |
