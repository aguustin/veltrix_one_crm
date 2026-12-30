# Integración con la plataforma Veltrix e identidad entre productos

Este documento define qué necesita el CRM de la plataforma central y cómo se relacionan las entidades del CRM con las del resto del ecosistema. Abarca `DP01`–`DP04`, `DP07` y `D06`/`DP11`, que tienen la arquitectura objetivo aprobada, y el resto de las dependencias de plataforma.

> **Estado.** La **arquitectura objetivo está aprobada**. Los **contratos no existen todavía** o no fueron compartidos. Los endpoints, nombres de claims, eventos y formatos de este documento son **formas conceptuales** que expresan la necesidad del CRM. Hay que validarlos con el equipo de la plataforma y no deben tratarse como contratos definitivos. El CRM se desarrolla contra interfaces propias (§7) con adaptadores, de modo que adoptar el contrato real afecte sólo al adaptador.

---

## 1. Decisiones aprobadas

| ID | Decisión | Consecuencia en el CRM |
|---|---|---|
| DP01 | La autenticación es centralizada mediante OIDC/OAuth 2.0. | El CRM es un *relying party*: no tiene login, contraseñas, 2FA ni gestión de sesiones de identidad propios. |
| DP02 | Las organizaciones las administra exclusivamente la plataforma y tienen identificadores globales. | El CRM no crea, modifica ni elimina organizaciones; mantiene un espejo mínimo y su configuración funcional. |
| DP03 | El directorio de usuarios es centralizado. | El CRM no da de alta ni invita usuarios; mantiene un espejo (`Member`), sus preferencias y su configuración funcional (rol del CRM, equipos). |
| DP04 | La plataforma administra suscripciones, habilitaciones, funcionalidades y límites de los planes. | El CRM consulta las habilitaciones y aplica los límites, pero no decide qué incluye cada plan. |
| DP07 | Roles globales de plataforma separados de los roles funcionales de cada producto. | Los roles globales gobiernan la plataforma (cuenta, facturación, usuarios). Los roles del CRM gobiernan los datos y las funciones del CRM. |
| D06/DP11 | Identidad compartida separada de las entidades de negocio; cada producto es dueño de sus entidades. | El CRM es dueño de la relación comercial. Compartir un identificador no implica compartir datos (§5). |

**Principio rector:** un rol global **nunca otorga por sí mismo acceso a datos de negocio** del CRM (`D37`).

---

## 2. Responsabilidades

| Capacidad | Plataforma | CRM |
|---|---|---|
| Autenticación, 2FA, política de contraseñas, sesiones, dispositivos | Dueña | Valida tokens, respeta revocaciones. |
| Restricciones por IP, registro de intentos de acceso, alertas de actividad sospechosa | Dueña (`DP05`, `DP06`) | Aplica lo que se le delegue; reporta los eventos de seguridad propios del CRM. |
| Organizaciones: alta, datos, suspensión, baja | Dueña | Espejo (`OrganizationRef`), aprovisionamiento funcional (§4.2). |
| Usuarios: alta, invitación, perfil, baja, pertenencia a organizaciones | Dueña | Espejo (`Member`) y preferencias del CRM. |
| Roles globales | Dueña | Los lee (claims o directorio) sólo para el arranque (`D37`) y para mostrar información. |
| Roles funcionales del CRM, equipos, alcances, excepciones | Podría registrar asignaciones para una consola unificada (a validar) | **Dueño**: catálogo de permisos, roles, asignaciones. |
| Suscripción, plan, funcionalidades, límites, asientos | Dueña | Consulta y aplica. |
| Identificadores globales de personas y organizaciones externas | Proveedora del servicio de identidad (`DP15`) | Vincula sus entidades locales (§5). |
| Políticas de compartición de datos entre productos | Registro central de políticas (`DP18`, a validar) | Las aplica como producto origen y como destino. |
| Datos de negocio comerciales | No es dueña | Dueño. |

---

## 3. Contratos requeridos de la plataforma

Cada contrato indica: qué necesita el CRM, una forma conceptual, el comportamiento del adaptador de desarrollo y las preguntas que hay que validar.

### C01 · Autenticación OIDC/OAuth 2.0 (`DP01`)

