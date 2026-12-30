# Especificación de indicadores (D11)

Fuente única de verdad de cada métrica que aparece en Inicio, Reportes, Pronóstico y Objetivos. Ninguna pantalla calcula un indicador que no esté definido acá. La implementación vive en un único módulo (`reporting/metrics`, ver [arquitectura.md §21](arquitectura.md#21-reportes-y-analítica)) y cada indicador tiene pruebas que lo comparan con el listado de registros equivalente.

**Estado:** la exigencia de especificación está **aprobada**. Las especificaciones de este documento son **propuestas pendientes de validación funcional**. Antes de E7 hay que validar en particular las elecciones de §5. Hasta entonces, ningún indicador ambiguo se implementa.

---

## 1. Convenciones comunes

Cada indicador hace referencia a estas reglas por su código, en lugar de repetirlas.

### 1.1. Período y fecha de corte — `R-PER`

- El período `P = [inicio, fin)` se expresa en la **zona horaria de la organización** (`S09`). Los valores predefinidos son: hoy, esta semana, este mes, este trimestre (según el año fiscal), este año, últimos N días y un rango personalizado.
- Los indicadores de **flujo** cuentan eventos ocurridos dentro de `P`, según la fecha del evento que indica cada uno (p. ej., `closed_at`).
- Los indicadores de **stock** miden un estado en una **fecha de corte** `t = min(fin de P, ahora)`. Si `t` es "ahora", el dato es en vivo. Si `t` es pasada, se toma de `PipelineSnapshot` (u otro snapshot) del día de `t`. Si no hay snapshot de ese día (fechas anteriores al primer snapshot), se informa "sin dato histórico" y no se calcula.
- **Excepción:** los widgets personales de "hoy" (K29) usan la zona horaria del usuario.

### 1.2. Conjuntos base — `R-SET`

| Conjunto | Definición |
|---|---|
| `Abiertas(t)` | Oportunidades con `status = open` en `t` |
| `Ganadas(P)` | `status = won` y `closed_at ∈ P` |
| `Perdidas(P)` | `status = lost` y `closed_at ∈ P` |
| `Creadas(P)` | Oportunidades con `created_at ∈ P` (cualquier estado actual) |
| `LeadsCreados(P)` | Leads con `created_at ∈ P` |
| `prob(o)` | `coalesce(o.probability_override, etapa.probability) / 100` |

Una oportunidad reabierta deja de pertenecer a `Ganadas`/`Perdidas` (su `closed_at` se borra). Por eso los indicadores de flujo de períodos pasados **pueden cambiar** cuando hay reaperturas (elección `V07`).

### 1.3. Moneda — `R-MON`

- Todos los indicadores de importe se expresan en la **moneda base** de la organización.
- **Ganadas y perdidas:** `amount_base` congelado al cerrar, con la tasa de la fecha de cierre (`D09`).
- **Abiertas:** `amount × tasa(moneda, t)`. En los snapshots se guarda la tasa usada ese día.
- **Propuestas:** `total_base` de la versión, congelado al enviarse.
- **Servicios y renovaciones:** `amount_base` del período del servicio (`ServiceTerm`), congelado al crearse.
- **Tasa faltante:** se usa la tasa más reciente anterior a la fecha. Si tiene más de 31 días, el indicador muestra una advertencia de "tasa desactualizada". Si no existe ninguna tasa, el registro **se excluye de la suma** y se cuenta en datos incompletos. Nunca se asume una tasa de 1:1.

### 1.4. Alcance de datos y atribución — `R-ACC`

- Cada usuario ve los indicadores calculados **sólo sobre los registros que puede ver** (predicado de acceso, [arquitectura.md §9](arquitectura.md#9-autorización-y-modelo-de-permisos)). Por eso dos usuarios pueden ver valores distintos del mismo indicador, y la interfaz lo aclara ("Datos de tu alcance: Equipo Norte").
- **Atribución a vendedor o equipo:**
  - Oportunidades cerradas: `owner_at_close_id` / `team_at_close_id`, fijados al cerrar (elección `V01`).
  - Oportunidades abiertas, leads, propuestas y servicios: `owner_id` / `team_id` actuales.
  - Actividades: `owner_id` (responsable).
- Los registros cuyo responsable fue desactivado se siguen atribuyendo a ese responsable, marcado como "sin acceso".

### 1.5. Filtros comunes — `R-FIL`

Período, equipo, vendedor, pipeline y tipo de oportunidad (cuando el indicador es de oportunidades), fuente (en leads). Cada indicador indica qué filtros admite. Un filtro que no aplica a un indicador no se ofrece: no se ignora en silencio.

### 1.6. Exclusiones globales — `R-EXC`

Siempre se excluyen: registros en papelera, registros absorbidos por una fusión (`merged_into_id` no nulo), datos de demostración (salvo que la organización esté en modo demostración) y registros fuera del alcance del usuario.

### 1.7. Datos incompletos — `R-INC`

| Código | Situación | Tratamiento |
|---|---|---|
| `I-AMT` | Oportunidad sin importe | Cuenta en las cantidades y se excluye de sumas y promedios de importe. |
| `I-FX` | Sin tasa de cambio | Ver `R-MON`. |
| `I-DATE` | Oportunidad abierta sin `expected_close_date` | Se excluye de los indicadores por período de cierre estimado. |
| `I-SAMPLE` | Denominador de una tasa < 5 | Se muestra el valor con la advertencia "muestra pequeña" (umbral `V05`). |
| `I-DUE` | Actividad sin fecha | Se excluye de vencidas y de cumplimiento en plazo. |

Todo indicador con exclusiones muestra "N registros excluidos" con un enlace al listado de esos registros.

### 1.8. Comparación — `R-CMP`

- **Contra el período anterior:** período de igual duración inmediatamente anterior. Si el período actual está **en curso**, se compara contra el **mismo tramo transcurrido** del período anterior (1–14 de diciembre contra 1–14 de noviembre), nunca contra el período anterior completo (elección `V03`).
- **Contra el mismo período del año anterior:** opcional.
- **Stock:** valor en la fecha de corte equivalente del período comparado, tomado del snapshot. Si no hay snapshot: "sin dato comparable".
- **Variación:** importes y cantidades en `%` = (actual − anterior) / anterior. Si el anterior es 0: "nuevo", sin porcentaje. Las tasas varían en **puntos porcentuales (pp)**, no en %.
- **Sentido:** cada indicador declara si un aumento es favorable (↑), desfavorable (↓) o neutro (=), y eso define el color de la variación.

### 1.9. Tiempos — `R-TIME`

La medida principal es la **mediana**; el promedio se muestra en el detalle (elección `V02`). Los días se cuentan como días corridos entre fechas en la zona de la organización y las horas como horas corridas (no existe calendario laboral en el alcance).

---

## 2. Indicadores que no deben confundirse

| No confundir | Con | Diferencia |
|---|---|---|
| **Tasa de éxito** (K07) | Conversión de oportunidades creadas (K11) | K07 = ganadas / cerradas **en el período**. K11 = de las **creadas** en el período, cuántas se ganaron hasta hoy (cohorte). |
| Tasa de éxito por cantidad (K07) | Tasa de éxito por importe (K07b) | Las dos existen y se rotulan siempre con su variante. |
| **Leads convertidos** (K22, flujo) | Tasa de conversión de leads (K21, cohorte) | K22 cuenta conversiones ocurridas en el período, sin importar cuándo se creó el lead. |
| **Pipeline abierto** (K01) | Pipeline ponderado (K03) y Comprometido (K16) | K03 multiplica por probabilidad. K16 suma sólo etapas marcadas como compromiso y con cierre estimado en el período. |
| **Pronóstico ponderado del período** (K17) | Pipeline ponderado (K03) | K17 suma lo ganado en el período y sólo lo abierto que estima cerrar dentro de él. |
| **Estancada** (K12) | Sin próxima actividad (K13) | Son condiciones independientes con indicadores separados (`V06`). |
| **Tasa de renovación** (K41) | Retención de importe en renovaciones (K41b) | K41 se calcula por cantidad. K41b por importe y puede superar el 100 %. |
| Ticket medio ganado (K08) | Importe medio del pipeline | El segundo no se define, porque mezcla etapas con probabilidades distintas. |
| **Usuarios activos** (K44, personas) | Días-navegador activos (U01, uso de la PWA) | K44 cuenta miembros. U01 cuenta navegadores que abrieron el CRM cada día, sin saber de quién son: una persona con teléfono y computadora suma dos. |

---

## 3. Catálogo

Formato de cada ficha: **Descripción · Fórmula · Entidades y campos · Filtros · Período · Moneda · Incluye/Excluye · Datos incompletos · Comparación · Prioridad**.

### 3.1. Oportunidades y pipeline

#### K01 · Pipeline abierto (importe)
- **Descripción:** valor total de las oportunidades abiertas en la fecha de corte.
- **Fórmula:** `Σ amount × tasa(currency, t)` para `o ∈ Abiertas(t)`.
- **Entidades:** Opportunity (`status`, `amount`, `currency`, `pipeline_id`, `stage_id`, `owner_id`, `team_id`, `deal_type`), ExchangeRate; PipelineSnapshot si `t` es pasada.
- **Filtros:** equipo, vendedor, pipeline, etapa, tipo.
- **Período:** stock (`R-PER`). **Moneda:** `R-MON` (abiertas).
- **Incluye:** `open`. **Excluye:** `won`, `lost`, `R-EXC`.
- **Datos incompletos:** `I-AMT`, `I-FX`. **Comparación:** stock (↑). **Prioridad:** P1.

#### K02 · Oportunidades abiertas (cantidad)
- Igual que K01, contando registros: **Fórmula** `|Abiertas(t)|`. Incluye las oportunidades sin importe. Comparación ↑. P1.

#### K03 · Pipeline ponderado
- **Descripción:** valor esperado del pipeline abierto según la probabilidad de cada oportunidad.
- **Fórmula:** `Σ amount × tasa(currency, t) × prob(o)` para `o ∈ Abiertas(t)`.
- **Entidades:** como K01 + PipelineStage (`probability`), Opportunity (`probability_override`).
- Filtros, período, moneda, exclusiones y datos incompletos: como K01. Comparación ↑. P1.

#### K04 · Importe ganado
- **Descripción:** valor de las oportunidades ganadas en el período.
- **Fórmula:** `Σ amount_base` para `o ∈ Ganadas(P)`.
- **Entidades:** Opportunity (`status`, `closed_at`, `amount_base`, `owner_at_close_id`, `team_at_close_id`, `pipeline_id`, `deal_type`).
- **Filtros:** equipo, vendedor (atribución al cierre), pipeline, tipo. **Período:** flujo por `closed_at`.
- **Moneda:** congelada al cierre. **Incluye:** `won`. **Excluye:** `R-EXC`.
- **Datos incompletos:** `I-AMT`. **Comparación:** `R-CMP` (↑). **Prioridad:** P1.

#### K05 · Oportunidades ganadas (cantidad)
- `|Ganadas(P)|`. Resto igual que K04. Incluye las ganadas sin importe. ↑. P1.

#### K06 · Oportunidades perdidas (cantidad e importe)
- **Fórmula:** `|Perdidas(P)|` y `Σ amount_base` de `Perdidas(P)`. El desglose por motivo agrupa por `lost_reason_id` (K06b) y por etapa en la que se perdió (la última etapa abierta antes del cierre, tomada de `OpportunityStageHistory`).
- Filtros y período: como K04. Comparación ↓. P1.

#### K07 · Tasa de éxito (por cantidad)
- **Descripción:** proporción de oportunidades ganadas sobre las cerradas en el período.
- **Fórmula:** `|Ganadas(P)| / (|Ganadas(P)| + |Perdidas(P)|)`.
- **Entidades:** Opportunity (`status`, `closed_at`, atribución al cierre).
- **Filtros:** equipo, vendedor, pipeline, tipo. **Período:** flujo por `closed_at`. **Moneda:** no aplica.
- **Incluye:** `won`, `lost`. **Excluye:** abiertas, `R-EXC`.
- **Datos incompletos:** `I-SAMPLE`; si el denominador es 0: "sin cierres". **Comparación:** en pp (↑). **Prioridad:** P1.

#### K07b · Tasa de éxito (por importe)
- `Σ amount_base(Ganadas) / (Σ amount_base(Ganadas) + Σ amount_base(Perdidas))`. Excluye las oportunidades sin importe (`I-AMT`). Resto igual que K07. P1.

#### K08 · Ticket medio ganado
- **Fórmula:** `K04 / |{o ∈ Ganadas(P) : amount no nulo}|`.
- Filtros y período: como K04. **Datos incompletos:** `I-AMT` (fuera del denominador), `I-SAMPLE`. Comparación ↑. P1.

#### K09 · Ciclo de venta
- **Descripción:** tiempo desde la creación hasta el cierre ganado.
- **Fórmula:** mediana (`R-TIME`) de `fecha(closed_at) − fecha(created_at)` en días, para `o ∈ Ganadas(P)`.
- **Entidades:** Opportunity (`created_at`, `closed_at`). No incluye el tiempo previo como lead (ver K24).
- Filtros: como K04. **Datos incompletos:** `I-SAMPLE`. Comparación ↓. P1.

#### K10 · Oportunidades creadas (cantidad e importe)
- **Fórmula:** `|Creadas(P)|` y `Σ importe en base` de `Creadas(P)`. Para el importe se usa el **valor actual** (abiertas a la tasa de `t`; cerradas con `amount_base` congelado), no el valor que tenían al crearse.
- **Filtros:** equipo, vendedor (responsable actual), pipeline, tipo, fuente. **Período:** flujo por `created_at`.
- **Datos incompletos:** `I-AMT`, `I-FX`. Comparación ↑. P1.

#### K11 · Conversión de oportunidades creadas (cohorte)
- **Descripción:** de las oportunidades creadas en el período, qué proporción se ganó hasta hoy.
- **Fórmula:** `|{o ∈ Creadas(P) : status = won}| / |Creadas(P)|`. Se muestra junto con el porcentaje de esa cohorte que **sigue abierta**, para advertir cuando la cohorte todavía no maduró.
- Filtros: como K10. **Datos incompletos:** `I-SAMPLE`. Comparación en pp (↑). Prioridad: P1 (Reportes), no en Inicio.

#### K12 · Oportunidades estancadas
- **Descripción:** oportunidades abiertas que superaron el tiempo máximo configurado para su etapa.
- **Fórmula:** cantidad e importe en base de `{o ∈ Abiertas(t) : stage.stall_after_days no nulo ∧ (t − stage_entered_at) > stall_after_days}`.
- **Entidades:** Opportunity (`stage_entered_at`, `is_stalled`, `stalled_since`), PipelineStage (`stall_after_days`). PipelineSnapshot (`stalled_count`, `stalled_amount_base`) si `t` es pasada.
- **Filtros:** equipo, vendedor, pipeline, etapa, tipo. **Período:** stock. **Moneda:** como K01.
- **Excluye:** etapas sin umbral, `R-EXC`. **Datos incompletos:** `I-AMT`, `I-FX`. Comparación stock (↓). P1.

#### K13 · Oportunidades sin próxima actividad
- **Fórmula:** `{o ∈ Abiertas(ahora) : next_activity_at es nulo}`, es decir, sin ninguna actividad `planned` vinculada. Se informa aparte cuántas tienen próxima actividad **vencida**: `next_activity_at < ahora`.
- **Entidades:** Opportunity (`next_activity_at`), Activity, ActivityLink.
- **Filtros:** como K12. **Período:** sólo en vivo (no hay histórico). Comparación: no aplica. P1.

#### K14 · Tiempo en etapa
- **Descripción:** cuánto permanecen las oportunidades en cada etapa.
- **Fórmula:** para cada etapa `s`, mediana de `seconds_in_previous_stage` de las transiciones con `from_stage_id = s` y `changed_at ∈ P`. Cada reingreso a una etapa se cuenta como una permanencia separada.
- **Entidades:** OpportunityStageHistory.
- **Filtros:** **exige un único pipeline**; equipo, vendedor, tipo. **Datos incompletos:** `I-SAMPLE` por etapa. Comparación ↓. P1.

#### K15 · Conversión entre etapas
- **Descripción:** de las oportunidades que entraron a una etapa en el período, qué proporción avanzó.
- **Fórmula:** para la etapa `s`: `|{o que entraron a s en P y luego alcanzaron una etapa abierta de orden mayor o la etapa ganada}| / |{o que entraron a s en P}|`. Saltar etapas cuenta como avance.
- **Entidades:** OpportunityStageHistory, PipelineStage (`sort`, `category`).
- **Filtros:** **exige un único pipeline**. Las métricas de distintos pipelines no se suman. **Datos incompletos:** `I-SAMPLE`. Comparación en pp (↑). P1 (vista Pipeline y Reportes).

#### K16 · Comprometido
- **Fórmula:** `Σ amount × tasa(t)` de `{o ∈ Abiertas(t) : stage.is_commit ∧ expected_close_date ∈ P}`.
- **Filtros:** equipo, vendedor, pipeline, tipo. **Período:** stock a `t`, filtrado por cierre estimado dentro de `P`.
- **Datos incompletos:** `I-DATE`, `I-AMT`, `I-FX`. Comparación stock (↑). P1 (Pronóstico).

#### K17 · Pronóstico ponderado del período
- **Descripción:** estimación de lo que se habrá ganado al terminar el período.
- **Fórmula:** `K04(P) + Σ amount × tasa(ahora) × prob(o)` para `{o ∈ Abiertas(ahora) : expected_close_date ∈ [max(inicio, hoy), fin)}`.
- **Filtros:** como K16. **Período:** sólo para el período en curso o futuro. Para períodos pasados es igual a K04.
- **Excluye:** las abiertas con cierre estimado anterior a hoy (ver K18). **Datos incompletos:** `I-DATE`, `I-AMT`, `I-FX`. Comparación: contra el objetivo del período (K38) cuando existe. P1 básico / P2 con objetivos.

#### K18 · Cierres estimados vencidos
- **Fórmula:** cantidad e importe de `{o ∈ Abiertas(ahora) : expected_close_date < hoy}`.
- **Filtros:** como K12. **Período:** en vivo. Comparación: no aplica. P1.

### 3.2. Leads

#### K19 · Leads creados
- **Fórmula:** `|LeadsCreados(P)|`, en cualquier estado actual.
- **Entidades:** Lead (`created_at`, `source_id`, `owner_id`, `team_id`).
- **Filtros:** equipo, vendedor, fuente. **Período:** flujo por `created_at`. Comparación ↑. P1.

#### K20 · Leads sin contactar
- **Descripción:** leads abiertos que todavía no tuvieron un primer contacto.
- **Fórmula:** `{l : status.category = open ∧ first_contacted_at nulo}`, agrupados por antigüedad. El widget muestra los que superan N horas (`V11`, por defecto 24).
- **Primer contacto:** primera actividad `completed` de tipo llamada, reunión o correo vinculada al lead (`V10`), registrada por el módulo de actividades en `first_contacted_at`.
- **Filtros:** equipo, vendedor, fuente. **Período:** en vivo. **Excluye:** calificados, convertidos, descartados. P1.

#### K21 · Tasa de conversión de leads (cohorte)
- **Fórmula:** `|{l ∈ LeadsCreados(P) : converted_at no nulo}| / |LeadsCreados(P)|`. Se muestra junto con el porcentaje de la cohorte que sigue abierta. El desglose por `source_id` corresponde a la "conversión por fuente".
- **Filtros:** equipo, vendedor, fuente. **Datos incompletos:** `I-SAMPLE`. Comparación en pp (↑). P1.

#### K22 · Leads convertidos
- **Fórmula:** `|{l : converted_at ∈ P}|` (flujo). Filtros: como K21. ↑. P1.

#### K23 · Tiempo hasta el primer contacto
- **Fórmula:** mediana de `first_contacted_at − created_at` en horas, para los leads de `LeadsCreados(P)` que ya fueron contactados, junto con el % contactado de esa cohorte.
- Filtros: como K21. **Datos incompletos:** `I-SAMPLE`. ↓. P1.

#### K24 · Tiempo de conversión de leads
- **Fórmula:** mediana de `fecha(converted_at) − fecha(created_at)` en días, para los leads con `converted_at ∈ P`. ↓. P1.

#### K25 · Tasa de descarte (cohorte) y K25b · Descartes por motivo (flujo)
- **K25:** `|{l ∈ LeadsCreados(P) : status.category = disqualified}| / |LeadsCreados(P)|`, en pp. Sentido ↓.
- **K25b:** cantidad de leads con `disqualified_at ∈ P`, agrupados por `disqualify_reason_id`.
- Filtros: como K21. P1.

### 3.3. Actividades

#### K26 · Actividades completadas
- **Fórmula:** `|{a : status = completed ∧ completed_at ∈ P}|`, desglosado por `type`.
- **Entidades:** Activity (`type`, `status`, `completed_at`, `owner_id`, `source`).
- **Filtros:** equipo (del responsable), vendedor (`owner_id`), tipo de actividad, categoría, "excluir creadas por automatizaciones". **Período:** flujo por `completed_at`.
- **Excluye:** canceladas y notas (las notas no son actividades). Comparación ↑. P1.

#### K27 · Actividades vencidas
- **Fórmula:** `|{a : status = planned ∧ coalesce(due_at, end_at) < ahora}|`.
- Filtros: como K26. **Período:** en vivo. **Datos incompletos:** `I-DUE`. ↓. P1.

#### K28 · Actividades de hoy
- **Fórmula:** actividades `planned` con `due_at` o `start_at` dentro del día actual **en la zona horaria del usuario**. Personal. P1.

#### K29 · Cumplimiento en plazo
- **Fórmula:** `|{a completada en P con original_due_at : completed_at ≤ límite(original_due_at)}| / |{a completada en P con original_due_at}|`. Para las actividades de día completo, el límite es el final de ese día en la zona del responsable. Se usa `original_due_at` para que reprogramar no oculte atrasos. Se informa aparte el % de actividades reprogramadas.
- **Datos incompletos:** `I-DUE`, `I-SAMPLE`. En pp (↑). P1 (Reportes).

#### K30 · Clientes sin interacción reciente
- **Fórmula:** `|{p : relationship_status = customer ∧ (last_interaction_at < ahora − N días ∨ nulo)}|`, con N = 60 por defecto (`V12`).
- **Entidades:** Party (`relationship_status`, `last_interaction_at`). **Filtros:** equipo, vendedor. En vivo. ↓. P1.

### 3.4. Propuestas

#### K31 · Propuestas enviadas
- **Fórmula:** `|{pr : first_sent_at ∈ P}|` y `Σ total_base` de la versión enviada en esa fecha. Los reenvíos o versiones posteriores de una misma propuesta no se vuelven a contar.
- **Entidades:** Proposal (`first_sent_at`), ProposalVersion (`sent_at`, `total_base`).
- **Filtros:** equipo, vendedor, pipeline (de la oportunidad). Comparación ↑. P1.

#### K32 · Propuestas pendientes de respuesta
- **Fórmula:** cantidad y `Σ total_base` de la versión actual de `{pr : status = sent}`, con desglose de las que vencen en 7 días.
- **Excluye:** aceptadas, rechazadas, vencidas, retiradas y sustituidas. En vivo. P1.

#### K33 · Tasa de aceptación de propuestas
- **Fórmula:** `aceptadas / (aceptadas + rechazadas + vencidas)`, con fecha de decisión o de vencimiento dentro de `P`.
- **Excluye:** retiradas y sustituidas. **Datos incompletos:** `I-SAMPLE`. En pp (↑). P1.

#### K34 · Pendientes de aprobación
- **Fórmula:** versiones con `status = pending_approval` y su antigüedad. Para un aprobador: las que esperan su decisión. En vivo. P1.

#### K35 · Tiempo de aprobación interna
- **Fórmula:** mediana de `decided_at − created_at` de las `ProposalApproval` decididas en `P` (por paso de aprobación). ↓. P1 (Reportes).

### 3.5. Objetivos, renovaciones y clientes (P2)

#### K36 · Avance de objetivo
- **Fórmula:** `actual / target`, donde `actual` es el indicador base de la métrica del objetivo calculado sobre su período y filtros:

  | Métrica del objetivo | Indicador base |
  |---|---|
  | `won_amount` | K04 |
  | `won_count` | K05 |
  | `new_opportunities` | K10 (cantidad) |
  | `leads_converted` | K22 |
  | `activities_completed` | K26 |
  | `renewals_amount` | K43 |

- **Atribución:** objetivo individual → atribución del indicador base al miembro. Objetivo de equipo → según la opción `team_attribution` del objetivo: `record_team` (equipo del registro, al cierre) o `members` (responsable miembro del equipo) (`V08`).
- **Moneda:** la base. Si el objetivo tiene otra moneda, se convierte con la tasa del inicio del período (`D09`).

#### K37 · Avance esperado y estado del objetivo
- **Esperado:** `target × días transcurridos / días del período` (lineal).
- **Estado:** *alcanzado* si `actual ≥ target`; *en camino* si `actual ≥ 0,9 × esperado`; *en riesgo* en otro caso (umbral `V09`).

#### K38 · Proyección al cierre del objetivo
- Para objetivos de importe ganado: K17 restringido a los filtros del objetivo. Para objetivos de cantidad: `actual × días del período / días transcurridos`. Se rotula siempre como "proyección".

#### K39 · Importe por renovar
- **Fórmula:** `Σ amount_base` de `ServiceTerm` vigentes con `end_date ∈ P` de servicios `active | expiring`. Período: stock por vencimiento (puede ser futuro).
- **Filtros:** equipo, vendedor, producto.

#### K40 · Renovaciones pendientes de gestión
- Renovaciones con `status = upcoming` y `due_date ≤ hoy + aviso`. Las vencidas sin gestionar se destacan. En vivo.

#### K41 · Tasa de renovación (cantidad)
- **Fórmula:** `renovadas / (renovadas + no renovadas)` entre las renovaciones con `due_date ∈ P` ya decididas. Las no decididas se informan aparte como "pendientes".
- `I-SAMPLE`. En pp (↑).

#### K41b · Retención de importe en renovaciones
- **Fórmula:** `Σ amount_base(nuevo período) / Σ amount_base(período que vencía)` para las renovaciones decididas con `due_date ∈ P`. Las no renovadas aportan 0 al numerador. Puede superar el 100 %.

#### K42 · Clientes por estado de salud
- Cantidad de Party con `relationship_status = customer`, por `health_status` (activo, inactivo, en riesgo). Stock. Requiere `PartyHealthHistory` para la comparación.

#### K43 · Importe renovado
- `Σ amount_base` de los nuevos períodos de servicio creados por renovaciones con `decided_at ∈ P`.

### 3.6. Administración

#### K44 · Usuarios activos
- `|{m : status = active ∧ last_seen_at ≥ ahora − 7 días}| / |{m con acceso al CRM}|`. P1.

#### K45 · Calidad de datos
- Cantidad de registros afectados por cada regla de `R-INC`: oportunidades abiertas sin importe, sin cierre estimado, en monedas sin tasa o con tasa desactualizada, y registros a cargo de miembros sin acceso. P1.


### 3.7. Uso de la PWA (E19, `D43`)

Sirven para decidir si se justifica una aplicación nativa ([implementacion.md, E19](implementacion.md#e19--evaluación-de-app-nativa)).
Se calculan entre organizaciones sin identificarlas, con `pnpm usage:report` sobre `UsageDaily`.

**Reglas comunes:**
- **Unidad:** el día-navegador. No se puede contar personas.
- **Dispositivo:** pantalla táctil con el lado corto menor a 600 px es móvil, desde 600 px es tableta, y sin pantalla táctil es escritorio.
- **Modo:** instalada (`display-mode: standalone`) o navegador.
- **Período:** semanas completas de lunes a domingo, por defecto las últimas 8.
- **Fecha:** la del navegador. Lo que se acumula sin conexión se envía después, con hasta 7 días de atraso.
- **Prioridad:** P3, todos.

#### U01 · Participación móvil
- **Fórmula:** `Σ active(móvil) / Σ active(todos)`, donde `active` se cuenta una vez por día y por navegador.
- **Desglose:** sistema (iOS, Android, otro).
- **Excluye:** tabletas en el numerador.

#### U02 · Actividades registradas en móvil
- **Fórmula:** `Σ activity_created(móvil) / Σ activity_created(todos)`.
- **Incluye:** altas desde el compositor, el formulario y el seguimiento al completar.
- **Excluye:** las creadas por reglas o por la API.

#### U03 · Leads cargados en móvil
- **Fórmula:** `Σ lead_created(móvil) / Σ lead_created(todos)`.
- **Excluye:** importación, API y formularios.

#### U04 · Instalación en móvil
- **Fórmula:** `Σ active(móvil, instalada) / Σ active(móvil)`.
- **Desglose:** sistema. En iOS, el push sólo funciona instalada.

#### U05 · Consultas sin conexión
- **Fórmula:** `100 × Σ offline_view(móvil) / Σ active(móvil)`.
- `offline_view` se cuenta una vez por página mostrada sin conexión con datos guardados.

#### U06 · Llamadas desde móvil
- **Fórmula:** `100 × Σ call_started(móvil) / Σ active(móvil)`.
- `call_started` se cuenta en cada toque de un enlace de teléfono del CRM. No sabe si la llamada se concretó.

---

## 4. Uso por widget y rol

| Widget (ver [ux-ui.md §8](ux-ui.md#8-dashboard-por-rol)) | Vendedor | Supervisor | Gerencia | Administrador |
|---|---|---|---|---|
| KPIs | K01, K04, K07, K26 | K01, K04, K07, K26 por vendedor | K04 (con comparación), K01, K03, K09, K21 | K44, K45 |
| Evolución comercial | K04 por semana/mes | K04 apilado por vendedor | K04 interanual | — |
| Distribución del pipeline | K01/K02 por etapa | ídem equipo | por pipeline y etapa | — |
| Próximas actividades / de hoy | K28 + lista | ídem | ídem | ídem |
| Pendientes y vencidas | K27 | K27 por vendedor | K27 por equipo | — |
| Oportunidades estancadas | K12, K13 | K12, K13 del equipo | K12, primeras por importe | — |
| Propuestas | K32 | K34 (las que esperan mi aprobación) | K32 (importe) | — |
| Leads | K20 | K20 del equipo, sin asignar | K21 por fuente | — |
| Objetivos (P2) | K36, K37 | K36 por equipo y miembro | K36 por equipo, K38 | — |
| Renovaciones (P2) | K40 | K40 del equipo | K39 del trimestre, K41 | — |

El resumen en una línea de Inicio se compone únicamente con estos indicadores.

---

## 5. Elecciones a validar antes de E7

Validadas el 2026-12-17, al empezar E5: V01, V02, V04, V06 y V07, tal como están propuestas. Validadas el 2026-12-18, al empezar E7: V03, V05, V10, V11 y V12, tal como están propuestas (V11 y V12 son valores fijos), junto con las fichas P1. V08 y V09 se validaron el 2026-12-23, al empezar E12, tal como están propuestas.

| ID | Elección propuesta | Alternativa |
|---|---|---|
| V01 | Atribuir los cierres al responsable y al equipo **al momento del cierre** (`owner_at_close_id`) | Responsable actual (los resultados cambian con las transferencias) |
| V02 | Mediana como medida principal de los tiempos | Promedio |
| V03 | Período en curso comparado contra el mismo tramo del período anterior | Contra el período anterior completo |
| V04 | Tasa faltante: la más reciente anterior; advertencia si supera 31 días | Excluir siempre que falte la tasa del día |
| V05 | Umbral de "muestra pequeña" = 5 | Otro valor, o configurable |
| V06 | "Estancada" sólo por días en la etapa; "sin próxima actividad" como indicador separado | Combinarlas |
| V07 | Las reaperturas modifican los indicadores de flujo de períodos pasados | Congelar los períodos cerrados (requiere snapshots de flujo) |
| V08 | Objetivos de equipo con atribución configurable (`record_team` / `members`) | Una sola regla fija |
| V09 | Objetivo "en camino" si el avance real ≥ 90 % del esperado | Otro umbral |
| V10 | Primer contacto = primera llamada, reunión o correo completado vinculado al lead | Incluir también las tareas |
| V11 | "Sin contactar" se destaca a partir de las 24 h | Configurable por organización |
| V12 | "Sin interacción reciente" = 60 días | Configurable por organización |

Impacto en el modelo de datos (ya incorporado en [modelo-datos.md](modelo-datos.md)): `Opportunity.owner_at_close_id` y `team_at_close_id`, `Proposal.first_sent_at`, `Activity.original_due_at`, `PipelineSnapshot.stalled_count` y `stalled_amount_base`.
