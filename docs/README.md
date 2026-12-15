# Veltrix One · CRM — Documentación de planificación

Índice de la planificación integral del producto. Cada documento tiene una única responsabilidad; los demás lo referencian en lugar de repetirlo.

| Documento | Responde a | Bloques |
|---|---|---|
| [producto.md](producto.md) | Qué es el CRM, para quién, qué incluye, qué no incluye, glosario y catálogo de módulos (IDs `M##`). | Visión, alcance, límites |
| [ux-ui.md](ux-ui.md) | Cómo se navega, cómo se ve, qué pantallas existen, cómo se comportan y cómo fluyen las tareas. | A, B, C |
| [arquitectura.md](arquitectura.md) | Cómo se construye: stack, módulos, permisos, eventos, seguridad, portabilidad, operación. | D |
| [integracion-plataforma.md](integracion-plataforma.md) | Contratos que el CRM necesita de la plataforma Veltrix (C01–C10), ciclo de vida del tenant, identidad global y propiedad de clientes entre productos. | D, G |
| [indicadores.md](indicadores.md) | Especificación funcional de cada KPI (`K##`): fórmula, campos, filtros, período, moneda, datos incompletos, comparación. | B, D |
| [modelo-datos.md](modelo-datos.md) | Entidades, relaciones, cardinalidades, restricciones e invariantes. | E |
| [implementacion.md](implementacion.md) | En qué orden se construye: etapas `E##`, dependencias, criterios de finalización. | F |
| [decisiones-pendientes.md](decisiones-pendientes.md) | Supuestos (`S##`), decisiones abiertas (`D##`), dependencias de plataforma (`DP##`), riesgos (`R##`). | G |

## Convenciones de referencia

- `M##` — módulo funcional (definidos en [producto.md](producto.md#4-catálogo-de-módulos)).
- `E##` — etapa de implementación (definidas en [implementacion.md](implementacion.md)).
- `P1`/`P2`/`P3` — prioridad aprobada (núcleo, avanzada, expansión).
- `S##`, `D##`, `DP##`, `R##` — supuestos, decisiones, dependencias de plataforma y riesgos ([decisiones-pendientes.md](decisiones-pendientes.md)).
- `C##` — contrato requerido de la plataforma ([integracion-plataforma.md](integracion-plataforma.md#3-contratos-requeridos-de-la-plataforma)).
- `K##`, `V##` — indicador y elección de cálculo a validar ([indicadores.md](indicadores.md)).
- Categorías de decisión: A aprobada · B propuesta pendiente de validación · C se resuelve en UX/UI · D posponible ([decisiones-pendientes.md §0](decisiones-pendientes.md#0-cómo-leer-este-documento)).
- `F##` — flujo de usuario ([ux-ui.md](ux-ui.md#9-flujos-de-usuario-bloque-c)).

## Cómo debe usar esta documentación un agente de desarrollo

1. Leer [producto.md](producto.md) completo (glosario incluido) — es corto y fija el vocabulario.
2. Leer la etapa asignada en [implementacion.md](implementacion.md) y seguir sus referencias.
3. Antes de implementar, verificar en [decisiones-pendientes.md](decisiones-pendientes.md) que las decisiones marcadas como bloqueantes para esa etapa estén resueltas.
4. Si durante la implementación aparece una decisión no documentada, registrarla como `D##` nueva en lugar de resolverla en silencio.

Estado: **borrador para aprobación** — ninguna línea de código fue escrita todavía.