**Necesidad**
- **Web:** flujo Authorization Code con PKCE, ejecutado por el BFF de Next.js (cliente confidencial).
- **Llamadas del CRM a la plataforma** (directorio, habilitaciones): Client Credentials con alcances mínimos.
- **Logout:** iniciado por el CRM (RP-initiated logout) y **notificación de cierre de sesión desde la plataforma** (OIDC Back-Channel Logout o un evento equivalente), para soportar la revocación remota.
- **Descubrimiento y claves:** `/.well-known/openid-configuration` y JWKS con rotación de claves.

**Claims que el CRM necesita** (los nombres son conceptuales):

| Claim conceptual | Propósito | Obligatorio |
|---|---|---|
| `iss`, `aud` (incluye el CRM), `exp`, `iat`, `jti` | Validación estándar | Sí |
| `sub` | Identificador global del usuario | Sí |
| `sid` | Identificador de sesión, para la revocación | Sí |
| organización activa (p. ej., `org_id`) | Contexto de tenant | Sí (o mecanismo equivalente, ver preguntas) |
| roles globales en la organización activa | Arranque de administradores y presentación | Deseable |
| habilitación del producto para el usuario | Acceso rápido al CRM sin consultar | Deseable (si no, C04) |
| `amr` / `acr` | Evidencia de 2FA, para acciones sensibles (`D39`) | Deseable |
| `name`, `email`, `locale`, `zoneinfo`, `picture` | Perfil y valores por defecto | Deseable (si no, C03) |

**A validar con la plataforma**
1. ¿La organización activa viaja en el token, o se elige por otro mecanismo (parámetro de login, *token exchange*)? ¿Cómo se cambia de organización?
2. ¿Hay una audiencia por producto o una audiencia común?
3. Vida útil del access token y del refresh token, y rotación del refresh token.
4. ¿Back-Channel Logout, eventos de revocación o introspección?
5. ¿Se puede exigir *step-up* (re-autenticación o 2FA reciente) para acciones sensibles del CRM, como exportaciones grandes?

**Adaptador de desarrollo:** proveedor OIDC local (`tools/dev-platform`) que emite tokens con los claims conceptuales, organizaciones y usuarios sembrados, y un endpoint para simular revocaciones.

### C02 · Organizaciones (`DP02`)

**Necesidad**
- Identificador global **opaco**. El CRM no supone ningún formato y lo guarda como texto. Internamente usa un `uuid` propio para las claves foráneas y para la seguridad a nivel de fila (RLS).
- Lectura: nombre, estado (activa, suspendida, en baja), valores por defecto regionales (idioma, zona horaria, país) y marca (`DP10`).
- **Eventos del ciclo de vida:** producto habilitado / deshabilitado para la organización, organización actualizada, suspendida, reactivada, dada de baja (con la política de retención de datos).

**Forma conceptual:** `GET /organizations/{orgId}`; eventos `organization.updated`, `organization.suspended`, `organization.reactivated`, `organization.deleted`, `product.enabled`, `product.disabled`.

**Comportamiento del CRM**

| Evento | Acción del CRM |
|---|---|
| `product.enabled` | Aprovisiona el tenant funcional: OrgSettings, roles iniciales, pipeline y listas por defecto, administrador inicial (`D38`). Es idempotente. |
| `suspended` | Sólo lectura o sin acceso, según la política de la plataforma. No se pierden datos. |
| `product.disabled` | Sin acceso. Los datos se retienen según la política. |
| `deleted` | Exportación disponible durante la ventana de retención y luego purga total, auditada. |

**A validar:** formato y estabilidad del identificador; política de retención tras la baja o la deshabilitación; si existe "suspensión parcial"; quién puede deshabilitar el producto.

### C03 · Directorio de usuarios (`DP03`, `DP14`)

**Necesidad**
- Listar los miembros de una organización (paginado) con su identificador global, nombre, correo, foto, idioma, zona horaria, estado, roles globales y si tienen acceso al CRM.
- Eventos: alta, modificación y baja de la membresía; usuario actualizado o desactivado; acceso al producto otorgado o retirado.
- **Enlace profundo** a la pantalla de invitación y gestión de usuarios de la plataforma, preseleccionando el CRM.

**Forma conceptual:** `GET /organizations/{orgId}/members?product=crm&cursor=`, `GET /organizations/{orgId}/members/{userId}?product=crm`; eventos `membership.added|updated|removed`, `user.updated|deactivated`, `product_access.granted|revoked`.

