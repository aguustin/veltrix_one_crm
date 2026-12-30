# UX/UI — Navegación, pantallas, flujos y sistema visual

Cubre los bloques A (arquitectura de información), B (UX/UI de toda la aplicación) y C (flujos). El vocabulario está definido en el [glosario](producto.md#7-glosario).

---

## 1. Principios de experiencia

1. **Lista → panel → ficha.** Toda entidad se explora en un listado, se previsualiza y edita rápido en un panel lateral (drawer) sin perder contexto, y se trabaja en profundidad en su ficha completa.
2. **Una sola forma de hacer cada cosa.** Crear, filtrar, editar, registrar actividad y confirmar se comportan igual en todos los módulos.
3. **La próxima acción siempre visible.** Fichas, tarjetas de Kanban y filas muestran la próxima actividad o su ausencia.
4. **Edición en línea por defecto.** Los atributos se editan donde se ven; los formularios completos se reservan para la creación y cambios con validación compleja.
5. **Teclado primero, mouse completo.** Paleta de comandos, atajos y navegación por teclado en tablas, sin que ninguna función dependa exclusivamente del teclado.
6. **Densidad controlada.** Tablas y paneles densos (filas de 36–40 px) con jerarquía tipográfica clara; páginas de configuración y estados vacíos con más aire.
7. **Reversibilidad antes que confirmación.** Acciones reversibles se ejecutan con opción de deshacer; las irreversibles piden confirmación explícita.
8. **El permiso no sorprende.** Lo que no se puede hacer no se muestra, o se muestra deshabilitado con explicación cuando su ausencia confundiría.

---

## 2. Arquitectura de información (Bloque A)

### 2.1. Clasificación de módulos

| Tipo | Módulos | Cómo se accede |
|---|---|---|
| **Módulos principales** (trabajo diario sobre entidades) | Inicio, Clientes y contactos, Servicios y renovaciones, Leads, Oportunidades, Propuestas, Actividades y agenda, Comunicación | Navegación lateral |
| **Módulos de análisis** | Reportes (incluye Pronóstico y Objetivos) | Navegación lateral |
| **Recursos comerciales** | Catálogo, Automatizaciones | Navegación lateral (grupo inferior) |
| **Herramientas transversales** | Búsqueda global, creación rápida, notificaciones, ayuda, línea de tiempo, notas, comentarios, documentos, importación/exportación | Encabezado, paleta de comandos, fichas, acciones de listados |
| **Configuración y administración** | Organización, usuarios y equipos, roles y permisos, pipelines, campos, listas, plantillas, monedas, notificaciones, importaciones, auditoría, seguridad, datos de demostración | Área "Configuración" con navegación propia |
| **Personal** | Perfil, preferencias (idioma, tema, zona horaria, notificaciones), mis sesiones (enlace a plataforma) | Menú de usuario |

### 2.2. Mapa de navegación

Las rutas usan identificadores en inglés (estables entre idiomas); las etiquetas se traducen.

```
ENCABEZADO GLOBAL
├── Selector de productos Veltrix One (provisto por plataforma, DP09)
├── Búsqueda global / paleta de comandos ............ Ctrl/⌘ K
├── Crear (+) ........................................ C
│   └── Lead · Empresa · Persona · Oportunidad · Propuesta · Actividad (llamada/reunión/tarea/correo) · Nota
├── Notificaciones (bandeja) ......................... G N
├── Ayuda contextual (?)
└── Menú de usuario → Perfil · Preferencias · Tema · Idioma · Sesiones (plataforma) · Salir

NAVEGACIÓN LATERAL
├── Inicio ........................................... /home
├── ─ Comercial
├── Clientes y contactos ............................. /customers
│   ├── (pestañas) Todos · Empresas · Personas · Mis clientes
│   ├── Ficha de registro ............................ /customers/:partyId
│   └── Duplicados ................................... /customers/duplicates
├── Servicios y renovaciones (P2) .................... /renewals
│   ├── (pestañas) Próximas renovaciones · Servicios contratados · Historial
│   └── Ficha de servicio ............................ /renewals/services/:id
├── Leads ............................................ /leads
│   ├── (vistas) Tabla · Kanban por estado
│   └── Ficha de lead ................................ /leads/:id
├── Oportunidades .................................... /opportunities
│   ├── (selector) Pipeline activo
│   ├── (vistas) Kanban · Tabla · Pipeline (embudo)
│   ├── Pronóstico ................................... /opportunities/forecast
│   └── Ficha de oportunidad ......................... /opportunities/:id
├── Propuestas ....................................... /proposals
│   ├── (pestañas) Todas · Pendientes de aprobación · Enviadas · Por vencer
│   ├── Editor de propuesta .......................... /proposals/:id/edit
│   └── Ficha de propuesta ........................... /proposals/:id
├── ─ Trabajo
├── Actividades y agenda ............................. /activities
│   ├── (vistas) Mi día · Lista · Calendario (día/semana/mes)
│   └── Ficha de actividad (panel) ................... /activities/:id
├── Comunicación (P2) ................................ /communication
│   ├── (pestañas) Correos · Plantillas · Secuencias (P2, E11)
│   └── Hilo de correo (panel) ....................... /communication/threads/:id
├── ─ Análisis
├── Reportes ......................................... /reports
│   ├── Resumen comercial
│   ├── Pipeline y conversión
│   ├── Rendimiento (vendedores y equipos)
│   ├── Actividad
│   ├── Objetivos (P2) ............................... /reports/goals
│   ├── Pronóstico (P2, enlaza con /opportunities/forecast)
│   ├── Pérdidas y descartes
│   └── Mis reportes / Biblioteca (P2)
├── ─ (grupo inferior)
├── Catálogo ......................................... /catalog
│   ├── (pestañas) Productos y servicios · Paquetes · Listas de precios · Descuentos
│   └── Ficha de producto ............................ /catalog/products/:id
├── Automatizaciones (P2) ............................ /automations
│   ├── (pestañas) Reglas · Secuencias · Asignación de leads · Ejecuciones
│   └── Editor de regla .............................. /automations/rules/:id
└── Configuración .................................... /settings
    ├── General
    │   ├── Organización (datos, moneda base, zona horaria, año fiscal, formatos)
    │   ├── Marca para documentos (logo, colores) — DP10
    │   └── Plantilla sectorial y datos de demostración
    ├── Usuarios y equipos
    │   ├── Usuarios del CRM (acceso y rol; alta en plataforma)
    │   ├── Equipos
    │   └── Transferencias masivas
    ├── Roles y permisos
    │   ├── Roles
    │   ├── Excepciones por usuario
    │   └── Datos sensibles y exportaciones
    ├── Procesos comerciales
    │   ├── Pipelines y etapas
    │   ├── Ciclo de vida de leads (estados, fuentes, motivos de descarte)
    │   ├── Motivos de pérdida
    │   ├── Roles de contacto, sectores, segmentos
    │   └── Reglas de salud de clientes (P2)
    ├── Datos y personalización
    │   ├── Campos personalizados (por entidad)
    │   ├── Formularios (P2)
    │   ├── Etiquetas
    │   ├── Reglas de duplicados
    │   └── Vistas compartidas (P2)
    ├── Actividades (tipos, categorías, plantillas, recordatorios por defecto)
    ├── Propuestas (numeración, plantillas PDF, condiciones, reglas de aprobación)
    ├── Comunicación (dominio/remitente, plantillas compartidas, seguimiento) (P2)
    ├── Monedas y tasas de cambio
    ├── Notificaciones (valores por defecto de la organización)
    ├── Importaciones y exportaciones (historial)
    ├── Auditoría
    ├── Seguridad (políticas: enlaza a plataforma; exportaciones y datos sensibles en CRM)
    └── Integraciones (P3)
```

**Por qué se agregan "Servicios y renovaciones" y "Comunicación" a la lista funcional aprobada:** ambos son módulos aprobados (M08, M12) que no tenían ubicación en la navegación propuesta. Renovaciones es una lista de trabajo diaria de quien gestiona cartera; esconderla dentro de la ficha de cliente impediría trabajarla en lote. Comunicación concentra plantillas y el registro de correos; los correos de cada registro siguen viviendo en su línea de tiempo. **Objetivos** y **Pronóstico** se ubican en Reportes (Objetivos) y Oportunidades (Pronóstico) para no agregar ítems de primer nivel de uso gerencial.

Los ítems P2 no se muestran hasta que su etapa esté disponible (no se muestran ítems "próximamente").

### 2.3. Navegación contextual

- **Fichas con pestañas** (ver §6.2): cada ficha muestra sus relaciones como pestañas o secciones; los elementos relacionados abren su propia ficha o un panel.
- **Migas de pan** sólo en Configuración y en fichas de segundo nivel (p. ej., *Propuestas › PR-0042 › Versión 3*). Las fichas de primer nivel muestran "volver al listado" conservando filtros, orden y posición de scroll.
- **Navegación entre registros**: en una ficha abierta desde un listado, atajos `J`/`K` (y flechas en el encabezado) recorren el siguiente/anterior del listado filtrado.
- **Paleta de comandos** (`Ctrl/⌘ K`): buscar registros, saltar a módulos, ejecutar acciones ("Crear oportunidad", "Ir a Configuración › Pipelines", "Cambiar tema").
- **Recientes y favoritos**: la navegación lateral muestra registros y vistas marcados como favoritos; la paleta muestra recientes.
- **Vistas guardadas** visibles como sub-ítems del módulo en la navegación lateral cuando el usuario las fija.

### 2.4. Hogar canónico de cada entidad y conexiones

Regla anti-redundancia: **cada entidad tiene un único listado canónico** con todas las capacidades (filtros, vistas, acciones masivas, exportación). En otros lugares aparece como **lista relacionada** (compacta, con acción "ver todas" que abre el listado canónico ya filtrado) o como **widget** (resumen con enlace).

| Entidad | Hogar canónico | Aparece también en |
|---|---|---|
| Empresa / Persona | Clientes y contactos | Ficha de lead (tras conversión), oportunidad, propuesta, servicio, actividad, correo, búsqueda |
| Lead | Leads | Inicio (widget), reportes de conversión, ficha de registro (lead de origen) |
| Oportunidad | Oportunidades | Ficha de registro, ficha de lead convertido, renovación, Inicio, Pronóstico |
| Propuesta | Propuestas | Ficha de oportunidad (pestaña), ficha de registro, Inicio (pendientes) |
| Producto / lista de precios | Catálogo | Editor de propuesta (selector), servicio contratado |
| Actividad | Actividades y agenda | Línea de tiempo de cualquier ficha, Inicio, tarjetas Kanban |
| Servicio contratado / renovación | Servicios y renovaciones | Ficha de registro (pestaña "Servicios"), Inicio |
| Correo | Comunicación | Línea de tiempo de registros vinculados |
| Objetivo | Reportes › Objetivos | Inicio (widget) |
| Automatización | Automatizaciones | Línea de tiempo ("acción automática"), auditoría |
| Notificación | Bandeja del encabezado | — |
| Nota / documento / comentario | La ficha del registro | Búsqueda; pestaña Documentos agrupa adjuntos de registros relacionados |
| Evento de auditoría | Configuración › Auditoría | Pestaña "Historial" de las fichas (filtrado al registro) |

---

## 3. Shell de la aplicación

### 3.1. Estructura

```
┌──────────────────────────────────────────────────────────────────────────┐
│ [≡][Producto ▾]  [🔍 Buscar o ejecutar…  Ctrl K]     [+ Crear] [🔔] [?] [👤] │  Encabezado 52 px
├──────────┬───────────────────────────────────────────────────────────────┤
│          │ Encabezado de página: título · selector de vista · acciones     │
│ Navega-  ├───────────────────────────────────────────────────────────────┤
│ ción     │ Barra de herramientas: búsqueda local · filtros · orden · vista │
│ lateral  ├───────────────────────────────────────────────┬───────────────┤
│          │                                               │ Panel lateral │
│          │           Área principal                      │ (drawer)      │
│          │                                               │ 480–640 px    │
└──────────┴───────────────────────────────────────────────┴───────────────┘
```

- El **panel lateral** se superpone en anchos < 1440 px y empuja el contenido en anchos mayores (configurable por usuario: "superponer/acoplar").
- Las **capas** se ordenan: contenido < panel lateral < modal < paleta de comandos < toasts.

### 3.2. Navegación lateral (D01)

**Decisión (2026-12-15): dirección A, integrada colapsable.** 232 px sobre `surface-sunken`, riel de 56 px al colapsar, grupos con rótulo, vistas fijadas como subítems y encabezado de 52 px a todo el ancho. Lo que sigue conserva la exploración que llevó a la decisión. Los ejemplos conceptuales anteriores **no se reutilizan** como punto de partida: las alternativas siguientes son direcciones a explorar en igualdad de condiciones, y en E1 pueden surgir otras.

| Dirección | Descripción breve |
|---|---|
| **A. Integrada colapsable** | Columna sobre una superficie neutra levemente hundida, separada por un borde fino; colapsa a un riel de íconos. |
| **B. Riel + panel contextual** | Riel fijo de módulos + una segunda columna con las vistas y los favoritos del módulo activo. |
| **C. Grafito contrastada** | Columna oscura en ambos temas. |
| **D. Flotante (inset)** | Panel de navegación con margen y radio propio, flotando sobre el lienzo de la aplicación; el contenido principal también es un panel. Lenguaje de "superficies" en capas. |

Análisis preliminar de las direcciones A–C (D se analiza en el prototipo):

| | **A. Lateral integrada colapsable** | **B. Riel + panel contextual** | **C. Lateral grafito contrastada** |
|---|---|---|---|
| Forma | Columna de 232 px sobre superficie neutra levemente hundida (`surface-sunken`), separada por un borde fino. Colapsa a riel de íconos de 56 px. Grupos con rótulos discretos. Sección de favoritos y vistas fijadas. | Riel fijo de 56 px con íconos de módulos + segunda columna de 220 px con vistas, filtros guardados y favoritos del módulo activo (ocultable). | Columna de 240 px en grafito oscuro en ambos temas; contenido claro u oscuro. |
| Fortalezas | Máximo ancho útil al colapsar; jerarquía clara; mismo lenguaje en tema claro y oscuro; simple de implementar y de llevar a móvil. | Excelente para usuarios intensivos de vistas guardadas; separa "dónde estoy" de "qué subconjunto veo". | Identidad fuerte y reconocible; contraste claro entre navegación y trabajo. |
| Debilidades | Menos "personalidad" por sí sola: la identidad recae en color de acento, tipografía y detalles. | Consume ~276 px con ambas columnas: penaliza tablas y Kanban en pantallas de 1366 px, muy comunes en el público objetivo. Dos niveles de navegación aumentan la carga cognitiva. | En tema oscuro pierde el contraste que la justifica; el bloque oscuro compite visualmente con datos y gráficos; se parece a muchos CRMs genéricos. |
| Riesgo de copia de referentes | Bajo (patrón muy difundido). | Medio (se asocia a ciertos productos conocidos). | Bajo. |

**Prototipo de E1:** [prototipos/e1-navegacion-y-paleta.html](prototipos/e1-navegacion-y-paleta.html), interactivo, con las cuatro direcciones, los tres acentos, los tres temas, ambas densidades y las cinco pantallas. En 1366 px queda para el contenido: A 1.134 px, B 1.090, C 1.126, D 1.110. Elegida: **A + índigo eléctrico**.

**Proceso de decisión en E1 (sin recomendación previa vinculante):**

1. **Combinaciones a prototipar:** cada dirección de navegación preseleccionada (como mínimo dos) se combina con los candidatos de paleta de §4.1, en tema claro y oscuro y en densidad cómoda y compacta.
2. **Pantallas del prototipo:** Inicio, listado de Clientes, ficha de Empresa, Kanban de Oportunidades y editor de propuesta (la pantalla más densa), en 1366×768, 1920×1080 y móvil.
3. **Criterios de evaluación** (ponderables):

   | Criterio | Qué se mide |
   |---|---|
   | Productividad | Tiempo y errores en 3 tareas: encontrar una oportunidad estancada, abrir una vista guardada, registrar una llamada |
   | Espacio útil | Ancho disponible para tablas y Kanban en 1366 px |
   | Jerarquía y orientación | "¿Dónde estoy?" respondido sin leer el título |
   | Coherencia de temas | La dirección funciona igual de bien en claro, oscuro y automático |
   | Identidad | Reconocible como Veltrix One · CRM y coherente con la familia (`DP12`), sin parecerse a un producto existente |
   | Escalabilidad | Soporta vistas fijadas, favoritos, módulos P2 y el selector de productos |
   | Transición a móvil | Se traduce naturalmente a la barra inferior de §10 |
   | Accesibilidad | Contraste, foco y navegación por teclado |

4. **Prueba** con al menos 5 usuarios del público objetivo o, en su defecto, internos.
5. **Resultado:** la dirección elegida y sus tokens se documentan en esta sección y `D01` pasa a aprobada.

### 3.3. Encabezado global

| Elemento | Comportamiento |
|---|---|
| Selector de productos | Provisto por plataforma o por un paquete compartido de Veltrix One (`DP09`). Muestra los productos contratados por la organización. |
| Búsqueda / paleta | Un solo campo. Al escribir: resultados agrupados por entidad (máx. 5 por grupo, "ver todos" abre resultados completos), acciones coincidentes y navegación. Respeta permisos (ver [arquitectura.md §16](arquitectura.md#16-búsqueda-global)). |
| Crear (+) | Menú con las entidades creables según permisos. Abre el formulario de creación rápida (modal); con contexto (p. ej., desde una ficha) precompleta vínculos. |
| Notificaciones | Icono con contador de no leídas; abre la bandeja en un panel. |
| Ayuda (?) | Ayuda contextual de la pantalla actual, atajos de teclado, recorrido de onboarding, enlace a documentación. |
| Usuario | Perfil (datos de plataforma, sólo lectura salvo preferencias del CRM), tema (claro/oscuro/automático, propio del CRM), idioma, zona horaria, enlaces a seguridad de cuenta (plataforma). |

### 3.4. Puntos de corte y comportamiento responsive

| Ancho | Navegación | Panel lateral | Tablas |
|---|---|---|---|
| ≥ 1440 px | Lateral expandida | Acoplado o superpuesto | Todas las columnas configuradas |
| 1024–1439 px | Lateral expandida o riel (recordado por usuario) | Superpuesto | Columnas configuradas con scroll horizontal y primera columna fija |
| 768–1023 px (tablet) | Riel de íconos; expandible como superposición | Pantalla casi completa | Columnas prioritarias |
| < 768 px (móvil) | Barra inferior de 5 pestañas (ver §10) | Página completa | Lista de tarjetas (no tabla) |

---

## 4. Sistema visual

**Decisión (`D02`, 2026-12-15): índigo eléctrico (candidato 1) sobre la escala Grafito.** La fuente de los valores es `packages/ui/src/styles/tokens.css`. Todo se define como *tokens* semánticos y los componentes nunca usan valores literales, de modo que la elección final sólo cambia los valores de los tokens.

**Requisitos que debe cumplir la paleta elegida:**
- Coherencia con la identidad de Veltrix One · CRM (base grafito/blancos/grises; índigo o azul eléctrico como identidad) y con la familia Veltrix One (`DP12`).
- Funcionamiento verificado en **claro, oscuro y automático**, con variantes explícitas por tema (no inversión automática).
- Contraste AA en texto, iconografía, estados y foco en ambos temas.
- Convivencia con la paleta categórica de etapas/etiquetas y con la de gráficos: el acento no puede confundirse con ninguna categoría ni con los estados.
- Distinción clara de los acentos de los demás productos de la familia.

### 4.1. Color

**Escala neutra "Grafito"** (levemente fría, base de ambos temas):

| Token | Hex | Uso en claro | Uso en oscuro |
|---|---|---|---|
| neutral-0 | `#FFFFFF` | superficie principal | — |
| neutral-25 | `#FAFAFB` | superficie hundida (navegación, fondos de tabla de configuración) | — |
| neutral-50 | `#F4F5F7` | hover de filas, chips | — |
| neutral-100 | `#ECEDF1` | bordes suaves, separadores | texto principal |
| neutral-200 | `#DFE1E7` | bordes de campos | — |
| neutral-300 | `#C6CAD3` | bordes de foco neutro, deshabilitados | texto secundario |
| neutral-400 | `#9AA0AE` | texto deshabilitado, placeholders | texto terciario |
| neutral-500 | `#6B7280` | texto terciario | bordes de campos |
| neutral-600 | `#4B5262` | texto secundario | bordes |
| neutral-700 | `#343A46` | — | superficie elevada (hover) |
| neutral-800 | `#22262F` | — | superficie elevada (paneles, menús) |
| neutral-900 | `#16191F` | texto principal | superficie principal |
| neutral-950 | `#0E1015` | — | superficie hundida |

**Acento del CRM — candidato 1: índigo eléctrico** (escala completa de referencia):

| Token | Hex | Notas |
|---|---|---|
| accent-50 | `#EEF0FF` | fondo de selección/estado activo (claro) |
| accent-100 | `#DEE1FF` | |
| accent-300 | `#A3AAFF` | |
| accent-400 | `#7C86FF` | acento principal en tema oscuro |
| accent-500 | `#4F5BFF` | acento principal en tema claro; texto blanco sobre él ≈ 4.9:1 (AA) |
| accent-600 | `#3F48E6` | hover/presionado (claro) |
| accent-700 | `#3238B8` | texto de enlace sobre fondos tintados |
| accent-900 | `#1D2170` | fondo de selección (oscuro, con opacidad) |

**Otros candidatos de acento a evaluar en E1** (se derivan escalas completas con el mismo método):

| Candidato | Base (claro) | Base (oscuro) | Carácter |
|---|---|---|---|
| 1. Índigo eléctrico | `#4F5BFF` | `#7C86FF` | Equilibrio entre el azul corporativo y el violeta; distintivo |
| 2. Azul eléctrico | `#2F6BFF` | `#6B9BFF` | Más sobrio y "financiero"; riesgo de confundirse con el azul de información y de enlaces. Con texto blanco da 4,499:1, apenas por debajo de AA: si se elige, hay que oscurecerlo |
| 3. Índigo profundo | `#4338CA` | `#8B85FF` | Más serio y premium; menor energía en tema claro |

La **escala neutra** también es candidata: se evaluará contra una variante más cálida si la paleta de familia (`DP12`) lo requiere.

**Estados:** éxito `#16A34A` (oscuro `#4ADE80`), advertencia `#D97706` (oscuro `#FBBF24`), error `#DC2626` (oscuro `#F87171`), información = acento. Cada estado tiene variantes `-subtle` (fondo), `-border` y `-text`, verificadas a 4.5:1 sobre su fondo.

**Reglas de uso del color:**
- El acento se reserva para: acción primaria, estado activo de navegación, foco, selección y enlaces. No se usa para decorar.
- Verde/ámbar/rojo sólo comunican estado (ganada, en riesgo, vencida, error). Nunca como color de categoría.
- El estado nunca se comunica sólo por color: siempre con icono o texto.
- **Colores de etapas y etiquetas**: paleta categórica de 8 tonos desaturados (azul, violeta, cian, verde azulado, oliva, naranja, rosa, gris) con fondo sutil y texto oscuro; el usuario elige de esta paleta, no colores libres, para garantizar contraste en ambos temas.
- **Gráficos**: paleta categórica de 6 colores con el acento primero; secuencial monocroma del acento; divergente verde–gris–rojo para comparativas contra objetivo. Se define con la guía de visualización en E7.

**Identidad de familia Veltrix One:** escala neutra, tipografía, radios, espaciado e iconografía deberían ser **comunes a toda la familia**; cada producto aporta su color de acento. Si ya existe (o se crea) un paquete de diseño compartido, el CRM lo consume (`DP12`).

### 4.2. Temas

- Claro, oscuro y automático (sigue al sistema operativo). Preferencia **por producto**, guardada por el CRM en las preferencias del usuario.
- El tema oscuro no es una inversión: usa superficies `neutral-900/800/700` con elevación por luminosidad (más clara = más elevada), acento `accent-400` y bordes con opacidad.
- Gráficos, etiquetas y estados tienen variantes explícitas por tema.
- Los PDF de propuestas usan siempre la identidad de la organización cliente, independiente del tema.

### 4.3. Tipografía

- **Inter** (variable) para interfaz; números con cifras tabulares (`tnum`) en tablas, importes y KPIs. Monoespaciada (JetBrains Mono o similar) sólo para identificadores técnicos y registros de auditoría.
- Escala (tamaño/interlineado): 12/16 (meta, etiquetas), **13/20 (tablas, campos densos)**, **14/20 (texto base)**, 16/24 (títulos de sección), 20/28 (título de página), 24/32 (título de ficha), 30/36 (KPI principal).
- Pesos: 400, 500 (etiquetas, encabezados de tabla), 600 (títulos). No usar 700+ salvo KPIs.

### 4.4. Espaciado, radios, elevación, movimiento

- Grilla de 4 px. Espaciados de uso: 4, 8, 12, 16, 24, 32, 48.
- Densidad: *cómoda* (filas 40 px) y *compacta* (filas 32 px), preferencia por usuario.
- Radios: 6 px (campos, botones, chips), 8 px (tarjetas, menús), 12 px (modales, paneles), circular (avatares, contadores).
- Elevación: se prefiere **borde a sombra**. Sombras sólo para capas flotantes (menús, paneles, modales, toasts) en 3 niveles.
- Movimiento: 120 ms (hover/press), 180 ms (menús, paneles), 240 ms (modales). Curva estándar `cubic-bezier(.2,0,0,1)`. Respeta `prefers-reduced-motion`.

### 4.5. Iconografía

- Set lineal único (propuesta: **Lucide**, trazo 1.5 px, licencia ISC) en 16 px (densos) y 20 px (navegación). Sin mezclar sets.
- Cada entidad tiene un icono fijo usado en navegación, búsqueda, chips de vínculo y línea de tiempo (empresa, persona, lead, oportunidad, propuesta, producto, actividad por tipo, servicio, correo).

### 4.6. Voz y textos

- Español neutro con tuteo (`D16`); inglés estadounidense.
- Verbos en botones ("Crear oportunidad", no "Aceptar"). Mensajes de error que dicen qué pasó y qué hacer.
- Fechas relativas en listas recientes ("hace 2 h") con fecha absoluta en tooltip; fechas absolutas en campos y reportes.

---

## 5. Sistema de componentes

Construidos sobre primitivas accesibles sin estilo (Radix UI) con estilos propios (ver [arquitectura.md §4](arquitectura.md#4-stack-tecnológico)). Cada componente documenta: variantes, estados (reposo, hover, foco, activo, deshabilitado, carga, error), comportamiento de teclado y uso correcto/incorrecto.

| Componente | Especificación y reglas |
|---|---|
| **Botón** | Variantes: primario (acento, uno por vista), secundario (borde), terciario (texto), peligro, icono. Tamaños 28/32/36 px. Estado de carga mantiene ancho. |
| **Campo de formulario** | Etiqueta arriba, ayuda abajo, error reemplaza la ayuda. Requerido con asterisco y texto accesible. Tipos: texto, área, número, importe (número + moneda), fecha, fecha-hora (con zona), selección, multiselección, usuario, registro (vínculo), etiquetas, teléfono (E.164 con país), correo, URL, booleano (interruptor). Un único **renderizador de campos** sirve a campos nativos y personalizados. |
| **Edición en línea** | Clic o `Enter` sobre un atributo → editor del tipo correspondiente → `Enter`/clic fuera guarda, `Esc` cancela. Guardado optimista con reversión y toast si falla. Indicador de "guardado" discreto. |
| **Selectores** | Combobox con búsqueda asincrónica, teclado completo, creación en línea cuando aplica ("+ Crear empresa 'Acme'"). Selector de registro muestra icono de entidad, nombre y dato secundario (empresa/correo). Selector de usuario muestra avatar, nombre y equipo. |
| **Dropdown / menú** | Menús de acciones con agrupación, atajos visibles, acciones peligrosas al final separadas. Menú contextual (clic derecho) en filas y tarjetas con las mismas acciones. |
| **Tabla de datos** | Columnas configurables (mostrar, ordenar, fijar, redimensionar), orden multi-columna, selección múltiple con barra de acciones masivas, primera columna fija, edición en línea por celda, agrupación (P2), totales en columnas numéricas, paginación por cursor con scroll virtualizado, estado de carga por esqueleto, densidad. Clic en fila abre panel lateral; clic en el nombre abre la ficha. |
| **Kanban** | Columnas = etapas/estados con contador y suma (importe ponderado y total). Tarjetas configurables (título, cliente, importe, fecha de cierre, responsable, próxima actividad, indicador de estancada). Arrastrar con teclado accesible; carga incremental por columna; al soltar en etapa con campos obligatorios abre mini-formulario; al soltar en ganada/perdida abre el diálogo de cierre. Columnas colapsables. |
| **Barra de filtros** | Chips de filtro "campo · operador · valor" combinables (Y; grupos O en P2), filtros rápidos predefinidos por módulo, búsqueda local, botón "Guardar vista". Los filtros se reflejan en la URL (compartibles). |
| **Vistas guardadas** | Selector en el encabezado de página: vistas del sistema, mías, de equipo, de organización (P2). Indicador de "vista modificada" con guardar/descartar. |
| **Modal** | Para tareas cortas y enfocadas: creación rápida, confirmaciones, cierre de oportunidad, conversión de lead. Máx. 640 px (salvo asistentes: 880 px). Foco atrapado, `Esc` cierra si no hay cambios; si hay cambios, confirma descarte. |
| **Panel lateral (drawer)** | Vista previa/edición de un registro desde un listado, Kanban, calendario o búsqueda. Contiene encabezado con acciones, atributos editables, próxima actividad y línea de tiempo resumida. Botón "abrir ficha completa". Navegable con `J`/`K`. |
| **Tarjeta** | Contenedor de widgets y secciones de ficha: título, acción secundaria (menú), contenido, pie opcional con enlace. |
| **Indicador KPI** | Valor principal, unidad/moneda, variación vs. período comparado (flecha + %, color semántico según sentido "más es mejor"), sparkline opcional, enlace al detalle filtrado. Estados: sin datos, sin permiso, error. |
| **Gráficos** | Barras (comparaciones), líneas (evolución), embudo/barras horizontales (pipeline por etapa), barras apiladas, progreso contra objetivo (barra con marcador). Sin gráficos de torta para más de 4 categorías ni 3D. Tooltip con valores exactos; leyenda clicable; tabla alternativa accesible. Clic en un segmento abre el listado filtrado. |
| **Línea de tiempo** | Lista cronológica inversa agrupada por día con iconos por tipo (actividad, nota, correo, cambio de etapa, propuesta, cambio de responsable, automatización). Filtros por tipo, "sólo este registro / incluir relacionados". Compositor en la parte superior (ver §6.4). Elementos fijables (notas). |
| **Calendario** | Día / semana / mes / agenda. Arrastrar para reprogramar, redimensionar duración, crear seleccionando franja. Colores por tipo de actividad; filtro por usuarios (supervisores ven a su equipo). Zona horaria del usuario visible. |
| **Navegación** | Lateral (§3.2), pestañas de página (subrayado con acento), pestañas de ficha, segmentado (selector de vista tabla/kanban), migas de pan, paginación. |
| **Toast** | Inferior izquierda (escritorio) / superior (móvil). Éxito 4 s, error persiste hasta cerrar, con "Deshacer" o "Reintentar" cuando aplica. Máx. 3 apilados. No se usan para errores de validación. |
| **Banner** | Mensajes de página persistentes: modo demostración, permisos limitados, importación en curso, suscripción (plataforma). |
| **Avatar y chip de usuario/equipo** | Iniciales con color derivado, foto de plataforma si existe. Chips de registro con icono de entidad, clicables. |
| **Insignia de estado** | Estado de lead/etapa/propuesta/salud con color categórico o semántico + texto. |
| **Estado vacío** | Ilustración lineal mínima o icono, título, una línea de explicación, acción primaria y secundaria (importar / cargar demo / leer ayuda). |
| **Esqueleto** | Réplica de la forma del contenido; se muestra a partir de 300 ms de espera para evitar parpadeos. |
| **Diálogo de confirmación** | Título como pregunta, consecuencia explícita, botón con verbo concreto ("Eliminar 12 leads"). Para acciones masivas destructivas > 50 registros o irreversibles, se exige escribir el número o el nombre. |
| **Asistente (stepper)** | Importación, conversión compleja, creación de pipeline, editor de automatización. Pasos visibles, guardado de progreso, volver sin perder datos. |
| **Editor de texto enriquecido** | Notas, comentarios, plantillas: negrita, listas, enlaces, menciones `@`, variables `{{ }}` en plantillas. Salida sanitizada. |
| **Carga de archivos** | Arrastrar/soltar, progreso, validación de tipo y tamaño, estado de escaneo. |

### 5.1. Reglas de consistencia de comportamiento

1. **Acción primaria** arriba a la derecha del encabezado de página; una sola por vista.
2. **Crear** desde listado abre modal de creación rápida con campos esenciales + "más campos"; al guardar, opción de "crear otro" y toast con enlace al nuevo registro.
3. **Editar** es en línea en fichas y paneles; no existe pantalla "Editar registro" salvo propuestas (editor dedicado) y configuración.
4. **Eliminar** mueve a papelera (recuperable 30 días, `D13`) con toast "Deshacer". La eliminación definitiva sólo existe en Configuración › Papelera para administradores.
5. **Acciones masivas** disponibles en todo listado canónico: asignar responsable, cambiar equipo, agregar/quitar etiquetas, cambiar estado/etapa (si aplica), exportar, eliminar. Se ejecutan en segundo plano si superan 200 registros, con notificación al terminar.
6. **Los cambios de responsable** piden confirmación opcional de "transferir también actividades abiertas y oportunidades relacionadas".
7. **Formatos** (fecha, número, moneda) siempre según preferencias del usuario; importes siempre con código o símbolo de moneda.
8. **Atajos globales**: `Ctrl/⌘ K` paleta, `C` crear, `/` buscar en la vista, `G` + letra navegar (G H inicio, G C clientes, G L leads, G O oportunidades, G P propuestas, G A agenda), `J/K` siguiente/anterior, `E` editar campo enfocado, `?` ayuda de atajos.

---

## 6. Patrones transversales de pantalla

### 6.1. Página de listado (patrón para todos los módulos)

```
Título del módulo [selector de vista guardada ▾]          [Importar] [Exportar] [+ Crear X]
[Pestañas rápidas: Todos · … · Míos]
[🔍 Buscar en la vista] [Filtros +] [chips de filtro…]      [Orden ▾] [Columnas] [Tabla|Kanban]
┌──────────────────────────────────────────────────────────────────────────────────────┐
│ ☐ Nombre ▲ │ Atributo │ Atributo │ Responsable │ Próx. actividad │ Actualizado       │
│ …                                                                                     │
└──────────────────────────────────────────────────────────────────────────────────────┘
N registros · totales                                   (barra de acciones masivas al seleccionar)
```

### 6.2. Ficha de registro (patrón para Empresa, Persona, Lead, Oportunidad, Propuesta, Servicio)

```
← Volver   [icono] Nombre del registro   [insignia estado/etapa]        [acciones contextuales] [⋯]
           Dato clave · Dato clave · Responsable (chip) · Equipo         [◀ ▶]
[Barra de progreso de etapas — sólo oportunidades y leads]
┌──────────────────────────────────────────────────────┬──────────────────────────────┐
│ Pestañas: Resumen · Actividad · <relacionadas> · Documentos · Historial │ Panel de atributos │
│                                                      │ ▸ Información principal      │
│ RESUMEN: próxima actividad · alertas (estancada,     │ ▸ Información comercial      │
│ vencimiento) · métricas clave del registro ·         │ ▸ Campos personalizados      │
│ relaciones principales · notas fijadas               │ ▸ Sistema (creado, modif.)   │
│                                                      │ Relaciones rápidas           │
│ ACTIVIDAD: compositor + línea de tiempo              │ (contactos, empresa, etc.)   │
└──────────────────────────────────────────────────────┴──────────────────────────────┘
```

- **Panel de atributos** a la derecha (320 px), editable en línea, secciones colapsables, orden definido por el diseño de formulario de la entidad (configurable en P2).
- **Pestaña Actividad** es la línea de tiempo unificada; es la pestaña por defecto en Empresa/Persona/Lead/Oportunidad.
- **Pestaña Historial** muestra el registro de auditoría filtrado (sólo con permiso de auditoría o de ver historial del registro).
- En móvil, el panel de atributos pasa a la pestaña "Datos".

### 6.3. Creación rápida

Modal de 1 columna con los campos esenciales de la entidad (definidos por módulo en §7) + campos obligatorios configurados + botón "Más campos". Detecta duplicados mientras se escribe (correo, teléfono, dominio, nombre) y ofrece "abrir existente".

### 6.4. Compositor de actividad (en línea de tiempo, panel y móvil)

Pestañas: **Nota · Llamada · Reunión · Correo · Tarea**.
- *Registrar* (pasado): llamada/reunión/correo con fecha (por defecto ahora), duración, resultado (catálogo configurable), participantes, descripción.
- *Programar* (futuro): tarea/llamada/reunión con fecha de vencimiento, responsable (por defecto yo), prioridad, recordatorio.
- Tras registrar una interacción, sugerencia inmediata **"¿Programar seguimiento?"** con fechas rápidas (mañana, en 3 días, próxima semana, fecha).
- Vínculos automáticos: el registro actual + sus relaciones principales (p. ej., registrar en una oportunidad vincula también su empresa y contacto principal).

### 6.5. Estados estándar

| Estado | Comportamiento estándar |
|---|---|
| **Carga inicial** | Esqueleto con la forma del contenido (listados: 8 filas; fichas: encabezado + panel). |
| **Carga parcial** | Esqueletos por tarjeta/widget; nada bloquea el resto de la página. |
| **Recarga / refetch** | Indicador lineal fino bajo el encabezado; el contenido anterior sigue visible. |
| **Vacío — primera vez** | Explica el módulo, acción primaria (crear), secundaria (importar o cargar demostración), enlace a ayuda. |
| **Vacío — por filtros** | "Ningún resultado con estos filtros" + "Limpiar filtros". |
| **Vacío — sin permiso de ver nada** | "Tu rol no permite ver X. Consultá a un administrador." Sin acciones de crear. |
| **Error de red / servidor** | Mensaje en el área afectada + "Reintentar"; conserva lo ya cargado. Incluye código de referencia (request id) para soporte. |
| **403 en ficha** | Página "No tenés acceso a este registro" con nombre del responsable si el usuario puede ver ese dato; sin filtrar existencia de registros a quien no corresponde. |
| **404** | "El registro no existe o fue eliminado" + enlace a papelera si tiene permiso. |
| **Conflicto de edición** | Si otro usuario modificó el campo, se muestra valor actual y opción de sobrescribir o conservar. |
| **Validación** | En línea por campo al salir del campo y al enviar; resumen al tope del formulario si hay más de 3 errores. |
| **Operación en segundo plano** | Banner o toast con progreso (importaciones, exportaciones, acciones masivas); notificación al terminar. |
| **Modo demostración** | Banner persistente "Estás viendo datos de demostración · Eliminar datos de demostración". |
| **Sin conexión (móvil)** | Banner "Sin conexión"; lectura de lo guardado en el dispositivo (hasta 7 días, se borra al cambiar de sesión); un cambio se rechaza al intentarlo con "Sin conexión: el cambio no se guardó" (no hay escritura sin conexión, `D17`). Una página no abierta antes muestra la página "Sin conexión". |

### 6.6. Confirmaciones y deshacer

| Acción | Tratamiento |
|---|---|
| Mover etapa, cambiar estado, completar actividad, archivar, eliminar (individual) | Sin confirmación; toast con **Deshacer** (10 s). |
| Eliminar en masa, cambiar responsable en masa, fusionar duplicados | Confirmación con resumen de impacto. |
| Marcar oportunidad ganada/perdida | Diálogo de cierre (datos requeridos), no confirmación genérica. |
| Enviar propuesta / correo | Vista previa + confirmación de destinatarios. |
| Cambios de permisos y roles | Confirmación con resumen de usuarios afectados. |
| Eliminar pipeline/etapa, estado de lead, campo personalizado con datos | Asistente que obliga a reasignar los registros afectados antes de eliminar. |
| Activar automatización | Resumen "esta regla afectará a N registros existentes que hoy cumplen las condiciones" (si aplica a existentes). |
| Fusión | Irreversible luego de 30 días (`D13`); antes, reversible por administrador. |

---

## 7. Pantallas por módulo (Bloque B)

Cada módulo hereda los patrones de §6; aquí sólo se detalla lo específico.

### 7.1. Inicio (Dashboard) — M01

- **Pantalla:** `/home`. Encabezado "Buen día, {nombre}" + resumen en una línea generado de los datos ("Tenés 4 actividades hoy, 2 vencidas y 3 oportunidades estancadas por $48.000").
- **Filtros de período:** esta semana, este mes, este trimestre, este año, personalizado + comparar con período anterior / mismo período del año anterior. Supervisores y gerencia: filtro de equipo, vendedor y pipeline.
- **Widgets** (detalle por rol en §8): KPIs, evolución comercial, distribución del pipeline, próximas actividades, pendientes y vencidas, oportunidades estancadas, objetivos (P2), renovaciones próximas (P2), propuestas pendientes, leads sin contactar.
- **Personalización:** P1 — mostrar/ocultar y reordenar widgets del tablero por defecto del rol. P2 — agregar widgets desde la biblioteca y configurar sus filtros; administradores definen el tablero por defecto de cada rol.
- **Acciones:** cada widget es accionable — completar actividad en línea, abrir la oportunidad estancada en panel, programar actividad desde la fila.
- **Estados:** organización sin datos → tablero de bienvenida con checklist de onboarding (§7.19) en lugar de KPIs en cero.

### 7.2. Clientes y contactos — M02

**Listado** `/customers`
- Pestañas: Todos · Empresas · Personas · Mis clientes (responsable = yo y estado `cliente`). Filtros rápidos: estado de relación, salud (P2), etiquetas, responsable, equipo, sector, ciudad/país, sin actividad en N días.
- Columnas por defecto: Nombre (icono de tipo), Tipo, Estado de relación, Empresa principal (personas) / N° contactos (empresas), Responsable, Equipo, Etiquetas, Última interacción, Próxima actividad, Oportunidades abiertas (importe).
- Acciones masivas: asignar responsable/equipo, etiquetas, cambiar estado de relación, exportar, fusionar (exactamente 2 seleccionados del mismo tipo), eliminar.
- Acceso secundario: *Duplicados* (`/customers/duplicates`) con contador.

**Ficha de Empresa** `/customers/:partyId`
- Encabezado: logo/iniciales, nombre, estado de relación, salud (P2), sector, ubicación, responsable, equipo. Acciones: Registrar actividad, Nueva oportunidad, Nueva propuesta (si hay oportunidad), Enviar correo (P2), ⋯ (transferir, fusionar, eliminar).
- Pestañas:
  - **Resumen**: próxima actividad, alertas (renovación próxima, sin actividad, oportunidad estancada), métricas (pipeline abierto, ganado últimos 12 meses, servicios activos, primera compra, cliente desde), contactos clave con roles, notas fijadas.
  - **Actividad**: línea de tiempo con opción "incluir contactos y sucursales".
  - **Contactos**: personas vinculadas con cargo, roles, vigencia (actual/anterior); acciones: vincular existente, crear contacto, marcar principal, editar roles, desvincular.
  - **Estructura**: árbol de grupo empresarial (matriz, filiales, sucursales, unidades de negocio) con navegación; acciones: definir empresa matriz, agregar sucursal/unidad.
  - **Oportunidades**: lista relacionada (abiertas primero) con totales.
  - **Propuestas**.
  - **Servicios** (P2): servicios contratados, vencimientos, renovaciones.
  - **Documentos**: archivos del registro y de sus oportunidades/propuestas (con origen).
  - **Historial**: auditoría del registro.
- Panel de atributos: datos principales (razón social, identificación fiscal, dominio web, sector, tamaño, teléfonos, correos, direcciones), información comercial (condiciones de pago, lista de precios, segmento, moneda e idioma preferidos, preferencias), campos personalizados, sistema.

**Ficha de Persona** — igual estructura; pestañas: Resumen, Actividad, Empresas (relaciones con cargo y roles por empresa), Oportunidades (como contacto o como cliente B2C), Propuestas, Servicios (si es cliente B2C), Documentos, Historial. Atributos: nombre, correos y teléfonos múltiples con principal, cargo actual, redes, idioma, consentimiento de comunicaciones (`D15`), dirección.

**Formularios / modales**
- Creación rápida de Empresa: nombre*, dominio web, sector, responsable (yo por defecto), equipo, etiquetas.
- Creación rápida de Persona: nombre*, apellido, correo, teléfono, empresa (selector con creación en línea), cargo, rol de contacto, responsable.
- Vincular persona–empresa: selector, cargo, departamento, roles, principal, fechas.
- Transferir: nuevo responsable/equipo + opciones de arrastre de oportunidades y actividades abiertas.

**Duplicados** `/customers/duplicates`
- Lista de pares/grupos sospechosos con puntuación y motivo (mismo correo, mismo dominio, nombre similar, misma identificación fiscal). Acciones: Comparar y fusionar, Descartar ("no son duplicados").
- **Pantalla de fusión:** comparación lado a lado, selección del registro sobreviviente y de cada valor de campo en conflicto, resumen de qué se trasladará (actividades, oportunidades, relaciones, documentos, etiquetas). Confirmación.

**Estados particulares:** empresa sin contactos → sugerencia "Agregar contacto"; persona sin empresa → indicador neutro (válido para B2C).

**Relaciones:** Leads (origen), Oportunidades, Propuestas, Servicios, Actividades, Comunicación, Duplicados, Importación.

### 7.3. Leads — M03

**Listado** `/leads`
- Vistas: Tabla (por defecto) y Kanban por estado. Pestañas rápidas: Abiertos (por defecto) · Míos · Sin asignar · Sin contactar > N h · Convertidos · Descartados.
- Columnas: Nombre, Empresa (texto), Correo, Teléfono, Fuente, Estado, Responsable, Equipo, Creado, Último contacto, Próxima actividad, Días en estado.
- Acciones masivas: asignar (manual o "repartir equitativamente" entre usuarios seleccionados), cambiar estado, descartar (pide motivo), etiquetas, exportar, eliminar.

**Ficha de Lead** `/leads/:id`
- Encabezado con barra de estados del ciclo de vida (clic para avanzar). Acciones: **Convertir** (primaria cuando está calificado; secundaria en otros estados abiertos), Descartar, Registrar actividad.
- Pestañas: Actividad (por defecto), Detalle de origen (fuente, campaña/medio si existe, formulario de origen), Duplicados posibles, Historial.
- Lead convertido: ficha en sólo lectura con banner "Convertido el {fecha} → Persona X · Empresa Y · Oportunidad Z" y enlaces.
- Lead descartado: banner con motivo y opción "Reabrir".

**Modal de conversión** (ver F01):
1. Persona: crear nueva (datos precargados) o vincular existente (sugerencias por coincidencia).
2. Empresa: crear nueva / vincular existente / sin empresa (B2C).
3. Oportunidad (opcional, activada por defecto si la organización lo configura): nombre sugerido, pipeline, etapa inicial, importe, moneda, fecha estimada.
4. Responsable y equipo para los nuevos registros (por defecto, los del lead).
5. Resumen: qué se crea, qué se vincula, qué se traslada (actividades, notas, documentos). Estado de relación resultante: **prospecto**.

**Modal de descarte:** motivo* (catálogo configurable), comentario.

**Captura de leads:** formulario rápido (móvil y escritorio) con nombre, empresa, correo, teléfono, fuente, nota. Formularios web públicos y API de captura son P3 (`D18`); la importación es la vía masiva en P1.

**Estados particulares:** lead sin actividad desde su creación → indicador "Sin contactar · 26 h".

**Relaciones:** Clientes (destino de conversión), Oportunidades, Actividades, Automatizaciones (asignación automática, P2), Reportes de conversión.

### 7.4. Oportunidades — M04

**Listado** `/opportunities`
- **Selector de pipeline** en el encabezado (recordado por usuario). Vista "Todos los pipelines" disponible sólo en Tabla.
- **Vistas:**
  - *Kanban* (por defecto): columnas por etapa abierta con contador, total y total ponderado; zonas de soltar "Ganada" y "Perdida" al pie al arrastrar.
  - *Tabla*: columnas Nombre, Cliente, Contacto principal, Etapa, Importe (moneda), Importe en moneda base, Probabilidad, Ponderado, Cierre estimado, Responsable, Equipo, Tipo, Días en etapa, Próxima actividad, Última actividad.
  - *Pipeline*: barras horizontales por etapa (cantidad, importe, ponderado, tasa de conversión entre etapas, tiempo medio en etapa) con clic para filtrar.
- Pestañas rápidas: Abiertas · Mías · Estancadas · Cierran este mes · Sin próxima actividad · Ganadas · Perdidas.
- Acciones masivas: responsable/equipo, etapa (dentro del mismo pipeline), fecha de cierre, etiquetas, exportar, eliminar.

**Ficha de Oportunidad** `/opportunities/:id`
- Encabezado: nombre, cliente (chip), importe y moneda, etapa, probabilidad, cierre estimado, responsable. Barra de etapas clicable. Acciones: **Marcar ganada**, **Marcar perdida**, Nueva propuesta, Registrar actividad, ⋯ (cambiar pipeline, duplicar, transferir, eliminar).
- Indicadores: "Estancada · 21 días en Negociación (máx. 14)" y "Sin próxima actividad".
- Pestañas: Actividad, Contactos (roles en la oportunidad: decisor, influyente…), Propuestas, Historial de etapas (línea de tiempo con duración por etapa), Documentos, Historial.
- Panel de atributos: datos de venta (importe, moneda, probabilidad —por defecto la de la etapa, editable si el rol lo permite—, cierre estimado, tipo, fuente, lead de origen), campos personalizados, sistema.

**Modales**
- Creación rápida: nombre*, cliente* (empresa o persona, con creación en línea), contacto principal, pipeline*, etapa*, importe, moneda (por defecto la del cliente o la base), cierre estimado, responsable, equipo.
- **Campos obligatorios de etapa** (P2 configurables; P1 sólo los del sistema): al mover a una etapa que los exige, mini-formulario.
- **Cerrar como ganada**: fecha de cierre (hoy), importe final, propuesta aceptada (si existe), "Marcar cliente como cliente" (según `D03`), "Registrar servicios contratados" (P2, abre F08).
- **Cerrar como perdida**: motivo* (catálogo), competidor (si se configura como campo), comentario, "programar recontacto" opcional.
- Reabrir: elige etapa abierta; queda en historial.

**Pronóstico** `/opportunities/forecast` (P1 básico; P2 completo con E12)
- Tabla por período (mes/trimestre) × responsable/equipo: Ganado, Comprometido (etapas configuradas como "compromiso"), Ponderado, Pipeline total, Objetivo (P2), Brecha.
- Clic en celda → oportunidades que la componen. Ajuste manual de pronóstico por supervisor (P2, `D10`).

**Relaciones:** Clientes, Leads, Propuestas, Actividades, Renovaciones (oportunidades de tipo renovación), Objetivos, Reportes, Automatizaciones.

### 7.5. Pipelines (configuración) — M04/M19

`/settings/pipelines`
- Lista de pipelines (nombre, N etapas, oportunidades abiertas, predeterminado, equipos que lo usan). Acciones: crear, duplicar, archivar, reordenar.
- **Editor de pipeline**: lista ordenable de etapas con nombre (es/en), probabilidad %, tipo (abierta / ganada / perdida — las de cierre son fijas y únicas), días máximos antes de "estancada", campos obligatorios al ingresar (P2), color de la paleta categórica, marca "compromiso" para pronóstico.
- Disponibilidad por equipo (opcional): qué equipos pueden usar el pipeline.
- **Eliminar etapa con oportunidades**: asistente para moverlas a otra etapa. Archivar pipeline exige que no tenga oportunidades abiertas o moverlas a otro pipeline con mapeo de etapas.
- Vista previa del Kanban mientras se edita.

### 7.6. Propuestas — M05

**Listado** `/proposals`
- Pestañas: Todas · Borradores · Pendientes de aprobación (con contador para aprobadores) · Enviadas · Por vencer (7 días) · Aceptadas · Rechazadas/Vencidas.
- Columnas: Número, Título, Cliente, Oportunidad, Versión, Estado, Total (moneda), Vence, Responsable, Enviada, Última actualización.

**Editor de propuesta** `/proposals/:id/edit` (pantalla dedicada, no modal)
```
[← Oportunidad X]  PR-0042 · Versión 2 (borrador)   [Vista previa PDF] [Guardar] [Enviar a aprobación | Enviar]
┌────────────────────────────────────────────────────┬──────────────────────────────┐
│ Cliente · Contacto · Moneda · Lista de precios      │ Resumen                      │
│ Validez hasta · Plantilla                          │ Subtotal                     │
│ ── Líneas ──────────────────────────────────────── │ Descuentos                   │
│ ⠿ Sección "Implementación"                         │ Total                        │
│ ⠿ Producto · Desc. · Cant. · Unidad · Precio · Dto · Total │ Margen de descuento vs. regla │
│ [+ Producto del catálogo] [+ Paquete] [+ Concepto libre] [+ Sección] │ Estado de aprobación │
│ ── Condiciones comerciales (plantilla editable) ─── │ Historial de versiones       │
│ ── Notas para el cliente ───────────────────────── │                              │
└────────────────────────────────────────────────────┴──────────────────────────────┘
```
- Precio sugerido según lista de precios del cliente/segmento y vigencia; edición del precio permitida según permiso; descuento por línea y global; paquetes se insertan como línea agrupada (expandible).
- Indicador si la propuesta requiere aprobación (por regla: descuento > X %, total > Y) antes de permitir enviar.
- Vista previa PDF en panel; generación final en segundo plano.

**Ficha de propuesta** `/proposals/:id`
- Encabezado: número, cliente, oportunidad, estado, total, vencimiento. Acciones según estado: Editar (crea nueva versión si ya fue enviada), Enviar a aprobación, Aprobar/Rechazar (aprobadores), Enviar al cliente (correo con PDF — P2 vía Comunicación; en P1 descarga del PDF y registro manual de envío), Registrar aceptación, Registrar rechazo, Duplicar, Retirar.
- Pestañas: Contenido (vista de la versión actual), Versiones (lista con comparación entre versiones: líneas agregadas/quitadas/modificadas), Aprobaciones (solicitudes, decisiones, comentarios), Actividad, Historial.

**Modales**
- Nueva propuesta (desde oportunidad): plantilla, moneda (de la oportunidad), validez (por defecto configurada), copiar líneas de otra propuesta (opcional).
- Solicitar aprobación: aprobador(es) según regla, comentario.
- **Registrar aceptación**: fecha, persona que aceptó, adjunto de evidencia opcional, checkbox "Marcar oportunidad como ganada" (activo por defecto si la configuración lo indica), "Marcar otras propuestas abiertas de esta oportunidad como sustituidas".
- Registrar rechazo: motivo, comentario, "mantener oportunidad abierta / marcar perdida".

**Estados:** versión enviada no editable (banner "Esta versión fue enviada el … Editar crea la versión 3"); propuesta vencida → acción "Renovar validez" (nueva versión).

**Relaciones:** Oportunidad (obligatoria), Cliente, Catálogo, Plantillas, Aprobaciones, Comunicación, Servicios contratados (las líneas aceptadas pueden originar servicios, P2).

### 7.7. Catálogo comercial — M06

**Listado** `/catalog` — pestañas:
- *Productos y servicios*: Nombre, Código, Tipo (producto/servicio), Categoría, Unidad, Precio en lista predeterminada, Monedas disponibles, Activo. Filtros por categoría, tipo, activo.
- *Paquetes*: nombre, componentes, precio (suma o precio fijo), activo.
- *Listas de precios*: nombre, moneda, asignación (predeterminada / segmentos / clientes), vigencia, N productos.
- *Descuentos*: reglas configurables (alcance: producto, categoría, lista, segmento o cliente; tipo % o importe; vigencia; máximo permitido sin aprobación por rol).
- Categorías: árbol administrable desde un panel lateral del listado.

**Ficha de producto** `/catalog/products/:id`: datos, descripción enriquecida (usada en propuestas), precios por lista y moneda con vigencias (tabla editable: precio base + precios temporales con fechas), paquetes que lo contienen, uso (propuestas recientes, servicios contratados), historial.

**Editor de lista de precios**: tabla de productos con precio por moneda, carga masiva por porcentaje sobre la lista base, vigencia, asignación a segmentos/clientes.

**Confirmaciones:** desactivar producto usado en propuestas abiertas → aviso con cantidad; no se elimina, se desactiva.

### 7.8. Actividades y agenda — M07

`/activities` — vistas:
- **Mi día** (por defecto): secciones *Vencidas*, *Hoy*, *Próximas (7 días)*, *Sin fecha*. Cada fila: checkbox completar, tipo, asunto, registro vinculado (chip), hora, prioridad. Completar una llamada/reunión abre mini-formulario de resultado + sugerencia de seguimiento.
- **Lista**: tabla filtrable (tipo, estado, responsable, prioridad, vencimiento, registro vinculado, categoría, creada por, asignada por).
- **Calendario**: día/semana/mes; supervisores pueden superponer calendarios de su equipo; arrastrar para reprogramar.
- Filtros rápidos: Mías · Asignadas por mí · Equipo · Vencidas · Completadas.

**Panel de actividad** `/activities/:id` (no tiene ficha completa): tipo, asunto, estado, fechas, responsable, participantes (usuarios y personas), registros vinculados, descripción, resultado, recordatorios, recurrencia, comentarios (P2), historial.

**Modal de creación**: tipo*, asunto*, vínculo(s) a registros, fecha/hora o vencimiento, duración, responsable (yo), prioridad, recordatorio (por defecto de la organización), recurrencia (diaria, semanal, mensual, personalizada; fin por fecha o N repeticiones), plantilla (rellena asunto, descripción, duración, categoría).

**Recurrentes:** al editar/eliminar una ocurrencia: "Sólo esta · Esta y las siguientes · Todas".

**Indicadores**: contador de vencidas en navegación lateral y en Inicio.

**Relaciones:** cualquier registro comercial, Calendario, Notificaciones (recordatorios), Automatizaciones (actividades creadas por reglas), Sincronización de calendario (P3, `D19`).

### 7.9. Servicios y renovaciones — M08 (P2)

`/renewals` — pestañas:
- **Próximas renovaciones**: lista ordenada por vencimiento con agrupación (vencidas, 30, 60, 90 días): cliente, servicio, vence, importe recurrente, responsable, estado de renovación (pendiente, en gestión, renovada, no renovada), oportunidad de renovación (si existe), salud del cliente.
- **Servicios contratados**: todos los servicios con filtros por estado (activo, por vencer, vencido, cancelado), producto, cliente, responsable.
- **Historial**: renovaciones cerradas con resultado y variación de importe.

**Ficha de servicio**: cliente, producto/servicio del catálogo o concepto, origen (oportunidad/propuesta), inicio, fin, período de renovación, tipo de renovación (manual/automática informativa), importe y moneda, estado, historial de renovaciones, actividades.

**Acciones**: Iniciar renovación (crea oportunidad de tipo renovación en pipeline configurado, con importe actual), Registrar renovación directa (sin oportunidad: nuevo período), Marcar no renovado (motivo), Crear oportunidad de upselling/cross-selling.

**Ficha de cliente** incorpora pestaña *Servicios* y la **salud** del cliente con su explicación ("En riesgo: renovación vencida hace 12 días; sin interacción en 60 días").

**Configuración**: alertas de vencimiento (días de anticipación), pipeline para renovaciones, reglas de salud.

### 7.10. Objetivos — M09 (P2)

`/reports/goals`
- **Listado** por período: objetivo, métrica, asignado (usuario/equipo), meta, avance (barra con marcador de "esperado a la fecha"), proyección al cierre, estado (en camino / en riesgo / alcanzado).
- **Crear objetivo** (asistente): métrica (importe ganado, cantidad de oportunidades ganadas, nuevas oportunidades, leads convertidos, actividades completadas por tipo, renovaciones), período (mes/trimestre/año, recurrente), asignación (individual: varios usuarios a la vez con la misma meta o metas distintas; equipo), filtros (pipeline, tipo de oportunidad), moneda.
- **Detalle de objetivo**: evolución acumulada vs. lineal esperada, contribución por miembro (si es de equipo), oportunidades que suman.
- Permisos: crear objetivos para su equipo (supervisores) u organización (gerencia).

### 7.11. Reportes — M10

`/reports` — navegación interna por secciones (columna izquierda dentro de la página en escritorio, selector en móvil):
- **Resumen comercial**: KPIs con comparativa, evolución de ganado/creado, embudo.
- **Pipeline y conversión**: pipeline por etapa, conversión entre etapas, tiempo medio por etapa, velocidad del ciclo, conversión de leads por fuente, tiempo lead→oportunidad→ganada.
- **Rendimiento**: tabla por vendedor/equipo (creadas, ganadas, importe, tasa de cierre, ticket medio, ciclo medio, actividades) con ranking y comparativa.
- **Actividad**: actividades por tipo, responsable y resultado; vencidas; cobertura (registros sin actividad).
- **Pérdidas y descartes**: motivos de pérdida y de descarte por período, etapa de pérdida, vendedor.
- **Objetivos** (P2) y **Pronóstico** (P2).
- **Renovaciones** (P2): tasa de renovación, importe renovado, churn por servicios no renovados.
- **Mis reportes / Biblioteca** (P2): reportes guardados con constructor acotado (entidad, métrica, agrupación por hasta 2 dimensiones, filtros, tipo de gráfico), compartibles por equipo/organización, fijables como widget de Inicio.
- Comunes: filtros de período con comparativa, equipo, vendedor, pipeline, moneda de visualización (base). Exportar a CSV/XLSX (datos) respetando permisos. Toda cifra es clicable hacia el listado de registros.
- Nota visible de conversión: "Importes convertidos a {moneda base} con tasa {política}".

### 7.12. Comunicación — M12 (P2)

`/communication`
- **Correos**: lista de hilos enviados y recibidos registrados en el CRM (no es una bandeja de entrada general): asunto, participantes, registros vinculados, último mensaje, aperturas/clics (si está habilitado). Filtros: míos, enviados, recibidos, sin vincular.
- **Hilo** (panel): mensajes, vínculos (editar), responder (con plantilla), registrar en otro registro.
- **Plantillas**: personales y compartidas, por categoría, con variables (`{{persona.nombre}}`, `{{oportunidad.importe}}`…), vista previa con un registro real, idioma.
- **Redactor** (modal desde cualquier ficha o desde Comunicación): para, cc, cco (sugerencias de contactos del registro), plantilla, asunto, cuerpo enriquecido, adjuntar documentos del registro o la propuesta (PDF), seguimiento de apertura (si está habilitado), programar envío, "crear tarea de seguimiento si no responde en N días".
- **Secuencias** (P2, construidas en E11): ver §7.13.
- Errores: rebotes y fallos de envío visibles en el hilo y notificados al remitente.

### 7.13. Automatizaciones — M11 (P2)

`/automations` — pestañas:
- **Reglas**: nombre, disparador, entidad, estado (activa/pausada/borrador/con errores), ejecuciones 7 días, errores, última ejecución, creada por.
- **Secuencias**: nombre, pasos, inscritos activos, completados, salidas por respuesta/conversión.
- **Asignación de leads**: reglas de reparto (round-robin entre usuarios/equipo, por condiciones como fuente o país, con respeto de ausencias opcional `D20`).
- **Ejecuciones**: historial global con filtros por regla, estado (éxito, omitida por condiciones, error), registro afectado; detalle con cada paso y error.

**Editor de regla** `/automations/rules/:id` (formulario estructurado vertical, no lienzo libre):
```
1. CUANDO   [Entidad ▾] [Evento ▾: creado / actualizado / campo cambia / etapa cambia / estado cambia /
             fecha relativa: N días antes|después de {campo fecha} / programado]
2. SI       [Grupo de condiciones: campo · operador · valor] [+ condición] [+ grupo O]
3. ENTONCES [Acción: crear tarea · asignar responsable · cambiar campo · agregar etiqueta ·
             notificar usuario/rol/responsable · enviar correo con plantilla (con E10) ·
             inscribir en secuencia] [+ acción] (con demora opcional)
4. OPCIONES [Aplicar a registros existentes que ya cumplen] [Límite de ejecuciones por registro]
[Probar con un registro…]  [Guardar borrador]  [Activar]
```
- **Probar**: simula contra un registro elegido mostrando qué haría, sin ejecutar.
- Validaciones: detección de ciclos simples (una regla que cambia el campo que la dispara), acciones sobre campos sin permiso del creador.
- **Editor de secuencia**: pasos ordenados (esperar N días hábiles → tarea / correo con plantilla / notificar), condiciones de salida (respondió, cambió de etapa, convertido, manual), horario de envío.

### 7.14. Notificaciones — M13

- **Bandeja** (panel desde el encabezado): pestañas Todas · No leídas · Menciones (P2) · Asignaciones. Agrupación por día; notificaciones agregadas ("5 leads te fueron asignados"). Acciones por ítem: abrir, marcar leída/no leída, posponer (P2); global: marcar todas como leídas. Página completa `/notifications` para historial.
- **Preferencias** (`/settings/me/notifications`): matriz tipo de evento × canal (en la app, correo, push P2) con frecuencia (inmediata, resumen diario, resumen semanal, desactivada). Horario silencioso (P2).
- **Push web** (P2): solicitud de permiso del navegador sólo tras una acción explícita del usuario.

### 7.15. Equipos y usuarios — M18

`/settings/users`
- **Usuarios del CRM**: lista de miembros de la organización con acceso al CRM (dato de plataforma) + datos propios del CRM: rol del CRM, equipos, supervisor de, estado (activo/sin acceso), último acceso. Acciones: asignar rol, agregar a equipos, transferir registros, ver permisos efectivos. Invitar usuarios, desactivarlos y asignar roles globales se hace **en la plataforma** (enlace profundo, `DP03`/`DP07`). La columna "Rol en la plataforma" es informativa: el acceso a los datos del CRM lo define sólo el rol del CRM (`D37`). Los usuarios con acceso pero sin rol del CRM aparecen destacados como "Pendiente de rol".
- **Equipos** `/settings/teams`: lista (nombre, supervisores, miembros, registros asociados). Ficha de equipo: miembros con rol en el equipo (miembro/supervisor), pipelines habilitados, objetivos (P2). Un usuario puede pertenecer a varios equipos (`S05`).
- **Transferencias masivas**: asistente — origen (usuario/equipo), qué transferir (leads, clientes, oportunidades abiertas, actividades abiertas, propuestas abiertas, servicios), filtros, destino (usuario, equipo, reparto equitativo), vista previa de cantidades, ejecución en segundo plano, registro en auditoría.
- Baja de usuario en plataforma → banner en CRM "N registros siguen a cargo de un usuario sin acceso" con acceso directo a transferir.

### 7.16. Roles y permisos — M18

`/settings/roles`
- **Roles**: lista con usuarios asignados. Plantillas iniciales: Vendedor, Supervisor, Gerencia, Administrador del CRM, Sólo lectura.
- **Editor de rol**: matriz **módulo × acción** con selector de **alcance** por celda (ninguno, propios, equipo, organización):

| Módulo | Ver | Crear | Editar | Eliminar | Exportar | Importar | Asignar/transferir |
|---|---|---|---|---|---|---|---|
| Clientes y contactos | Equipo ▾ | ✓ | Propios ▾ | Ninguno ▾ | Ninguno ▾ | ✗ | Propios ▾ |
| … | | | | | | | |

  más permisos especiales por módulo (p. ej., *editar probabilidad*, *editar precios en propuestas*, *aprobar propuestas*, *ver auditoría*, *gestionar automatizaciones*, *configurar pipelines*, *ver campos sensibles*).
- **Excepciones por usuario** `/settings/roles/overrides`: concede o restringe permisos puntuales a un usuario sobre su rol, con fecha de vencimiento opcional y motivo.
- **Compartir registro** (desde la ficha, ⋯ › Compartir): otorga a un usuario o equipo acceso de lectura o edición a un registro concreto fuera de su alcance.
- **Permisos efectivos**: herramienta "¿Qué puede hacer X?" que muestra el resultado consolidado (rol + excepciones + equipos) y "¿Por qué X ve este registro?".
- **Datos sensibles y exportaciones**: qué campos son sensibles (enmascarados sin permiso), límites de exportación, si las exportaciones requieren aprobación (`D14`).
- Todos los cambios quedan en auditoría.

### 7.17. Configuración — M19

`/settings` con navegación propia en columna (mapa en §2.2). Patrones:
- **Listas configurables** (estados de lead, fuentes, motivos de pérdida/descarte, roles de contacto, sectores, segmentos, categorías de actividad, resultados de llamada): tabla ordenable con etiqueta es/en, activo, en uso (N). Eliminar con uso → reemplazar por otro valor.
- **Campos personalizados** `/settings/fields/:entity`: lista por entidad, tipos de campo (§5), opciones, valor por defecto, ayuda, obligatorio (siempre / por etapa / por tipo — P2), sensible, visible en creación rápida, sección del formulario. Cambio de tipo sólo entre tipos compatibles.
- **Formularios** (P2): orden y secciones del panel de atributos y de la creación rápida por entidad (y por tipo de registro cuando aplique).
- **Vistas compartidas** (P2): administración de vistas de equipo/organización.
- **Plantillas de propuesta**: editor visual acotado (logo, colores de marca, tipografía de una lista, encabezado/pie, bloques de portada, presentación, líneas, condiciones, firma) con vista previa en PDF. Plantillas de condiciones comerciales reutilizables. Numeración (prefijo, siguiente número).
- **Monedas**: moneda base (cambio sólo con asistente y advertencias, `D09`), monedas habilitadas, tasas de cambio (manuales con fecha; automáticas en P2).
- **Plantilla sectorial**: aplicar paquete de configuración (agencia, consultora, estudio profesional, software, capacitación) en el onboarding o luego (sólo agrega, no elimina).

### 7.18. Auditoría — M17

`/settings/audit` (permiso *ver auditoría*)
- Tabla: fecha/hora, actor (usuario, sistema, automatización, importación, API), acción, entidad y registro, resumen del cambio, IP. Filtros: período, actor, acción, entidad, registro, categoría (datos, permisos, administración, seguridad, automatización, exportación).
- Detalle (panel): valores anteriores y nuevos por campo, contexto (request id, origen, regla de automatización), registro relacionado.
- Exportar resultado (acción auditada en sí misma).
- Sin acciones de edición o eliminación. Retención según `D12`.
- **Eventos de seguridad**: vista filtrada de eventos de acceso (provistos por plataforma, `DP06`) y eventos propios del CRM (exportaciones grandes, denegaciones reiteradas, cambios de permisos).

### 7.19. Importación y exportación — M16

**Importación** (asistente desde cualquier listado › Importar o `/settings/imports/new`):
1. **Archivo**: CSV o XLSX (hoja a elegir), entidad destino (clientes-empresas, personas, leads, oportunidades, actividades), descarga de plantilla de ejemplo.
2. **Mapeo**: columnas del archivo ↔ campos (nativos y personalizados) con sugerencia automática por nombre; transformaciones simples (separar nombre completo, formato de fecha, separador decimal, valores de lista ↔ opciones, usuario por correo); guardar mapeo como plantilla.
3. **Duplicados y actualización**: clave de coincidencia (correo, dominio, identificación fiscal, ID externo, ID del CRM) y estrategia (crear sólo nuevos / actualizar existentes / crear y actualizar; omitir vacíos al actualizar).
4. **Validación y previsualización**: resumen (N a crear, N a actualizar, N con errores, N omitidas), tabla con filas y errores por celda, posibilidad de corregir valores en la vista o descargar errores.
5. **Opciones**: responsable/equipo por defecto, etiqueta de importación (para encontrar los registros luego).
6. **Ejecución** en segundo plano con progreso; notificación al terminar.
- **Historial** `/settings/imports`: archivo, entidad, usuario, fecha, resultado, descarga del reporte de errores, **deshacer importación** (elimina los registros creados por ella si no fueron modificados después, dentro de 7 días, `D21`).

**Exportación**: desde cualquier listado con la vista/filtros actuales; elige columnas (las visibles o todas las permitidas) y formato (CSV/XLSX). Pequeñas (< 5.000 filas) inmediatas; mayores en segundo plano con enlace de descarga con vencimiento. Campos sensibles excluidos sin permiso. Límites y aprobación según configuración. Todo queda en auditoría.

### 7.20. Onboarding, demostración y ayuda — M21

- **Primer ingreso del administrador**: asistente de 4 pasos — datos comerciales (moneda base, zona horaria, año fiscal), plantilla sectorial, equipos y roles de usuarios, cargar datos (importar / demostración / empezar vacío).
- **Checklist de inicio** en Inicio (vendedor y administrador con tareas distintas), descartable.
- **Datos de demostración**: conjunto realista coherente con la plantilla sectorial; marcados y eliminables en un paso; banner de modo demostración.
- **Ayuda contextual**: icono (?) en encabezados de página y campos complejos (probabilidad, estancada, alcance), panel de ayuda con artículo de la pantalla actual, recorridos guiados breves por módulo en el primer uso.

### 7.21. Preferencias personales

`/settings/me`: idioma, zona horaria, formato de fecha/número (por defecto de la configuración regional), tema, densidad, pipeline predeterminado, página de inicio, notificaciones, firma de correo (P2), enlaces a seguridad de cuenta en la plataforma.

---

## 8. Dashboard por rol

Cada cifra de un widget corresponde a un indicador con ficha en [indicadores.md](indicadores.md) (`D11`). La correspondencia exacta widget → indicador por rol está en [indicadores.md §4](indicadores.md#4-uso-por-widget-y-rol). Los KPIs muestran la leyenda de alcance ("Datos de tu alcance") y el enlace a los registros excluidos por datos incompletos.

| Widget | Vendedor | Supervisor | Gerencia | Administrador |
|---|---|---|---|---|
| Resumen en una línea | Propio | Equipo | Organización | Organización + estado de configuración |
| KPIs | Pipeline abierto, ganado en período, tasa de cierre, actividades completadas | + por vendedor (selector) | Ganado vs. período anterior, pipeline, ponderado, ciclo medio, conversión de leads | Usuarios activos, importaciones recientes, errores de automatización (P2) |
| Evolución comercial | Ganado propio por semana/mes | Equipo, apilado por vendedor | Organización, comparativa interanual | — |
| Distribución del pipeline | Mis oportunidades por etapa | Equipo por etapa | Por pipeline y etapa | — |
| Próximas actividades | Mías (hoy y mañana) | Mías | Mías | Mías |
| Pendientes y vencidas | Mías | Del equipo por vendedor | Resumen por equipo | — |
| Oportunidades estancadas | Mías | Del equipo | Top por importe | — |
| Objetivos (P2) | Mi avance | Equipo y miembros | Equipos | — |
| Propuestas pendientes | Mías por vencer / sin respuesta | Pendientes de mi aprobación | Importe en propuestas abiertas | — |
| Leads | Sin contactar asignados a mí | Sin asignar / sin contactar del equipo | Conversión por fuente | — |
| Renovaciones (P2) | Mis próximas 30 días | Equipo | Importe por renovar en el trimestre | — |
| Salud de configuración | — | — | — | Usuarios sin rol, registros de usuarios sin acceso, pipelines sin uso, errores de importación |

Cada widget responde una pregunta y conduce a una acción (abrir lista filtrada, completar, programar, aprobar).

---

## 9. Flujos de usuario (Bloque C)

Formato: **disparador → pasos → resultado**, seguido de fricciones detectadas y la simplificación aplicada.

### F01. Captar un lead y convertirlo
1. Entrada: creación rápida (+ › Lead), móvil, importación o (P2) asignación automática.
2. El lead queda en *Nuevo*, responsable asignado (manual, reparto o regla) → notificación al responsable.
3. Responsable registra primer intento de contacto desde la ficha → el estado pasa a *En contacto* (sugerido automáticamente al registrar la primera interacción, confirmable).
4. Califica (*Calificado*) y pulsa **Convertir** → modal de conversión (§7.3): persona, empresa, oportunidad, responsable.
5. Resultado: persona y empresa en estado *prospecto*, oportunidad en etapa inicial, actividades/notas/documentos del lead vinculados a los nuevos registros, lead en *Convertido* (sólo lectura) con enlaces.
- **Fricciones:** duplicar datos ya existentes; olvidar crear la oportunidad; perder el historial del lead.
- **Simplificación:** coincidencias sugeridas en el modal (vincular en lugar de crear), oportunidad activada por defecto según configuración, traspaso automático del historial, conversión en un solo paso desde el Kanban de leads (soltar en *Convertido* abre el modal).

### F02. Crear una empresa y asociar contactos
1. + › Empresa (o desde listado) → nombre, dominio, sector, responsable. Detección de duplicados por nombre/dominio mientras se escribe.
2. En la ficha, pestaña Contactos → "Agregar contacto": buscar persona existente o crear nueva en el mismo panel (nombre, correo, cargo, roles).
3. Marcar contacto principal; definir roles (decisor, técnico…).
4. Opcional: Estructura → definir matriz o agregar sucursal.
- **Fricciones:** cargar contactos uno a uno; asociar personas que ya existen en otra empresa.
- **Simplificación:** "agregar varios" (filas rápidas nombre/correo/cargo); al crear persona con correo del dominio de la empresa, se sugiere la empresa automáticamente; una persona puede quedar vinculada a varias empresas sin duplicarla.

### F03. Crear una oportunidad y moverla por el pipeline
1. Desde ficha de cliente (precompleta cliente y contacto), desde Oportunidades (+) o desde conversión de lead.
2. Completa nombre (sugerido "{Cliente} – {tipo}"), pipeline, etapa, importe, moneda, cierre estimado.
3. Programa la próxima actividad (sugerencia inmediata tras crear).
4. Avanza etapas arrastrando en Kanban o clic en la barra de etapas; si la etapa exige campos, mini-formulario; cada cambio queda en el historial de etapas con duración.
5. Si supera el límite de días de la etapa → indicador de **estancada** (K12) + notificación (según preferencias). Si no tiene próxima actividad → indicador separado **sin próxima actividad** (K13). Son condiciones independientes ([indicadores.md](indicadores.md)).
- **Fricciones:** oportunidades sin próxima actividad; probabilidades irreales; importes en monedas distintas.
- **Simplificación:** sugerencia de próxima actividad al crear y al mover etapa; probabilidad heredada de la etapa; moneda por defecto del cliente; importe en moneda base visible.

### F04. Crear y enviar una propuesta
1. En la oportunidad → **Nueva propuesta** → elige plantilla (moneda heredada, lista de precios del cliente).
2. Agrega productos/paquetes del catálogo (precio sugerido según lista y vigencia) o conceptos libres; descuentos por línea o global; condiciones de plantilla.
3. Si supera reglas de descuento/importe → **Enviar a aprobación** → aprobador recibe notificación → aprueba/rechaza con comentario (rechazo vuelve a borrador).
4. **Enviar**: P1 — generar PDF, descargar y registrar envío (crea actividad "Propuesta enviada"); P2 — enviar por correo desde el CRM con plantilla y PDF adjunto, registro automático.
5. La versión queda inmutable; seguimiento automático sugerido ("recordar si no hay respuesta en 5 días").
- **Fricciones:** re-tipear datos del cliente; esperar aprobación sin visibilidad; editar después de enviar.
- **Simplificación:** todo precompletado desde la oportunidad; estado de aprobación visible en el editor y en la bandeja del aprobador; "editar" sobre enviada crea nueva versión con diff.

### F05. Registrar una interacción
1. Desde cualquier ficha, panel, Mi día o móvil → compositor → Llamada/Reunión/Correo.
2. Fecha (ahora), duración, resultado, notas, participantes; vínculos automáticos al registro y sus relaciones principales.
3. Al guardar → sugerencia de seguimiento (F06). Si el registro es un lead en *Nuevo/Pendiente*, sugiere pasar a *En contacto*.
- **Fricción:** registrar después de la reunión desde el teléfono; elegir a qué registro vincular.
- **Simplificación:** botón flotante "Registrar" en móvil con búsqueda del cliente en un paso; actividad programada que se "completa" se convierte en la interacción (no se carga dos veces).

### F06. Programar un seguimiento
1. Desde la sugerencia post-interacción, el compositor (Tarea/Llamada/Reunión) o la tarjeta Kanban (icono de calendario).
2. Fechas rápidas o calendario; responsable (yo o asignar a otro → notificación); recordatorio.
3. Aparece en Mi día, calendario y como "próxima actividad" del registro.
- **Simplificación:** fechas rápidas de un clic; plantillas de actividad; P2: seguimientos automáticos por vencimiento (si una tarea vence sin completarse, notificar o reprogramar según regla).

### F07. Cerrar una oportunidad ganada o perdida
1. **Ganada:** "Marcar ganada" (o arrastrar a zona Ganada, o aceptar propuesta con la opción activa) → diálogo: fecha, importe final, propuesta aceptada, marcar cliente como *cliente* (según `D03`), registrar servicios contratados (P2).
2. **Perdida:** "Marcar perdida" → motivo obligatorio, comentario, recontacto opcional (crea tarea futura).
3. Resultado: estado, fecha y usuario en historial; actividades abiertas de la oportunidad → pregunta "cancelar / mantener"; notificaciones a supervisores (según preferencias); impacto en objetivos y reportes.
- **Fricción:** cierres sin motivo; datos de cliente desactualizados al ganar.
- **Simplificación:** el cierre es un único diálogo con lo necesario; el registro de servicios contratados se ofrece en el mismo flujo.

### F08. Registrar un servicio contratado (P2)
1. Desde el cierre ganado (opción), desde la propuesta aceptada ("crear servicios desde líneas") o desde la ficha del cliente › Servicios › Agregar.
2. Por cada servicio: producto/concepto, inicio, duración o fin, renovación (manual/automática informativa, período), importe recurrente y moneda, responsable de cuenta.
3. El cliente pasa/permanece en estado *cliente*; se programan las alertas de vencimiento.
- **Simplificación:** precarga desde líneas de la propuesta aceptada (selección de qué líneas son servicios recurrentes).

### F09. Gestionar una renovación (P2)
1. N días antes del vencimiento (configurable) → notificación al responsable y aparición en *Próximas renovaciones* e Inicio.
2. Acción **Iniciar renovación** → oportunidad de tipo *renovación* en el pipeline configurado con importe actual y vínculo al servicio.
3. Se gestiona como cualquier oportunidad (propuesta, actividades).
4. Ganada → nuevo período del servicio (fechas extendidas, importe actualizado) e historial; perdida → servicio *no renovado* con motivo; salud del cliente recalculada.
5. Alternativa: **Registrar renovación directa** para renovaciones sin negociación.
- **Simplificación:** renovaciones directas en un clic; posibilidad de crear oportunidad de upselling desde la misma pantalla.

### F10. Consultar rendimiento comercial
1. Gerencia/supervisor → Inicio (estado inmediato) o Reportes › Rendimiento.
2. Período + comparativa; filtro por equipo/vendedor/pipeline.
3. Detecta desvío (p. ej., tasa de cierre baja de un vendedor) → clic en cifra → listado de oportunidades → abre panel → acción (comentar/mencionar en P2, reasignar, programar revisión).
- **Simplificación:** toda cifra navega a sus registros; vistas guardadas de reportes con filtros (P2).

### F11. Crear y ejecutar una automatización (P2)
1. Automatizaciones › Nueva regla → plantilla sugerida (p. ej., "Crear tarea de seguimiento al pasar a Propuesta enviada") o en blanco.
2. Cuando / Si / Entonces (§7.13) → Probar con un registro → Guardar borrador → Activar (con aviso de alcance).
3. Ejecución: eventos del sistema disparan la regla en segundo plano; las acciones quedan en la línea de tiempo como "Automatización: {nombre}" y en auditoría.
4. Errores → estado "con errores", notificación al propietario, detalle en Ejecuciones; reintento manual.
- **Fricciones:** miedo a efectos masivos; reglas que se disparan entre sí.
- **Simplificación:** prueba previa, plantillas, aviso de registros afectados, límite de ejecuciones por registro, detección de ciclos y profundidad máxima de encadenamiento.

### F12. Importar información desde Excel/CSV
Asistente de 6 pasos (§7.19).
- **Fricciones:** columnas con nombres distintos; formatos de fecha/número regionales; valores de listas que no existen; duplicados; usuarios por nombre.
- **Simplificación:** mapeo automático y plantillas de mapeo guardadas; detección de formatos regionales; creación opcional de valores de lista faltantes (con permiso); coincidencia de usuarios por correo; corrección en la vista previa; deshacer importación.

---

## 10. Experiencia móvil (web responsive / PWA)

- **Barra inferior**: Inicio · Clientes · Oportunidades · Agenda · Más (Leads, Propuestas, Renovaciones, Reportes, Notificaciones, Configuración limitada).
- **Botón flotante "+"** con: Registrar llamada, Registrar reunión, Nueva tarea, Capturar lead, Nota.
- **Encabezado**: búsqueda (pantalla completa con recientes), notificaciones.
- **Listas** como tarjetas con información clave y acciones por deslizamiento (completar, llamar, programar).
- **Fichas**: encabezado compacto con acciones de contacto directas (llamar `tel:`, correo, mapa), pestañas desplazables (Resumen, Actividad, Datos, Relacionadas).
- **Preparación de reunión**: desde una reunión de la agenda → "Ver contexto": resumen del cliente (oportunidades abiertas, últimas interacciones, propuestas pendientes, servicios, notas fijadas) en una sola pantalla.
- **Registro tras llamada**: al volver de un `tel:` iniciado desde el CRM, se ofrece registrar la llamada con la hora ya completada (cuando el navegador lo permite).
- Kanban en móvil: columnas deslizables de a una, mover etapa desde menú (sin arrastrar).
- No se ofrece en móvil: editor de propuestas complejo (sólo ver/aprobar/registrar aceptación), constructor de automatizaciones, importación, configuración avanzada.
- PWA instalable con push web (P2). Sin escritura offline en P1/P2 (`D17`).

## 11. Accesibilidad

- Objetivo **WCAG 2.2 AA**: contraste, foco visible (anillo de 2 px con acento + separación), orden de tabulación lógico, roles ARIA en tabla/grilla, Kanban accesible por teclado y lector de pantalla (anuncios de movimiento), gráficos con tabla alternativa, objetivos táctiles ≥ 44 px en móvil, sin dependencia exclusiva del color, `prefers-reduced-motion`.
- Pruebas automáticas (axe) en CI sobre componentes y pantallas clave; revisión manual por etapa.