**Comportamiento del CRM:** crea o actualiza `Member` y nunca lo elimina. Si se retira el acceso, el miembro pasa a `no_crm_access`, conserva su historia y sus registros quedan señalados para transferencia. Hay reconciliación periódica (cada 6 h) y creación perezosa del miembro en el primer ingreso.

**A validar:** qué datos de perfil expone la plataforma y con qué permisos; si el idioma y la zona horaria son del usuario o de la membresía; si existen cuentas técnicas (para la API, E14).

### C04 · Suscripciones, habilitaciones y límites (`DP04`)

**Necesidad:** saber si la organización tiene el CRM, con qué plan, qué funcionalidades y qué límites, y si un usuario concreto tiene asiento o acceso.

**Forma conceptual:** `GET /organizations/{orgId}/entitlements?product=crm` → `{ enabled, plan, features: {…}, limits: {…} }`; evento `entitlements.changed`.

**Claves que el CRM necesita que existan** (propuesta para el catálogo de la plataforma):

| Tipo | Claves propuestas |
|---|---|
| Funcionalidades | `crm.automations`, `crm.sequences`, `crm.communication`, `crm.email_tracking`, `crm.renewals`, `crm.goals`, `crm.advanced_reports`, `crm.custom_reports`, `crm.api`, `crm.webhooks`, `crm.integrations.*`, `crm.audit_extended` |
| Límites | `crm.seats`, `crm.storage_gb`, `crm.custom_fields_per_entity`, `crm.pipelines`, `crm.automation_runs_month`, `crm.api_requests_day`, `crm.audit_retention_days`, `crm.import_rows` |

**Comportamiento del CRM:** si una funcionalidad no está en el plan, se oculta en la navegación (no se muestra como "próximamente"). Al bajar de plan, la funcionalidad queda en **sólo lectura sin pérdida de datos** (`D40`): por ejemplo, las automatizaciones quedan pausadas y visibles. Al superar un límite, se bloquea la creación de nuevos elementos con un mensaje claro y el resto sigue operando. Las habilitaciones se cachean con TTL corto y se invalidan con el evento.

**A validar:** el catálogo de funcionalidades y límites; si los asientos son por producto o globales; el comportamiento en caso de mora.

### C05 · Roles globales y roles del producto (`DP07`)

| Aspecto | Propuesta |
|---|---|
| Roles globales (p. ej., propietario, administrador de organización, facturación, miembro; nombres a validar) | Permiten gestionar la cuenta, los usuarios y las suscripciones en la plataforma. |
| Roles del CRM | Catálogo, edición y asignación dentro del CRM ([arquitectura.md §9](arquitectura.md#9-autorización-y-modelo-de-permisos)). |
| Arranque | Al habilitar el producto, el usuario que lo habilitó (o los propietarios de la organización) recibe el rol "Administrador del CRM" (`D38`). |
| Acceso implícito | Un administrador global **sin rol del CRM no ve datos comerciales** (`D37`). Puede asignar roles del CRM desde la consola de la plataforma sólo si la plataforma ofrece esa capacidad (a validar). |
| Recuperación | Si ningún miembro tiene el rol de administrador del CRM, un rol global de administración puede reasignarlo. La acción queda auditada como de seguridad. |
| Consola unificada (futuro) | Si la plataforma ofrece un registro de roles por producto, el CRM publica su catálogo de roles y sus asignaciones, pero sigue siendo la autoridad para evaluar los permisos. |

### C06 · Sesiones y revocación (`DP13`)

Necesidad: invalidar en segundos las sesiones del BFF cuando la plataforma revoca una sesión, un dispositivo o un usuario. Se prefiere Back-Channel Logout (un `logout_token` con `sid`/`sub`) o un evento firmado. Como alternativa, introspección al refrescar el token. Objetivo propuesto: revocación efectiva en ≤ 60 s.

### C07 · Seguridad de acceso (`DP05`, `DP06`)

- **IP:** se debe definir si la plataforma la aplica sólo en el login o si los productos deben verificarla en cada request. En el segundo caso, el CRM necesita la lista de rangos permitidos de la organización (o un claim) y un evento de cambio.
- **Eventos de seguridad:** el CRM necesita consultar (o recibir) los intentos de acceso y las sesiones para mostrarlos en su auditoría, y un endpoint para **reportar** sus propios eventos (exportación masiva, eliminación masiva, picos de denegaciones) a fin de que la plataforma correlacione y genere alertas.

### C08 · Transporte de eventos de plataforma (`DP16`)

**Necesidad**
- Entrega **al menos una vez**, firmada (HMAC o JWS), con identificador único por evento para la deduplicación, marca de tiempo, organización, tipo, versión de esquema y datos mínimos.
- Reintentos con *backoff*, posibilidad de reenvío (*replay*) desde una fecha y sin garantía de orden. El CRM tolera eventos desordenados comparando versiones o marcas de tiempo.

**Forma conceptual:** un sobre de evento al estilo CloudEvents, enviado a un endpoint del CRM (p. ej., `POST /integrations/platform/events`) o a un bus administrado por la plataforma.

### C09 · Autorización servicio a servicio entre productos (`DP17`)

Para las integraciones de E17: tokens de cliente con **alcance de organización y de propósito** (p. ej., `crm:customers.read.linked` para Desk). Sin credenciales compartidas ni acceso a bases de datos ajenas.

### C10 · Otros

| DP | Necesidad |
|---|---|
| DP08 | Servicio común de correo transaccional y push, si existe; si no, el CRM usa su propio proveedor detrás de `MailProvider` y `PushSender` (Web Push con claves VAPID propias desde E13; sin claves, el canal push no se ofrece). |
| DP09 | Componente o API del selector de productos y del menú de cuenta. |
| DP10 | Marca y datos legales de la organización (logo, colores, razón social) para las propuestas. |
| DP12 | Sistema de diseño de familia (tokens neutros, tipografía, componentes base). |
| DP15 | Servicio de identidades globales de sujetos externos y sus vínculos (§5). |
| DP18 | Registro de políticas de compartición y consentimientos entre productos (§5.7). |

### C11 · Clientes de API del CRM (`D24`)

**Necesidad (E14):** que un sistema externo de la organización llame a `/api/v1` sin usuario ni sesión. La plataforma registra el cliente y emite el token; el CRM sólo valida el token y decide qué puede hacer el cliente.

**Forma conceptual** (implementada así en `tools/dev-platform`):
- `POST {token_url}` con `grant_type=client_credentials` y las credenciales del cliente (Basic o en el cuerpo), según RFC 6749 §4.4.
- El token es un JWT con el perfil de RFC 9068, firmado con las mismas claves JWKS de C01: `iss`, `aud` (el CRM), `exp`, `iat`, `jti`, `sub` = `client_id`, `client_id`, `org_id` y `scope`. No lleva `sid`.
- El CRM lo reconoce como cliente cuando `client_id` es igual a `sub` y no hay `sid`. Busca el `client_id` entre los clientes registrados en la organización del token.

**Lo que decide el CRM:**
- Cada cliente tiene una cuenta técnica con un rol del CRM y alcances de lectura o escritura por módulo.
- Revocar el cliente en el CRM corta el acceso en 30 s como máximo.
- La cuota diaria `crm.api_requests_day` y las funcionalidades `crm.api` y `crm.webhooks` salen de C04.

**Adaptador de desarrollo:** consola de `tools/dev-platform`. Crea y revoca clientes por organización, muestra el secreto una sola vez y expone el endpoint de tokens (`PUBLIC_API_TOKEN_URL`).

**A validar con la plataforma:**
1. ¿Cómo se registra un cliente: en la consola de la plataforma, por API o desde el CRM? ¿Quién puede hacerlo?
2. ¿Qué significan los `scope` del token? Hasta que se defina, el CRM los ignora y usa sólo los alcances que configura en el cliente.
3. ¿Hay un evento cuando la plataforma revoca o borra un cliente?
4. ¿Se pueden rotar los secretos? ¿Se admiten otras formas de autenticar el cliente (`private_key_jwt`, mTLS)?
5. ¿Cuánto dura el token y cuál es la URL del endpoint de tokens?

---

## 4. Ciclo de vida del tenant en el CRM

### 4.1. Ingreso de un usuario

1. El usuario llega con una sesión de plataforma y el BFF obtiene los tokens (C01).
2. La API valida el token, resuelve `OrganizationRef` por el id global (y la crea si no existe, siempre que el producto esté habilitado según C04) y resuelve `Member` por `sub` (lo crea de forma perezosa con los datos de C03).
3. Verifica la habilitación del producto y el acceso del usuario (C04, C03).
4. Si el miembro no tiene rol del CRM: pantalla "Tu acceso al CRM todavía no tiene un rol asignado", con el nombre de los administradores del CRM.

### 4.2. Aprovisionamiento (`product.enabled`)

Es idempotente: crea OrgSettings con los valores por defecto regionales de la organización, las plantillas de roles, el pipeline y las listas por defecto, las preferencias de notificaciones y el administrador inicial (`D38`). Luego el asistente de onboarding ([ux-ui.md §7.20](ux-ui.md#720-onboarding-demostración-y-ayuda--m21)) completa la configuración.

---

## 5. Identidad global y propiedad de clientes entre productos (D06/DP11)

### 5.1. Principio

**Compartir identidad no es compartir datos.** Un identificador global sólo dice que dos entidades de productos distintos representan al mismo sujeto. Qué datos fluyen entre productos lo deciden políticas explícitas, con consentimiento cuando la ley lo exige, y siempre con *deny by default*.

### 5.2. Propiedad por producto

| Producto | Es dueño de | Nunca es dueño de |
|---|---|---|
| **CRM** | Clientes comerciales (Party: empresas y personas), contactos y sus relaciones, leads, oportunidades, propuestas, actividades comerciales, servicios contratados y renovaciones | Pedidos, transacciones, tickets, pacientes, datos clínicos |
| **Commerce** | Sus clientes de venta, pedidos, transacciones, inventario | Relación comercial y pipeline del CRM |
| **Desk** | Solicitantes, contactos de soporte, tickets, acuerdos de servicio (SLA) | Datos comerciales del CRM |
| **Clinic** | Pacientes, datos asistenciales y clínicos | Cualquier dato de otro producto |
| **Projects** | Proyectos, tareas operativas, equipos de trabajo | Oportunidades y clientes comerciales |
| **Flow** | Definiciones y ejecuciones de flujos | Datos de negocio (sólo los transporta, con autorización) |
| **Plataforma** | Usuarios, organizaciones, suscripciones, **identificadores globales y vínculos** | Datos de negocio de los productos |

### 5.3. Dos clases de identidad

| Clase | Qué representa | Fuente |
|---|---|---|
| **Identidad de usuario** | Una persona que usa Veltrix (cuenta de plataforma) | Directorio (C03) |
| **Identidad de sujeto** | Una persona u organización **externa** (cliente, paciente, solicitante) | Servicio de identidad global (`DP15`) |

Son independientes: un cliente del CRM no es un usuario de Veltrix, aunque comparta el correo con uno.

### 5.4. Modelo de identidad global (propuesto para `DP15`)

```
GlobalSubject (en plataforma)
  id                    identificador global opaco
  organization_id       organización Veltrix dueña (los sujetos NUNCA cruzan organizaciones)
  kind                  person | organization
  status                active | merged (con survivor_id)
  -- sin datos personales ni de negocio

SubjectLink (en plataforma)
  subject_id, product, entity_type, local_entity_id, status (active | unlinked),
  linked_at, linked_by, link_method (manual | deterministic | created_from)
```

- **Mínimo dato:** el registro global no guarda nombres, correos ni otros datos personales. Si se necesitan claves para buscar coincidencias, se usan **huellas** (hash con sal por organización) de identificadores fuertes normalizados (correo verificado, identificación fiscal). Sólo las publican los productos cuya política lo permite (§5.7). **Clinic no publica huellas por defecto.**
- **Aislamiento:** los sujetos pertenecen a una sola organización. No existe vinculación entre organizaciones.

### 5.5. Relación entre identificadores globales y entidades locales

| Regla | Detalle |
|---|---|
| Cardinalidad | Una entidad local tiene **0..1** sujeto global. Un sujeto tiene **0..N** entidades locales, con a lo sumo **una activa por producto y tipo de entidad**. |
| Opcional | Una entidad local funciona igual sin sujeto global. Vincularse nunca es requisito para operar. |
| Copia local | El CRM guarda el vínculo en `IdentityLink` ([modelo-datos.md §3.14](modelo-datos.md#314-integraciones-futuras)) y no depende de la plataforma para leer sus propios datos. |
| Tipos en el CRM | Party(person) ↔ sujeto `person`; Party(company) ↔ sujeto `organization`. Los leads **no** se vinculan (son interesados sin calificar). |

### 5.6. Vinculación y desvinculación

| Modo | Cuándo | Condiciones |
|---|---|---|
| **Creación dirigida** | Un producto crea una entidad a partir de otra (p. ej., oportunidad ganada → cliente en Commerce, vía API o Flow) | Política origen → destino habilitada; el vínculo se crea en el mismo paso. |
| **Manual** | Un usuario del CRM vincula un registro con un sujeto existente | El usuario debe tener permiso de edición del registro y el permiso `identity.link`. Los candidatos sólo muestran los datos que la política del producto dueño permita (por defecto: nombre visible y producto de origen; nada de Clinic). |
| **Determinista automático** | Coincidencia exacta de una huella fuerte | Sólo si ambos productos y la organización lo habilitan explícitamente. Nunca con Clinic. |

**Desvinculación:** el administrador de cualquiera de los productos involucrados puede desvincular **su propia** entidad. Desvincular no elimina datos en ningún producto: corta la sincronización y la visibilidad cruzada y elimina en el destino las proyecciones recibidas (§5.9). Queda auditado en ambos productos y en la plataforma.

### 5.7. Consentimiento y autorización para compartir

- **Política de compartición** (por organización): `producto origen → producto destino`, tipo de entidad, **conjunto de campos**, finalidad, sentido y vigencia. Se configura en un registro central (`DP18`, a validar) y **la aplica el producto origen** en cada respuesta o evento. Sin política, no se comparte nada.
- **Consentimiento del titular:** cuando la normativa lo exige (`D15`), la política requiere un consentimiento registrado para cada sujeto. Sin él, el sujeto puede estar vinculado, pero no fluyen datos.
- **Autorización de usuario en el destino:** los datos recibidos se muestran sólo a quien puede ver el registro local vinculado en el destino y, además, tiene el permiso específico (p. ej., `customers.view_linked_support`).
- **Clinic (garantía explícita):**
  1. Clinic no participa en la vinculación automática ni publica huellas por defecto.
  2. **Ningún dato clínico ni asistencial** (diagnósticos, tratamientos, turnos, notas clínicas, ni la condición misma de "paciente") forma parte de ninguna política hacia el CRM ni hacia otros productos. Esta categoría queda excluida a nivel de producto y no la puede habilitar un administrador.
  3. Si en el futuro se necesitara una integración (p. ej., datos administrativos de facturación de un consultorio), requerirá un diseño específico con revisión legal, consentimiento explícito del paciente y una lista blanca de campos no sensibles.
  4. Las búsquedas de candidatos para vincular nunca revelan que un sujeto existe en Clinic.

### 5.8. Límites de acceso y aislamiento

- No hay acceso a bases de datos de otros productos. Todo pasa por API o eventos, con autorización servicio a servicio (C09).
- Los datos recibidos de otro producto se guardan, si hace falta, como **proyección de sólo lectura** marcada con su origen y su fecha. Nunca se editan en el CRM y se eliminan al desvincular o al revocarse la política.
- Los permisos del CRM se aplican también a las proyecciones.
- Los vínculos y las proyecciones respetan el aislamiento por organización (RLS).
- Todo acceso cruzado queda auditado en el producto origen (quién pidió qué, para qué sujeto y con qué política).

### 5.9. Sincronización e integración

| Patrón | Uso | Ejemplo |
|---|---|---|
| **Referencia + consulta en vivo** (preferido) | Mostrar información del otro producto sin copiarla | Ficha de cliente en el CRM → "Tickets abiertos en Desk: 3" consultado al abrir la ficha |
| **Evento + proyección mínima** | Indicadores que el CRM necesita calcular | Desk informa "ticket crítico abierto", que alimenta la salud del cliente (P3) |
| **Creación dirigida** | Traspaso de una etapa del ciclo a otro producto | Oportunidad ganada → proyecto en Projects / cliente en Commerce |
| **Orquestación** | Procesos de varios pasos o con sistemas externos | Flow |

**Reglas**
1. Cada campo tiene **un único producto dueño**. No hay sincronización bidireccional de un mismo campo.
2. Los conflictos se resuelven a favor del dueño. El destino nunca sobrescribe datos del dueño.
3. Los eventos entre productos usan el mismo sobre que C08, con identificador de sujeto y sin datos más allá de los que la política permite.

### 5.10. Duplicados entre productos

- **Duplicados locales** (dos Party en el CRM para el mismo sujeto): se resuelven dentro del CRM con la fusión existente. Al fusionar, el vínculo global del absorbido se transfiere al sobreviviente y, si ambos tenían sujetos distintos, se propone fusionar los sujetos (paso siguiente).
- **Duplicados globales** (dos sujetos que son el mismo): la fusión de sujetos la ejecuta la plataforma a pedido de un administrador o por coincidencia determinista aprobada. Se notifica con un evento `subject.merged` (`survivor_id`, `merged_id`) y cada producto actualiza su vínculo. **La fusión de sujetos nunca fusiona entidades de negocio** de los productos.
- **Conflicto de vínculo** (el producto ya tiene una entidad activa para el sujeto): se rechaza el segundo vínculo y se ofrece resolver primero el duplicado local.

### 5.11. Casos de integración previstos (P3, E17)

| Integración | Patrón | Datos que fluyen (sujetos a política) |
|---|---|---|
| CRM → Commerce | Creación dirigida al ganar o al registrar un servicio | Nombre, datos fiscales y de contacto del cliente, líneas aceptadas |
| Commerce → CRM | Consulta en vivo / proyección | Resumen de compras (totales por período), sin detalle de transacciones salvo que la política lo amplíe |
| CRM ↔ Desk | Consulta en vivo | Tickets abiertos y estado (Desk → CRM); responsable comercial (CRM → Desk) |
| CRM → Projects | Creación dirigida | Oportunidad ganada, cliente, alcance |
| CRM ↔ Flow | Eventos y acciones expuestos | Según el flujo y la política |
| Clinic | **Ninguna por defecto** | — |

---

## 6. Checklist de contratos a validar con la plataforma

| Contrato | Pregunta clave | Bloquea |
|---|---|---|
| C01 | Mecanismo de organización activa; audiencias; vida útil de los tokens; logout por back-channel | Producción (no el desarrollo) |
| C01 | Disponibilidad de *step-up* y de `amr`/`acr` | E7 (exportaciones protegidas) |
| C02 | Formato del id; eventos del ciclo de vida; retención tras la baja | Aprovisionamiento real; producción |
| C03 | API del directorio y eventos; datos de perfil; cuentas técnicas | E1 con la plataforma real; E14 |
| C04 | Catálogo de funcionalidades y límites; asientos; comportamiento ante mora | Lanzamiento P1 (planes) |
| C05 | Nombres de roles globales; acceso implícito; consola unificada | E1 (`D37`, `D38`) |
| C06 | Mecanismo de revocación y tiempo objetivo | Producción |
| C07 | Aplicación de las restricciones por IP; ingestión y consulta de eventos de seguridad | E7 |
| C08 | Transporte, firma, reintentos y reenvío de eventos | Integración real con la plataforma |
| C09 | Autorización servicio a servicio | E17 |
| C11 | Registro de clientes de API, significado de `scope`, evento de revocación, rotación de secretos | Clientes de API reales (E14 funciona con dev-platform) |
| DP15 / DP18 | Existencia y forma del servicio de identidades globales y del registro de políticas | E17 (no bloquea P1–P2) |

---

## 7. Desarrollo desacoplado

- **Interfaces internas del CRM** (no son contratos de la plataforma): `IdentityProvider` (C01, C06), `OrganizationDirectory` (C02), `UserDirectory` (C03), `EntitlementService` (C04), `PlatformRoleReader` (C05), `SecurityEventGateway` (C07), `PlatformEventReceiver` (C08), `GlobalIdentityService` (DP15), `SharingPolicyService` (DP18). Juntas forman el `PlatformPort` de [arquitectura.md §3](arquitectura.md#3-límites-con-la-plataforma-veltrix).
- **Adaptadores:**
  - `Dev*`: implementación local completa, con datos sembrados y herramientas para simular eventos (alta y baja de usuarios, cambio de plan, revocación).
  - `Veltrix*`: se implementan a medida que cada contrato se valida.
  - `Null*` para `GlobalIdentityService`, `SharingPolicyService` y `ProductGateway` (C09): sin vínculos, compartición ni productos. Desde E17 lo elige `ECOSYSTEM_ADAPTER`; en desarrollo se usa `dev` ([implementacion.md, E17](implementacion.md#e17--integraciones-del-ecosistema)).
- **Pruebas de contrato orientadas al consumidor:** el CRM publica sus expectativas (pruebas tipo *consumer-driven contracts*) para cada interfaz. Cuando la plataforma defina su contrato, esas pruebas verifican la compatibilidad y señalan las diferencias.
- **Regla:** ningún módulo de dominio importa un adaptador concreto. Sólo `platform` conoce los adaptadores.
