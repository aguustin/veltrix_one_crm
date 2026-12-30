# Modelo de datos conceptual

Cubre el bloque E. No es el `schema.prisma` final, pero fija entidades, campos relevantes, relaciones, cardinalidades, restricciones e invariantes para evitar errores estructurales. Los nombres técnicos están en inglés (ver [arquitectura.md §28](arquitectura.md#28-convenciones-de-código)).

---

## 1. Convenciones

### 1.1. Columnas estándar

| Grupo | Columnas | Aplica a |
|---|---|---|
| Identidad | `id uuid` (UUIDv7, generado en aplicación) | Todas |
| Tenant | `organization_id uuid not null` + RLS | Todas las tablas de negocio |
| Trazabilidad | `created_at`, `created_by`, `updated_at`, `updated_by` (`member.id` o null si sistema) | Todas las editables |
| Concurrencia | `version int` (se incrementa en cada actualización; `If-Match`) | Entidades editables por usuarios |
| Papelera | `deleted_at`, `deleted_by` | Entidades principales (ver §7) |
| **Registro comercial** | `owner_id not null → member`, `team_id null → team`, `custom_fields jsonb not null default '{}'`, `last_interaction_at`, `next_activity_at`, `is_demo bool` | Party, Lead, Opportunity, Proposal, ContractedService |

`last_interaction_at` y `next_activity_at` son **desnormalizaciones** mantenidas por el módulo de actividades (se recalculan al crear/completar/eliminar actividades vinculadas). Se justifican porque son columnas de listado, filtro y orden en casi todas las vistas.

### 1.2. Tipos

- **Dinero**: `amount NUMERIC(18,4)` + `currency CHAR(3)`; donde se reporta, además `amount_base NUMERIC(18,4)` y `fx_rate NUMERIC(20,10)`.
- **Instantes**: `timestamptz` (UTC). **Fechas sin hora**: `date`.
- **Texto traducible configurable**: `jsonb` `{ "es": "…", "en": "…" }`.
- **Correo**: `citext`. **Teléfono**: texto original + `normalized_value` E.164.
- **Enumeraciones del sistema** (cerradas, con lógica asociada): enum de PostgreSQL o `text` con `CHECK`. **Listas configurables por la organización**: tabla `list_value` (§3.3).

### 1.3. Vínculo polimórfico tipado

Las entidades que se asocian a "cualquier registro comercial" (actividades, notas, archivos, etiquetas, línea de tiempo, correos, compartidos, comentarios) usan **tablas de vínculo con columnas FK tipadas nullable** y una restricción de exactamente una no nula:

```sql
-- patrón (ejemplo para actividades)
activity_link (
  id, organization_id, activity_id → activity,
  party_id → party null, lead_id → lead null, opportunity_id → opportunity null,
  proposal_id → proposal null, contracted_service_id → contracted_service null,
  is_primary bool,
  CHECK (num_nonnulls(party_id, lead_id, opportunity_id, proposal_id, contracted_service_id) = 1)
)
```

Cada etapa agrega su columna. En E2 sólo existía `party_id`, obligatoria; desde E4 hay `party_id` y `lead_id`, ambas nullable, con el `CHECK`.

Ventaja frente a `(entity_type, entity_id)`: integridad referencial real, `ON DELETE` correcto e índices por FK. Costo: agregar un tipo de registro vinculable requiere una migración (aceptable: el conjunto es estable).

### 1.4. Campos personalizados

- Definición en `custom_field_definition`; valores en `custom_fields jsonb` de la entidad, con clave = `key` inmutable de la definición.
- Selección simple/múltiple guarda **ids de opción** (estables ante renombres).
- Validación en la capa de aplicación contra la definición (tipo, obligatoriedad, opciones).
- Sin índice GIN: con RLS, PostgreSQL no puede usarlo ([arquitectura.md §7](arquitectura.md#7-multi-tenancy)). Si un campo filtrable lo justifica, se crea un índice de expresión.
- Campo archivado: deja de mostrarse; los valores se conservan hasta purga explícita.

---

## 2. Mapa de dominios y clasificación

| Dominio | Entidades centrales | Entidades auxiliares | Futuras (P3) |
|---|---|---|---|
| Organización y usuarios | `OrganizationRef`, `Member` | `OrgSettings`, `UserPreference`, `OnboardingProgress` | — |
| Acceso | `Team`, `Role` | `TeamMembership`, `RolePermission`, `PermissionOverride`, `RecordShare` | `ApiClient` |
| Configuración | `CustomFieldDefinition`, `ListValue` | `SavedView`, `ViewPin`, `ViewRoleDefault`, `Favorite`, `FieldRequirement`, `FormLayout`, `CurrencySetting`, `ExchangeRate`, `OrgSequence` | — |
| Clientes | `Party`, `Company`, `Person`, `PartyRelationship` | `ContactPoint`, `Address`, `PartyRelationshipRole`, `PartyHealthHistory` | — |
| Leads | `Lead` | `LeadStatus`, `LeadStatusHistory` | `LeadCaptureForm` |
| Ventas | `Pipeline`, `PipelineStage`, `Opportunity` | `PipelineTeam`, `OpportunityContact`, `OpportunityStageHistory`, `ForecastAdjustment` | — |
| Catálogo | `Product`, `PriceList`, `ProductPrice` | `ProductCategory`, `BundleItem`, `PriceListAssignment`, `DiscountRule` | — |
| Propuestas | `Proposal`, `ProposalVersion`, `ProposalLine` | `ProposalSection`, `ProposalApproval`, `ApprovalRule`, `ProposalDecision`, `ProposalTemplate`, `TermsTemplate` | `ProposalPublicLink` (`D07`) |
| Actividades | `Activity` | `ActivityLink`, `ActivityParticipant`, `ActivityRecurrence`, `Reminder`, `ActivityTemplate` | `CalendarConnection` |
| Colaboración | `Note`, `File`, `TimelineEntry` | `NoteLink`, `FileLink`, `TimelineEntryLink`, `Tag`, `TagAssignment`, `Comment`, `Mention` | — |
| Ciclo de vida | `ContractedService`, `Renewal` | `ServiceTerm`, `HealthRuleSet` | — |
| Objetivos y reportes | `Goal` | `GoalProgressSnapshot`, `DashboardLayout`, `SavedReport`, `PipelineSnapshot`, `ForecastSnapshot` | — |
| Automatizaciones | `AutomationRule`, `Sequence` | `AutomationRuleVersion`, `AutomationRun`, `AutomationRunStep`, `SequenceStep`, `SequenceEnrollment`, `AssignmentPool` | — |
| Comunicación | `EmailMessage`, `EmailTemplate` | `EmailThread`, `EmailLink`, `EmailAttachment`, `EmailTrackingEvent`, `InboundAddress` | `MailboxConnection`, `WhatsAppNumber`, `WhatsAppConversation`, `WhatsAppMessage`, `WhatsAppConsent` |
| Identidad compartida (E17) | — | — | `IdentityLink`, `SharedProjection` |
| Sistema | `AuditLog`, `Notification` | `DomainEvent`, `NotificationDelivery`, `NotificationPreference`, `PushSubscription`, `SearchDocument`, `ImportJob`, `ImportRow`, `ImportMappingTemplate`, `ExportJob`, `DuplicateCandidate`, `MergeRecord` | `Webhook`, `WebhookDelivery`, `ExternalReference` |

---

## 3. Entidades

Formato: campos relevantes (se omiten columnas estándar de §1.1), relaciones y restricciones.

### 3.1. Organización y usuarios

**OrganizationRef** — espejo mínimo de la organización de plataforma.
- `id uuid` interno (usado como `organization_id` en todas las tablas y en la RLS), `platform_org_id text` (id global **opaco**, único; `DP02`), `name`, `status` (active | suspended | product_disabled | deleted), `entitlements jsonb` (plan, funcionalidades, límites; caché de `DP04` con `entitlements_synced_at`), `provisioned_at`, `synced_at`.
- El CRM nunca crea organizaciones por iniciativa propia: la fila se crea al aprovisionar el producto (`product.enabled`) o, de forma perezosa, en el primer ingreso de una organización habilitada ([integracion-plataforma.md §4](integracion-plataforma.md#4-ciclo-de-vida-del-tenant-en-el-crm)).

**OrgSettings** (1:1 con OrganizationRef)
- `base_currency`, `default_locale`, `timezone`, `fiscal_year_start_month`, `week_start`, `sector_template_key`, `permission_version int`.
- Preferencias de proceso: `lead_convert_creates_opportunity bool`, `mark_customer_on_won bool` (`D03`), `proposal_default_validity_days`, `proposal_accept_marks_won_default bool`, `trash_retention_days`, `allow_cross_currency_pricing bool`, `email_tracking_enabled bool` (P2), `feature_flags jsonb`.
- Multimoneda (E13, `D09`): `fx_closed_policy` (close | current), `fx_missing_policy` (previous | none), `rate_sync_enabled`, `rate_synced_at`, `base_currency_changed_at` (para el límite de un cambio cada 30 días).
- `security_alerts jsonb` (E13): umbrales de las alertas de actividad sospechosa; vacío usa los predeterminados.
- Primer uso: `onboarding_completed_at` (el administrador terminó u omitió el asistente) y `demo_data_at` (hay datos de demostración cargados; null si no hay).

**Member** — usuario de la organización en el CRM (un registro por usuario × organización).
- `platform_user_id text` (id global opaco, `DP03`), `display_name`, `email citext`, `avatar_url`, `locale`, `timezone` (valores del directorio; las preferencias propias del CRM están en UserPreference), `platform_roles text[]` (roles globales en la organización: sólo informativos y para el arranque/recuperación, `D37`/`D38`; **no** se usan para evaluar permisos sobre datos), `status` (active | deactivated | no_crm_access | integration; `integration` es la cuenta técnica de un cliente de API, E14: no viene del directorio, no aparece en listas de miembros ni recibe avisos), `role_id → Role` (rol funcional del CRM; null sólo si `no_crm_access` o si todavía no tiene rol asignado), `last_seen_at`, `synced_at`.
- Único `(organization_id, platform_user_id)`.
- Todos los `owner_id`, `created_by`, `assigned_to`, etc. apuntan a `Member`. Un miembro desactivado **no se elimina** (conserva historia).

**UserPreference** (1:1 con Member): `theme` (light | dark | system), `density`, `locale`, `timezone`, `date_format_override`, `default_pipeline_id`, `home_route`, `drawer_mode`. E13 suma `format_locale null` (formato regional de números y fechas; null: el del idioma), `digest_hour` (0–23, por defecto 8), `digest_weekday` (1–7, por defecto 1 = lunes), `quiet_start`/`quiet_end` (minutos del día, ambos o ninguno) y `daily_digest_on`/`weekly_digest_on` (último día enviado: evitan repetir un resumen).

**OnboardingProgress** (1:1 con Member): `checklist_dismissed_at`, `tours_seen text[]`. Las tareas del checklist no se guardan: se calculan a partir de los datos de la organización y del usuario; el progreso de la organización está en `OrgSettings.onboarding_completed_at`.

**DemoRecord**: `entity_type` (party | lead | opportunity | activity), `entity_id`. Clave `(organization_id, entity_type, entity_id)`. Registra lo que cargó la demostración para poder quitarlo sin tocar datos reales; además, Party, Lead y Opportunity llevan `is_demo`.

### 3.2. Acceso

**Team**: `name`, `description`, `is_active`.
**TeamMembership**: `team_id`, `member_id`, `team_role` (member | supervisor). Único `(team_id, member_id)`. N:M Member–Team.
**Role**: `key` (único por organización), `name jsonb`, `description`, `is_template_derived`, `is_locked` (el rol "Administrador del CRM" no puede quedar sin al menos un miembro).
**RolePermission**: `role_id`, `permission_key` (del catálogo en `packages/contracts`), `scope` (none | own | team | org); los permisos especiales sólo usan `none` u `org` (= concedido). Único `(role_id, permission_key)`.
**PermissionOverride**: `member_id`, `permission_key`, `effect` (grant | restrict), `scope`, `expires_at`, `reason`, `granted_by`.
**RecordShare** (se crea en E2, junto con los primeros registros que puede vincular): vínculo tipado (§1.3) al registro + `grantee_member_id` | `grantee_team_id` (exactamente uno), `access` (read | edit), `expires_at`, `granted_by`.

Cardinalidades: Member N:1 Role · Member N:M Team · Role 1:N RolePermission · Member 1:N PermissionOverride.

### 3.3. Configuración

**ListValue** — listas configurables genéricas.
- `list_key` ∈ {`lead_source`, `disqualify_reason`, `lost_reason`, `contact_role`, `opportunity_contact_role`, `industry`, `segment`, `company_size`, `activity_category`, `call_outcome`, `meeting_outcome`, `unit`, `payment_terms`, `proposal_decline_reason`, `service_not_renewed_reason`, `service_cancel_reason`, …}, `label jsonb`, `sort`, `is_active`, `is_system`, `color`, `metadata jsonb`.
- Las FKs a `ListValue` se validan en aplicación contra el `list_key` esperado (la FK garantiza existencia, no la lista).
- Un valor en uso no se elimina: se desactiva o se reemplaza (asistente).

**CustomFieldDefinition**
- `entity_type` (company | person | lead | opportunity | proposal | product | activity | contracted_service), `key` (inmutable, único por entidad), `label jsonb`, `help jsonb`, `field_type` (text | long_text | number | currency | percent | date | datetime | boolean | select | multiselect | member | url | email | phone | record_ref), `options jsonb`, `default_value jsonb`, `required_mode` (none | always | conditional), `is_sensitive`, `is_searchable`, `is_filterable`, `show_in_quick_create`, `section_key`, `sort`, `archived_at`.

**FieldRequirement** (P2, E8): `entity_type` (lead | opportunity), `field_ref` (campo nativo de `REQUIRABLE_FIELDS` o `cf:<clave>`; un campo sensible no puede ser obligatorio), `condition_type` (stage | deal_type | lead_status), `condition_value` (id de etapa o de estado, o el tipo de negocio). Único `(organization_id, entity_type, condition_type, condition_value, field_ref)`. Una fila es una exigencia: no hay columna `required`.

**FormLayout** (P2, E8): `entity_type` (company | person | lead | opportunity), `variant` ('' = general; para oportunidades, un tipo de negocio), `sections jsonb` (clave, título es/en y campos en orden; nativos de `FORM_FIELDS` y `cf:<clave>`), `version`, `updated_at`, `updated_by`. Único `(organization_id, entity_type, variant)`. Sólo ordena y agrupa el panel de atributos: no oculta campos ni define la creación rápida, que sigue en `show_in_quick_create` de cada campo.

**SavedView**: `entity_type` (customers | leads | opportunities | activities), `name` (único por dueño y listado), `owner_id`, `visibility` (private | team | org), `team_id` (obligatorio sólo con `team`, por CHECK), `config jsonb` (pestaña, búsqueda, filtros DSL con grupos O, orden, columnas con ancho, `groupBy`, `layout` table | board | pipeline | calendar), `sort`, `version`. La vista predeterminada no es una columna: está en ViewRoleDefault.
**ViewPin** (E8): PK `(member_id, saved_view_id)`, `sort`. Hasta 20 por usuario.
**ViewRoleDefault** (E8): PK `(organization_id, role_id, entity_type)`, `saved_view_id` (sólo una vista `org`; si deja de serlo, se borra).
**Favorite**: `member_id` + vínculo tipado al registro.

**CurrencySetting**: `currency`, `is_enabled`. **ExchangeRate**: `currency`, `rate_date date`, `rate_to_base NUMERIC(20,10)`, `source` (manual | provider). Único `(organization_id, currency, rate_date)`.

**OrgSequence**: `key` (p. ej., `proposal_number`), `period` (año), `next_value`; clave `(organization_id, key, period)`. Incremento con `UPDATE … RETURNING` en la transacción de creación. `D08`: el número es `prefijo-año-0001`, el prefijo está en `OrgSettings.proposal_number_prefix` y el contador vuelve a 1 cada año. El número se asigna al crear la propuesta, así que una eliminada deja un hueco.

### 3.4. Clientes y contactos

**Party** — supertipo de registro de cliente (registro comercial, §1.1).
- `kind` (company | person) — inmutable.
- `display_name` (desnormalizado del subtipo, para listados y búsqueda).
- `relationship_status` (contact | prospect | customer | former_customer), `customer_since date`.
- `health_status` (active | inactive | at_risk | null; sólo clientes), `health_is_manual bool`, `health_reason jsonb` (reglas que se cumplieron, o el motivo manual), `health_updated_at` (P2). Se actualizan sin cambiar `updated_at` ni `version`: los escribe el cálculo, no una edición.
- Comerciales: `segment_id → ListValue`, `industry_id → ListValue`, `price_list_id → PriceList`, `payment_terms_id → ListValue`, `preferred_currency`, `preferred_locale`, `commercial_conditions text`, `preferences jsonb`.
- `source_lead_id → Lead null`, `merged_into_id → Party null`.

**Company** (1:1 Party, PK = `party_id`, `kind = company`)
- `legal_name`, `tax_id`, `tax_id_type`, `domain citext`, `website`, `size_id → ListValue`, `structure_type` (group | company | branch | business_unit), `parent_company_id → Company null`.
- Restricciones: sin ciclos en `parent_company_id` (validación en aplicación + profundidad máx. 6); `tax_id` único por organización cuando no es nulo y no está eliminado, salvo en sucursales y unidades de negocio (índice parcial, `D32`).

**Person** (1:1 Party, `kind = person`)
- `first_name`, `last_name`, `job_title` (cargo general), `social_profiles jsonb`, `communication_consent jsonb` (`D15`).

**PartyRelationship** (Persona ↔ Empresa, N:M con atributos)
- `person_id → Person`, `company_id → Company`, `job_title`, `department`, `is_primary_contact` (de la empresa), `is_primary_company` (de la persona), `status` (current | former), `start_date`, `end_date`.
- Únicos: a lo sumo una relación `current` por par; a lo sumo un `is_primary_contact` por empresa y un `is_primary_company` por persona (índices parciales).

**PartyRelationshipRole**: `relationship_id`, `contact_role_id → ListValue(contact_role)`. N:M relación–rol.

**ContactPoint**: `party_id null` | `lead_id null` (exactamente uno), `type` (email | phone | mobile | whatsapp | other), `label` (work | personal | other), `value`, `normalized_value`, `is_primary`, `opted_out bool` (`D15`).
- Índice por `(organization_id, type, normalized_value)` para duplicados y asociación automática de correos.

**Address**: `party_id`, `type` (office | billing | shipping | other), `line1`, `line2`, `city`, `region`, `postal_code`, `country_code`, `is_primary`.

**PartyHealthHistory** (P2): `party_id`, `from_status`, `to_status`, `reason jsonb`, `changed_at`, `changed_by` (null: cálculo automático). Una fila por cambio de estado.

Cardinalidades: Party 1:1 Company|Person · Company 1:N Company (hijas) · Person N:M Company (PartyRelationship) · Party 1:N ContactPoint, Address.

### 3.5. Leads

**Lead** (registro comercial)
- `first_name`, `last_name`, `company_name`, `job_title`, `city`, `country_code`, `website`.
- `status_id → LeadStatus`, `status_changed_at`, `source_id → ListValue(lead_source)`, `source_detail`.
- `first_contacted_at`, `qualified_at`.
- `disqualify_reason_id → ListValue`, `disqualify_comment`, `disqualified_at`.
- `converted_at`, `converted_by`, `converted_person_id → Person`, `converted_company_id → Company`, `converted_opportunity_id → Opportunity` (la columna se agrega en E5, con la tabla de oportunidades).
- Datos de contacto en `ContactPoint (lead_id)`.

**LeadStatus**: `name jsonb`, `category` (open | qualified | converted | disqualified), `sort`, `is_default` (estado inicial), `color`, `is_system`.
- Invariantes: exactamente un `is_default`; al menos un estado por categoría; los de categoría `converted` y `disqualified` sólo se alcanzan mediante las acciones Convertir / Descartar (no por edición directa).

**LeadStatusHistory**: `lead_id`, `from_status_id`, `to_status_id`, `changed_at`, `changed_by`.

Reglas: un lead `converted` es de sólo lectura (salvo notas). Reabrir un descartado vuelve al estado por defecto u otro abierto. Un lead convertido no se elimina. La conversión produce al menos una persona o empresa; si después se purga ese registro, su columna `converted_*_id` queda en null y el lead sigue convertido.

### 3.6. Oportunidades y pipelines

**Pipeline**: `name jsonb`, `is_default` (uno por organización), `is_archived`, `sort`.
**PipelineTeam**: `pipeline_id`, `team_id` (si no hay filas, disponible para todos).
**PipelineStage**: `pipeline_id`, `name jsonb`, `sort`, `category` (open | won | lost), `probability smallint 0–100`, `stall_after_days null`, `is_commit bool`, `color`.
- Invariantes: exactamente una etapa `won` y una `lost` por pipeline; al menos una `open`; `won` = 100 y `lost` = 0.
- Pipeline inicial de cada organización (aprobado el 2026-12-17): «Ventas», con Calificación 10 % (estancada a los 14 días), Necesidad confirmada 30 % (21), Propuesta enviada 60 % (21), Negociación 80 % (14, compromiso), Ganada y Perdida.

**Opportunity** (registro comercial)
- `name`, `party_id → Party` (cliente: empresa o persona), `primary_contact_id → Person null`.
- `pipeline_id`, `stage_id`, `status` (open | won | lost) — desnormalizado de la categoría de la etapa.
- `deal_type` (new_business | renewal | upsell | cross_sell).
- `amount`, `currency`, `amount_base`, `fx_rate`, `probability_override smallint null` (efectiva = override ?? etapa).
- `expected_close_date date`, `closed_at`, `lost_reason_id → ListValue`, `close_comment`.
- `source_id → ListValue(lead_source)`, `source_lead_id → Lead null`.
- `accepted_proposal_id → Proposal null`, `renewal_id → Renewal null` (P2).
- `stage_entered_at`, `is_stalled bool`, `stalled_since`.
- `owner_at_close_id → Member null`, `team_at_close_id → Team null`: se fijan al cerrar y se borran al reabrir. Sirven para atribuir los indicadores de cierre (indicadores `V01`).
- Restricciones: `stage.pipeline_id = pipeline_id` (validación + FK compuesta `(pipeline_id, stage_id)` contra `PipelineStage(pipeline_id, id)`); `status='lost'` ⇒ `lost_reason_id` no nulo; `status<>'open'` ⇒ `closed_at` no nulo; `primary_contact_id` debe ser persona relacionada con el cliente o el propio cliente (validación blanda: aviso).

**OpportunityContact**: `opportunity_id`, `person_id`, `role_id → ListValue(opportunity_contact_role)`, `is_primary`. Único `(opportunity_id, person_id)`.

**OpportunityStageHistory**: `opportunity_id`, `pipeline_id`, `from_stage_id null`, `to_stage_id`, `changed_at`, `changed_by`, `seconds_in_previous_stage`, `amount_base_at_change`. Inmutable para la aplicación; sólo `app_rebase_stage_history()` (dueña `crm_system`, E13) reexpresa `amount_base_at_change` durante un cambio de moneda base de la organización actual. Base de tiempos por etapa y conversiones.

**ForecastAdjustment** (P2, `D10`, E12): `period_type` (month | quarter), `period_start`, `owner_id | team_id` (exactamente uno), `amount null` (en moneda base; null = se quitó el ajuste), `comment`, `created_by`, `created_at`. Sólo se insertan filas: el ajuste vigente es la última de cada grupo y el resto es su historial. Nunca reemplaza al valor calculado.

### 3.7. Catálogo comercial

**ProductCategory**: `name jsonb`, `parent_id null`, `sort`. Árbol.
**Product**: `kind` (product | service | bundle), `code` (único por organización si no es nulo), `name`, `name_i18n jsonb null`, `description` (rico), `category_id`, `unit_id → ListValue(unit)`, `recurrence` (one_time | monthly | quarterly | semiannual | yearly) — sirve para sugerir servicios contratados (P2), `default_term_months null`, `is_active`, `bundle_pricing` (sum_of_items | fixed) sólo para `bundle`, `custom_fields`.
**BundleItem**: `bundle_id → Product(kind=bundle)`, `product_id → Product(kind<>bundle)`, `quantity`, `sort`. Sin paquetes anidados.
**PriceList**: `name`, `currency`, `is_default` (una por moneda), `valid_from`, `valid_to`, `is_active`.
**PriceListAssignment**: `price_list_id`, `party_id null` | `segment_id null` (exactamente uno).
**ProductPrice**: `price_list_id`, `product_id`, `unit_price NUMERIC(18,4)`, `valid_from date`, `valid_to date null`.
- `D33` (2026-12-18): por `(price_list_id, product_id)` hay a lo sumo un precio habitual (`valid_to` nulo) y precios temporales con `valid_to` que no se superponen entre sí (restricción de exclusión GiST sobre las filas con fin). En sus fechas, el temporal reemplaza al habitual.
- Sin impuestos (`D42`): precios y totales son netos.
**DiscountRule**: `name`, `scope_type` (all | product | category | price_list | segment | party), `scope_id`, `discount_type` (percent | amount), `value`, `max_without_approval_pct null`, `valid_from`, `valid_to`, `priority`, `is_stackable`, `is_active`.

**Resolución de precio** (dominio puro en `@crm/shared/commerce`, compartido por API y editor): cliente → lista asignada al cliente › lista de su segmento › lista predeterminada de la moneda → precio vigente a la fecha de la propuesta → descuentos aplicables por prioridad.

### 3.8. Propuestas

**Proposal** (registro comercial)
- `number` (único por organización, de `OrgSequence`), `title`, `opportunity_id not null`, `party_id` (= cliente de la oportunidad al crear), `contact_person_id`.
- `status` (draft | pending_approval | approved | sent | accepted | declined | expired | withdrawn | superseded).
- `current_version_id`, `accepted_version_id null`, desnormalizados de la versión actual: `currency`, `total`, `total_base`, `valid_until`, `sent_at`.
- `first_sent_at` (fecha del primer envío de cualquier versión; base de K31), `decided_at`, `decline_reason_id`.

**ProposalVersion**
- `proposal_id`, `version_number` (único por propuesta), `status` (draft | pending_approval | approved | changes_requested | sent | superseded).
- `currency`, `price_list_id`, `fx_rate_to_base`, `valid_until date`, `template_id`, `locale`.
- Contenido: `intro`, `terms` (snapshot del texto de condiciones), `notes_to_customer`, `global_discount_type`, `global_discount_value`.
- Totales: `subtotal`, `discount_total`, `total`, `total_base` (calculados en dominio y persistidos).
- `pdf_file_id → File null` (se fija una sola vez; un archivo de propuesta no se puede eliminar), `pdf_requested_at`, `sent_at`, `sent_by`, `locked_at`.
- **Invariante de inmutabilidad**: con `locked_at` no nulo (al enviarse), ni la versión ni sus secciones y líneas se modifican (verificado en aplicación + triggers `proposal_version_guard` y `proposal_content_guard`). En una versión bloqueada sólo cambian `status` (a `superseded`), `pdf_file_id` (una vez) y `pdf_requested_at`; se borra sólo al purgar su propuesta.

**ProposalSection**: `version_id`, `title`, `sort`.
**ProposalLine**: `version_id`, `section_id null`, `sort`, `line_type` (product | bundle | bundle_component | custom), `product_id null`, `parent_line_id null` (componentes de paquete), `name`, `description`, `quantity NUMERIC(18,4)`, `unit_label`, `list_unit_price` (snapshot), `unit_price`, `discount_type`, `discount_value`, `discount_rule_id null`, `line_subtotal`, `line_total`, `recurrence` (snapshot del producto, P2).
- `custom` ⇒ `product_id` nulo. Los precios quedan copiados: cambios en el catálogo no alteran propuestas existentes.

**ApprovalRule**: `name`, `conditions jsonb` (descuento máximo de línea/global > X %, total base > Y, contiene conceptos libres), `approver_type` (member | role | team_supervisor | owner_supervisor), `approver_ref`, `sort`, `is_active`.
**ProposalApproval**: `version_id`, `approval_rule_id`, `approver_member_id`, `step`, `status` (pending | approved | rejected), `comment`, `decided_at`.
**ProposalDecision**: `proposal_id`, `version_id`, `decision` (accepted | declined), `decided_by_person_id null`, `decided_by_name`, `decided_at`, `evidence_file_id null`, `reason_id null`, `comment`, `recorded_by`.
**ProposalTemplate**: `name`, `layout jsonb` (bloques), `branding jsonb` (logo como imagen embebida, colores, tipografía; `DP10`: la marca vive en la plantilla hasta que exista el contrato C10 de la plataforma), `page_size`, `default_terms_template_id`, `is_default`.
**TermsTemplate**: `name`, `body jsonb` (por idioma), `is_default`.

Totales (`D42`, sin impuestos): el descuento de línea se aplica sobre cantidad × precio, el global sobre la suma de líneas, y cada importe se redondea a los decimales de la moneda. Una regla de aprobación aplica si se cumple cualquiera de sus condiciones; cada regla aplicable agrega un paso con su aprobador, que no puede ser quien la envía a aprobar ni su responsable.

Reglas: sólo una propuesta `accepted` por oportunidad (índice parcial); aceptar con "marcar ganada" ejecuta el cierre ganado de la oportunidad en la misma transacción y marca las otras propuestas abiertas como `superseded` si el usuario lo elige.

### 3.9. Actividades

**Activity**
- `type` (call | meeting | email | task), `category_id → ListValue(activity_category)`, `subject`, `description` (rico).
- `status` (planned | completed | cancelled), `priority` (low | normal | high).
- Tiempo: `due_at` (momento desde el que está vencida; en una reunión, su fin), `original_due_at` (primer vencimiento asignado, que no cambia al reprogramar; base de K29), `start_at`, `end_at`, `all_day`, `timezone`, `duration_minutes`.
- `direction` (inbound | outbound | null) para llamadas/correos, `outcome_id → ListValue`, `location`.
- `owner_id` (responsable), `assigned_by null`, `team_id null`, `completed_at`, `completed_by`.
- `recurrence_id → ActivityRecurrence null`, `recurrence_date null`, `is_recurrence_exception`.
- `source` (manual | automation | import | sync | system), `automation_run_id null`, `email_message_id null` (P2).
- `custom_fields`.
- Restricciones: `completed` ⇒ `completed_at` no nulo; `meeting` ⇒ `start_at` y `end_at`; `task` ⇒ `due_at` o sin fecha permitido.
- "Vencida" es derivado: `status = planned AND due_at < now()`. `overdue_notified_at` evita repetir el aviso.

**ActivityLink**: patrón §1.3 (party, lead, opportunity, proposal, contracted_service) + `is_primary`. Una actividad tiene ≥ 1 vínculo salvo tareas personales (`D34`).
**ActivityParticipant**: `activity_id`, `member_id null` | `person_id null` | `email null` (exactamente uno), `response` (pending | accepted | declined | null).
**ActivityRecurrence**: `rrule` (RFC 5545), `dtstart`, `until null`, `count null`, `timezone`, `template jsonb` (datos de la actividad base), `generated_until date`, `ended_at null` (serie eliminada).
**Reminder**: `activity_id`, `member_id`, `minutes_before`, `remind_at` (se recalcula al reprogramar), `status` (pending | sent | cancelled), `sent_at`. El canal lo deciden las preferencias.
**ActivityTemplate**: `name`, `type`, `category_id`, `subject`, `description`, `duration_minutes`, `priority`, `default_due_offset_days`, `translations jsonb` (E13: nombre, asunto y descripción en el otro idioma).

### 3.10. Colaboración, etiquetas y línea de tiempo

**Note**: `body jsonb` (documento del editor) + `body_text` (para búsqueda), `visibility` (private | shared), `author_id`, `is_pinned`. **NoteLink**: patrón §1.3.
**Comment** (P2, E13): exactamente uno de `party_id`, `lead_id`, `opportunity_id`, `proposal_id`, `activity_id`, `service_id` + `parent_id null` (hilo de un nivel; hasta 200 respuestas), `body jsonb`, `body_text`, `author_id`, `edited_at`, `deleted_at`, `deleted_by`. Un comentario borrado con respuestas queda como "eliminado".
**Mention** (E13): `source_type` (note | comment | activity), `source_id`, `mentioned_member_id`, `notified_at` (null: no se notificó porque no tenía acceso al registro, o la nota era privada). Único `(source_type, source_id, mentioned_member_id)`: editar el texto no vuelve a notificar.
**File**: `storage_key`, `filename`, `mime_type`, `size_bytes`, `sha256`, `scan_status` (pending | clean | infected | failed), `kind` (upload | generated_pdf | import_source | export_result | template_asset), `visibility` (normal | restricted), `uploaded_by`. **FileLink**: patrón §1.3.
**Tag**: `name` (único por organización, case-insensitive), `color`, `entity_scope text[]` (entidades donde se ofrece). **TagAssignment**: `tag_id` + vínculo tipado (party, lead, opportunity, proposal, product). Único por `(tag, registro)`.
**TimelineEntry** (preparada para particionarse por mes): `occurred_at`, `entry_type` (created | updated_key_fields | owner_changed | stage_changed | status_changed | converted | merged | activity_logged | activity_completed | note_added | file_added | proposal_version_sent | proposal_decided | email_sent | email_received | service_renewed | automation_action | …), `actor_type` (member | system | automation | import | integration), `actor_id`, `source_type`, `source_id`, `payload jsonb` (datos para renderizar sin consultas extra), `author_private_member_id null` (para notas privadas).
**TimelineEntryLink**: patrón §1.3; una entrada aparece en varias fichas (p. ej., una llamada en la oportunidad, la empresa y el contacto).

### 3.11. Ciclo de vida y renovaciones (P2)

**ContractedService** (registro comercial, sin `custom_fields`, `last_interaction_at` ni `next_activity_at`: la interacción se mide en el cliente)
- `party_id` (cliente), `product_id null`, `name`, `description`.
- `origin_opportunity_id null`, `origin_proposal_line_id null`.
- `status` (active | expiring | expired | not_renewed | cancelled). No hay `renewed`: un servicio renovado sigue activo con un período nuevo.
- `renewal_mode` (manual | automatic_informative), `renewal_notice_days` (0–365; por defecto el de la organización, 30), `term_months null` (duración de cada período; null: indefinido, obligatorio en modo automático), `recurrence`, `recurring_amount` (por cada cobro de `recurrence`), `currency`.
- `current_term_id → ServiceTerm`, `cancelled_at`, `cancel_reason_id`, `cancel_comment`.
- La moneda base va en cada período (`ServiceTerm.amount_base`), no en el servicio.

**ServiceTerm**: `contracted_service_id`, `term_number`, `start_date`, `end_date null` (indefinido), `amount` (del período completo), `currency`, `amount_base`, `fx_rate` (tasa del inicio del período; en una renovación ganada, la congelada al cerrar la oportunidad, `D09`), `renewal_id null` (renovación que lo originó). Sin superposición de períodos por servicio (exclusión GiST).

**Renewal**: `contracted_service_id`, `term_id` (período que vence, único), `due_date`, `status` (upcoming | in_progress | renewed | not_renewed | cancelled), `opportunity_id null` (tipo `renewal`, única), `new_term_id null` (obligatorio si `renewed`), `outcome_reason_id null`, `outcome_comment`, `is_automatic` (renovación automática informativa, que se puede deshacer), `notice_sent_at` (aviso de vencimiento enviado), `decided_at`, `decided_by`, `owner_id`, `version`.

**HealthRuleSet**: una fila por organización; `rules jsonb` con los umbrales de `D04` (`atRiskNoInteractionDays` 60, `overdueRenewalGraceDays` 0, `activeWonMonths` 12), `version`.

**OrgSettings** suma `renewal_pipeline_id null` (null: el predeterminado) y `renewal_notice_days` (30).

Cardinalidades: Party 1:N ContractedService · ContractedService 1:N ServiceTerm · ServiceTerm 1:0..1 Renewal · Renewal 0..1:1 Opportunity.

### 3.12. Objetivos, reportes, automatizaciones y comunicación

**Goal** (P2, E12): `name`, `metric` (won_amount | won_count | new_opportunities | leads_converted | activities_completed | renewals_amount), `period_type` (month | quarter | year | custom), `period_start`, `period_end`, `target_value` (> 0), `currency null` (null = base), `owner_id | team_id` (exactamente uno; se guarda como responsable o equipo para que el alcance de `goals.view` se aplique igual que en el resto), `team_attribution` (record_team | members; sólo y siempre con equipo, `V08`), `filters jsonb` (pipeline, deal_type, tipo de actividad, según la métrica), `recurring`, `series_id null`, `created_by`, `version`, `deleted_at`. Índice único parcial `(series_id, period_start)` para que una serie recurrente no duplique un período.
**GoalProgressSnapshot** (E12): `goal_id`, `snapshot_date`, `actual_value`, `expected_value`. Único `(goal_id, snapshot_date)`. Se calcula sobre toda la organización, sin el alcance de quien mira.
**DashboardLayout**: `member_id null`, `role_id null` (exactamente uno), `widgets jsonb` (id, oculto y, en los reportes fijados, `report_id`), `updated_by`. Únicos `(organization_id, member_id)` y `(organization_id, role_id)`. Desde E12 Inicio usa, en orden, la del usuario, la de su rol y la de su perfil (código). Posición, tamaño y filtros por widget no se implementaron: no hubo requisito.
**SavedReport** (P2, E12): `name`, `definition jsonb` (indicador del catálogo K, hasta 2 agrupaciones, filtros y gráfico; sin período), `owner_id`, `visibility` (private | team | org), `team_id` (con `team`), `version`, `deleted_at`.
**PipelineSnapshot**: `snapshot_date`, `pipeline_id`, `stage_id`, `owner_id`, `team_id`, `deal_type`, `open_count`, `amount_base`, `weighted_base`, `stalled_count`, `stalled_amount_base`, `without_amount`, `without_rate`, `fx_rates_used jsonb`. Una fila por `(org, fecha, etapa, owner, equipo, tipo de negocio)`: el equipo y el tipo se agregaron al grano para que los filtros de reportes funcionen también en fechas pasadas. `without_amount` y `without_rate` cuentan las oportunidades que quedaron fuera de los importes. **PipelineSnapshotRun**: `(organization_id, snapshot_date)`, `taken_at`; marca que el día se tomó aunque no hubiera oportunidades abiertas. Es la fuente de los indicadores de stock para fechas pasadas ([indicadores.md §1.1](indicadores.md#11-período-y-fecha-de-corte--r-per)).
**ForecastSnapshot** (P2, E12): `snapshot_date`, `period_type` (month | quarter), `period_start`, `owner_id`, `team_id`, `pipeline_id`, `deal_type`, `won_base`, `commit_base`, `weighted_base`, `pipeline_base`. Se toma junto con el de pipeline del mismo día y deja ver Comprometido y Pipeline de períodos pasados.

**AutomationRule** (P2, E11): `name`, `name_key`, `entity_type` (lead | party | opportunity | service), `status` (draft | active | paused | errored), `current_version_id`, `owner_id` (quien la guardó o activó por última vez; sus permisos se validan antes de cada ejecución), `consecutive_failures`, `last_run_at`, `paused_reason` (owner_without_permission | too_many_records, cuando la pausa el sistema).
**AutomationRuleVersion**: `rule_id`, `version` (único por regla), `trigger jsonb`, `conditions jsonb`, `actions jsonb`, `options jsonb` (aplicar a existentes), `created_by`. Las versiones no se editan: cada cambio de contenido crea una.
**AutomationRun**: `rule_id`, `rule_version_id`, `trigger_key` (id del evento, o `date:<día>`, `schedule:<día>`, `existing:<versión>`), `entity_type`, `entity_id`, `status` (queued | running | succeeded | skipped | failed), `depth` (0 a 10; el motor corta en 3), `skip_reason`, `error jsonb`, `started_at`, `finished_at`. Único `(rule_version_id, trigger_key, entity_id)` (idempotencia). Se previó particionarla; no lo está (deuda de E11).
**AutomationRunStep**: `run_id`, `step_index` (único por ejecución), `action_type`, `status` (pending | succeeded | skipped | failed), `due_at` (demora de la acción), `attempts`, `result jsonb`, `error`, `finished_at`.
**Sequence**: `name`, `name_key`, `entity_type` (lead | person | opportunity), `status` (draft | active | paused), `exit_conditions jsonb` (replied | stage_changed | converted; la salida manual siempre está), `send_window jsonb` (días y horario en la zona de la organización), `owner_id`. **SequenceStep**: `sequence_id`, `step_index`, `wait_days` (0 a 365), `business_days bool` (lunes a viernes, sin feriados), `action_type` (create_task | send_email | notify), `config jsonb`.
**SequenceEnrollment**: `sequence_id`, exactamente uno de `lead_id`, `party_id`, `opportunity_id`, `status` (active | paused | completed | exited), `current_step`, `next_run_at` (obligatoria si está activa), `exit_reason`, `last_error`, `enrolled_by`, `enrolled_by_rule`, `enrolled_at`, `finished_at`. Una sola inscripción viva por `(secuencia, registro)` (índice único parcial).
**AssignmentPool**: `name`, `strategy` (round_robin | weighted), `members jsonb` (member_id, peso, activo), `cursor` (round-robin), `state jsonb` (pesos acumulados del ponderado). Sólo reciben quienes están activos en el grupo y en la organización (`D20`: no hay ausencias); `respect_availability` no se implementó.

**EmailThread** (P2, E10): `subject`, `owner_id` (quien escribió primero o el dueño de la dirección BCC), `team_id` (el equipo del primer registro vinculado que lo tenga; el alcance de `communication.view` se aplica sobre ambos), `last_message_at`, `message_count`, `has_outbound`, `has_inbound`, `link_count`. **EmailMessage**: `thread_id`, `direction` (outbound | inbound), `message_id_header` (único por organización), `in_reply_to`, `from_address`, `from_name`, `to jsonb`, `cc jsonb`, `bcc jsonb`, `subject`, `body_doc jsonb` (lo escrito en el redactor), `body_html` (saneado), `body_text`, `status` (scheduled | queued | sent | bounced | failed | received; `inbound` ⇔ `received`), `error_detail`, `scheduled_at` (obligatoria si está programado), `sent_at`, `received_at`, `sent_by` (obligatorio si `source = crm`), `provider_message_id`, `template_id`, `proposal_id`, `proposal_version_id`, `tracking_enabled`, `open_count`, `first_opened_at`, `click_count`, `follow_up_at`, `send_lease_until` (evita envíos dobles entre reintentos y el barrido), `source` (crm | reply_tracking | bcc_dropbox | gmail | outlook; los dos últimos, sincronizados desde el buzón conectado en E15), `mailbox_connection_id null` (E15: sale desde ese buzón; si al enviar ya no está activo, falla y no cambia de remitente). `draft` y `delivered` no se usan: no hay borradores guardados y la entrega depende de los webhooks del proveedor (`D28`).
**EmailThreadLink**: el vínculo es del hilo, no de cada mensaje: `thread_id` y exactamente uno de `party_id`, `lead_id`, `opportunity_id` (una persona es un `party`). Cada mensaje enviado o recibido de un hilo vinculado es una Activity de tipo email completada (`activity.email_message_id`, única), y por ella llega a la línea de tiempo. **EmailAttachment**: `message_id`, `file_id`. **EmailTrackingEvent**: `message_id`, `type` (open | click), `url`, `occurred_at`.
**EmailTemplate**: `name`, `name_key`, `category`, `locale`, `subject`, `body jsonb`, `visibility` (private | team | org), `owner_id`, `team_id`, `version`, `updated_by`, `variants jsonb` (E13: asunto y cuerpo por idioma; se usa el del idioma del destinatario y, si no hay, el principal).
**InboundAddress**: `token` (único global), `purpose` (bcc_dropbox | reply_tracking), y `member_id` (BCC personal) o `thread_id` (dirección de respuesta del hilo), según el propósito. **OrgSettings** suma `email_tracking_enabled` (`D15`, apagado por defecto) y **UserPreference** suma `email_signature jsonb`.

### 3.13. Sistema

**AuditLog** (append-only, particionada por mes): `occurred_at`, `actor_type`, `actor_id`, `category`, `action` (create | update | delete | restore | merge | transfer | convert | win | lose | permission_change | export | import | login_event | …), `entity_type`, `entity_id`, `changes jsonb` (`{campo: [anterior, nuevo]}`), `context jsonb` (origen, regla, importación), `request_id`, `ip`, `user_agent`.
**DomainEvent** (particionada): `event_type`, `schema_version`, `entity_type`, `entity_id`, `actor`, `payload jsonb`, `occurred_at`, `dispatched_at`.
**Notification**: `recipient_id → Member`, `type`, vínculo tipado opcional, `title_key`, `params jsonb`, `read_at`, `dedupe_key`, `group_key`, `group_count`, `parent_id null` (notificación que la agrupa), `in_app` (false: sólo correo). E13: `snoozed_until` (pospuesta: fuera de la bandeja hasta esa hora), `digest` (null | daily | weekly: va en un resumen en vez de un correo inmediato) y `digested_at`.
**NotificationDelivery**: `notification_id`, `channel` (email | push), `status`, `sent_at`, `error`, `not_before` (E13: fin del horario silencioso).
**NotificationPreference**: `member_id`, `notification_type`, `channel`, `frequency` (immediate | daily | weekly | off). Valores por defecto de organización con `member_id` nulo.
**PushSubscription** (P2, E13): `member_id`, `endpoint` (único por organización), `keys jsonb`, `user_agent`, `last_used_at`. Se borra cuando el servicio de push responde que ya no existe.
**BaseCurrencyChange** (E13): `from_currency`, `to_currency`, `status` (pending | running | done | failed), `requested_by`, `requested_at`, `started_at`, `finished_at`, `error`, `counts jsonb` (registros reconvertidos por tabla). Uno solo en curso por organización (índice único parcial).
**SearchDocument**: `entity_type`, `entity_id`, `title`, `subtitle`, texto normalizado para trigramas, `owner_id`, `team_id`, `updated_at`. Único `(organization_id, entity_type, entity_id)`.
**ImportJob**: `entity_type` (companies | people | leads | opportunities | activities), `created_by`, `filename`, `size_bytes`, `storage_key null` (null cuando el archivo ya se borró), `sheets jsonb`, `sheet`, `headers jsonb`, `status` (uploading | analyzing | mapping | validating | ready | running | completed | failed | cancelled | reverting | reverted), `mapping jsonb`, `match_by`, `strategy`, `skip_empty`, `options jsonb` (responsable, equipo y etiqueta de la ejecución), `counts jsonb` (filas por estado; se conservan al borrar las filas), `error`, `started_at`, `finished_at`, `reverted_at`, `rows_purged_at`. No hay `error_report_file_id`: el reporte de errores se genera a pedido a partir de las filas, mientras se conservan.
**ImportRow**: `import_id`, `row_number`, `raw jsonb`, `normalized jsonb`, `status` (pending | create | update | invalid | skipped | created | updated | failed | reverted), `errors jsonb` (`[{header, code}]`), `target_id`. Retención 30 días.
**ImportMappingTemplate**: `entity_type`, `name`, `mapping jsonb`, `owner_id`. Único `(organization_id, owner_id, entity_type, name)`.
**ExportJob**: `entity_type` (customers | leads | opportunities | proposals | activities | products | audit), `query jsonb`, `columns jsonb`, `format` (csv | xlsx), `locale`, `status` (queued | running | ready | failed | expired), `large` (superó el límite inmediato), `row_count`, `storage_key`, `filename`, `size_bytes`, `error`, `expires_at`, `requested_by`. Sin `approved_by`: D14 resolvió permiso + límites + auditoría, sin aprobación.
**DuplicateCandidate**: `entity_type` (company | person | lead), `record_a_id`, `record_b_id` (`a < b`), `score`, `reasons jsonb`, `status` (open | dismissed | merged), `resolved_by`, `resolved_at`. Único por par.
**MergeRecord**: `entity_type`, `survivor_id`, `merged_id`, `field_decisions jsonb`, `merged_snapshot jsonb` (estado completo del absorbido), `moved_relations jsonb` (ids trasladados, para deshacer), `merged_by`, `merged_at`, `reverted_at`.

### 3.14. Integraciones futuras

**IdentityLink** (E17, `D06`/`DP11`): vínculo de un cliente con un sujeto global de la plataforma ([integracion-plataforma.md §5](integracion-plataforma.md#5-identidad-global-y-propiedad-de-clientes-entre-productos-d06dp11)).
- `party_id → Party` (sólo Party; los leads no se vinculan), `global_subject_id` (opaco), `subject_kind` (person | organization; coincide con el tipo del cliente), `status` (active | unlinked), `link_method` (manual | created_from), `linked_by`, `linked_at`, `unlinked_by`, `unlinked_at`, `unlink_reason` (manual | merged | subject_merged).
- Índices parciales: a lo sumo un vínculo `active` por Party y un Party `active` por `global_subject_id` en la organización.
- La fusión de clientes pasa el vínculo al sobreviviente; `subject.merged` actualiza `global_subject_id`.

**SharedProjection** (E17): datos recibidos de otro producto bajo una política. Sólo lectura; se borran al desvincular o al revocarse la política.
- `party_id`, `source_product` (commerce | desk | projects; la base rechaza cualquier otro, Clinic incluido), `projection_type` (hoy sólo `support_summary` de Desk), `payload jsonb` (sólo los campos de la política), `policy_ref`, `source_updated_at`, `received_at`. Único `(organization_id, party_id, source_product, projection_type)`.

**ExternalReference**: referencias a sistemas externos y a entidades Veltrix que no son sujetos: `entity_type`, `entity_id`, `system` (external:import | projects | commerce), `external_id`, `metadata jsonb` (E17: nombre o número que devolvió el otro producto). Único `(organization_id, system, entity_type, external_id)`.
**ApiClient** (E14, `D24`): cliente de la API pública. La plataforma emite su token (C11).
- `member_id → Member` (cuenta técnica con estado `integration`; su rol del CRM limita lo que ve y hace).
- `name`, `client_id` (el de la plataforma), `scopes text[]` (`{módulo}.read|write`; la escritura incluye la lectura), `status` (active | revoked), `last_used_at` (precisión de un minuto), `created_by`, `revoked_at`, `revoked_by`, `version`.
- Únicos `(organization_id, member_id)` y `(organization_id, client_id)`.

**WebhookSubscription** (E14): webhook de un cliente de API.
- `api_client_id → ApiClient`, `url`, `description`, `events text[]` (nombres públicos, p. ej., `customer.created`).
- `secret_ciphertext` (AES-256-GCM con `INTEGRATIONS_ENCRYPTION_KEY`), `secret_hint`.
- `status` (active | paused | disabled), `consecutive_failures`, `last_delivery_at`, `disabled_at`, `created_by`, `version`.
- Revocar el cliente pausa sus webhooks. Tras 20 intentos fallidos seguidos queda `disabled` y se avisa a quien lo creó.

**WebhookDelivery** (E14): una entrega de un evento a un webhook.
- `subscription_id → WebhookSubscription` (se borra con él), `event_id` (el del outbox), `event_type`, `payload jsonb` (tipo, id del registro, fecha, versión y nombres de los campos cambiados; sin valores).
- `status` (pending | succeeded | failed), `attempts`, `next_attempt_at`, `response_status`, `error`, `duration_ms`, `delivered_at`.
- Único `(subscription_id, event_id)`. Se conservan 30 días.

**MailboxConnection** (E15): buzón de Gmail u Outlook de un miembro. A lo sumo uno por miembro: único `(organization_id, member_id)`.
- `member_id → Member`, `provider` (google | microsoft), `address`, `status` (active | reauth_required).
- `tokens_ciphertext` (tokens OAuth cifrados con AES-256-GCM y `INTEGRATIONS_ENCRYPTION_KEY`), `scopes text[]`.
- `sync_cursor jsonb` (historyId de Gmail; deltaLink por carpeta de Graph; fecha en Mailpit), `synced_from` (al conectar, 30 días atrás), `last_synced_at`, `last_error`.
- `exclusions text[]` (direcciones o dominios `@dominio` que nunca se registran, hasta 200), `connected_at`, `version`.
- Desconectar borra la fila y revoca los tokens. Los correos ya registrados quedan: pertenecen a los registros.
**CalendarConnection** (P3, `D19`): análoga para calendarios.
**WhatsAppNumber** (E16, `D35`): número de WhatsApp Business de la organización.
- `phone_number_id` (de Meta, único en todo el CRM: con él se resuelve la organización del webhook), `waba_id`, `display_phone`, `name`, `status` (active | disabled).
- `token_ciphertext` (token del usuario del sistema de Meta, cifrado con AES-256-GCM y `INTEGRATIONS_ENCRYPTION_KEY`), `templates_synced_at`, `created_by`, `version`.
**WhatsAppTemplate** (E16): plantilla copiada de Meta (sólo lectura). Única `(number_id, name, language)`.
- `category`, `status` (tal como lo informa Meta: sólo `APPROVED` se puede enviar), `body_text` con `{{n}}`, `param_count`, `synced_at`.
**WhatsAppConversation** (E16): una por par número–teléfono, única `(organization_id, number_id, contact_phone)`.
- `contact_phone` (E.164), `contact_name` (perfil de WhatsApp), `owner_id?` (null = "Sin vincular", sólo alcance de organización), `team_id?`.
- `last_message_at`, `last_inbound_at` (abre la ventana de 24 h), `last_message_preview`, `unread_count`, `link_count`.
**WhatsAppConversationLink** (E16): registros en cuya ficha aparece; exactamente uno de `party_id`, `lead_id`, `opportunity_id`.
**WhatsAppMessage** (E16): `direction` (outbound | inbound), `provider_message_id` (`wamid`, único por organización), `type`, `body`, `template_name`, `template_language`, `template_params`, `file_id? → File`.
- `status` (queued | sent | delivered | read | failed | received; sólo avanza), `error_detail`, `sent_by`, `sent_at`, `delivered_at`, `read_at`, `received_at`.
**WhatsAppConsent** (E16): consentimiento por teléfono, único `(organization_id, phone)`.
- `status` (granted | revoked), `source` (form | verbal | written | other), `note`, `granted_at`, `granted_by`, `revoked_at`, `revoked_by`, `revoke_reason` (manual | keyword), `version`. Los cambios quedan en auditoría.
**LeadCaptureForm** (P3, `D18`): formularios públicos de captura.


### 3.15. Automatizaciones inteligentes

E18 (`D36`). Los valores calculados se escriben fuera de la edición del registro: no cambian `updated_at` ni `version`.
- **Lead:** `score smallint?` (0–100), `priority?` (high | medium | low), `score_reasons jsonb?` (`[{key, points}]`), `scored_at?`. Índice `(organization_id, priority, score desc)`. Sin valor cuando el lead está cerrado.
- **Opportunity:** `at_risk bool`, `risk_reasons jsonb` (`[{key, params}]`), `risk_since?`. Índice parcial sobre `at_risk`.
- **OrgSettings:** `intelligence jsonb`. Guarda los umbrales `inactivityDays`, `slowFactor`, `highScore` y `lowScore`; la clave que falta toma el valor por defecto.

**SuggestionDismissal:** sugerencia descartada.
- Campos: `entity_type` (lead | opportunity), `entity_id`, `key` (incluye el contexto de la sugerencia), `dismissed_by`, `dismissed_at`, `expires_at` (14 días).
- Único `(organization_id, entity_type, entity_id, key)`. Con RLS.

### 3.16. Uso de la PWA

**UsageDaily** (E19, `D43`): contadores de uso agregados para evaluar una aplicación nativa ([indicadores.md §3.7](indicadores.md#37-uso-de-la-pwa-e19-d43)).
- Clave: `(organization_id, day, device, os, mode, event)`. Más `count`.
- Dominios: `device` (mobile | tablet | desktop), `os` (ios | android | other), `mode` (installed | browser), `event` (`USAGE_EVENTS`).
- No identifica personas, registros ni navegadores. Con RLS. Se conserva 400 días (`app_purge_usage`).
- El reporte entre organizaciones usa `app_usage_report`, que devuelve totales por semana y cuántas organizaciones aportaron, sin identificarlas.

---

## 4. Diagramas

### 4.1. Núcleo comercial

```mermaid
erDiagram
  MEMBER ||--o{ TEAM_MEMBERSHIP : pertenece
  TEAM ||--o{ TEAM_MEMBERSHIP : agrupa
  ROLE ||--o{ MEMBER : asignado

  PARTY ||--|| COMPANY : "es (kind=company)"
  PARTY ||--|| PERSON : "es (kind=person)"
  COMPANY ||--o{ COMPANY : "matriz de"
  PERSON ||--o{ PARTY_RELATIONSHIP : trabaja_en
  COMPANY ||--o{ PARTY_RELATIONSHIP : tiene_contactos
  PARTY ||--o{ CONTACT_POINT : tiene
  LEAD ||--o{ CONTACT_POINT : tiene

  LEAD }o--|| LEAD_STATUS : estado
  LEAD |o--o| PERSON : convertido_en
  LEAD |o--o| COMPANY : convertido_en
  LEAD |o--o| OPPORTUNITY : convertido_en

  PIPELINE ||--|{ PIPELINE_STAGE : contiene
  OPPORTUNITY }o--|| PIPELINE_STAGE : etapa
  OPPORTUNITY }o--|| PARTY : cliente
  OPPORTUNITY ||--o{ OPPORTUNITY_CONTACT : contactos
  OPPORTUNITY ||--o{ OPPORTUNITY_STAGE_HISTORY : historial

  OPPORTUNITY ||--o{ PROPOSAL : tiene
  PROPOSAL ||--|{ PROPOSAL_VERSION : versiones
  PROPOSAL_VERSION ||--o{ PROPOSAL_LINE : lineas
  PROPOSAL_LINE }o--o| PRODUCT : referencia
  PRODUCT ||--o{ PRODUCT_PRICE : precios
  PRICE_LIST ||--o{ PRODUCT_PRICE : contiene

  PARTY ||--o{ CONTRACTED_SERVICE : contrata
  CONTRACTED_SERVICE ||--|{ SERVICE_TERM : periodos
  SERVICE_TERM ||--o| RENEWAL : renovacion
  RENEWAL |o--o| OPPORTUNITY : gestiona

  ACTIVITY ||--|{ ACTIVITY_LINK : vinculada_a
  ACTIVITY_LINK }o--o| PARTY : ""
  ACTIVITY_LINK }o--o| LEAD : ""
  ACTIVITY_LINK }o--o| OPPORTUNITY : ""
  ACTIVITY_LINK }o--o| PROPOSAL : ""
```

### 4.2. Propiedad y visibilidad (aplica a todo registro comercial)

```mermaid
erDiagram
  REGISTRO_COMERCIAL }o--|| MEMBER : "owner_id (1 exacto)"
  REGISTRO_COMERCIAL }o--o| TEAM : "team_id (opcional)"
  REGISTRO_COMERCIAL ||--o{ RECORD_SHARE : compartido
  RECORD_SHARE }o--o| MEMBER : con
  RECORD_SHARE }o--o| TEAM : con
  REGISTRO_COMERCIAL ||--o{ TAG_ASSIGNMENT : etiquetas
  REGISTRO_COMERCIAL ||--o{ TIMELINE_ENTRY_LINK : linea_de_tiempo
  REGISTRO_COMERCIAL ||--o{ AUDIT_LOG : auditoria
```

---

## 5. Invariantes de negocio (verificar con pruebas)

1. Todo registro comercial tiene exactamente **un** responsable activo o, si el responsable fue desactivado, queda señalado para transferencia (no se reasigna automáticamente salvo regla configurada).
2. `team_id`, si existe, debe ser un equipo activo; no se exige que el responsable pertenezca a él (`S07`), pero la UI lo advierte.
3. `Opportunity.status` coincide siempre con la categoría de su etapa; sólo las acciones *win/lose/reopen* cambian a/desde etapas de cierre.
4. Oportunidad perdida ⇒ motivo; ganada o perdida ⇒ `closed_at`; ganada ⇒ `amount_base` y `fx_rate` fijados.
5. Una versión de propuesta enviada es inmutable; editar crea nueva versión.
6. Una sola propuesta aceptada por oportunidad.
7. La conversión de lead es atómica: o se crean/vinculan todos los registros elegidos y el lead pasa a convertido, o nada.
8. Un lead convertido no puede volver a convertirse; puede consultarse siempre.
9. Fusión: el registro absorbido queda con `merged_into_id` y en papelera; todas sus relaciones se trasladan al sobreviviente; se registra `MergeRecord` y auditoría.
10. No hay ciclos en jerarquías de empresas ni en categorías de productos.
11. Los precios y totales de propuestas son copias (snapshot); nunca se recalculan desde el catálogo tras el envío.
12. Toda mutación de datos de negocio produce exactamente una entrada de auditoría por registro afectado y los eventos de dominio correspondientes en la misma transacción.
13. Ningún dato de una organización es legible desde el contexto de otra (RLS + pruebas).

---

## 6. Índices clave (orientativos)

| Tabla | Índice | Uso |
|---|---|---|
| Todas las de negocio | `(organization_id, …)` como prefijo | Aislamiento y planificación |
| party | `(organization_id, kind, relationship_status)`, `(organization_id, owner_id)`, `(organization_id, team_id)`, trigram en `display_name` | Listados y pestañas |
| company | `(organization_id, domain)`, parcial único `(organization_id, tax_id)` | Duplicados |
| contact_point | `(organization_id, type, normalized_value)` | Duplicados, asociación de correos |
| lead | `(organization_id, status_id)`, `(organization_id, owner_id, status_id)` | Listados |
| opportunity | `(organization_id, pipeline_id, stage_id)` incl. `amount_base`, `(organization_id, owner_id, status)`, `(organization_id, expected_close_date) WHERE status='open'`, `(organization_id, is_stalled) WHERE status='open'` | Kanban, pronóstico, estancadas |
| opportunity_stage_history | `(organization_id, opportunity_id, changed_at)`, `(organization_id, to_stage_id, changed_at)` | Conversiones |
| activity | `(organization_id, owner_id, status, due_at)`, `(organization_id, start_at)` | Mi día, calendario |
| activity_link y otros vínculos | por cada FK tipada | Línea de tiempo y listas relacionadas |
| timeline_entry_link | `(organization_id, <fk>, occurred_at DESC)` | Línea de tiempo |
| audit_log | `(organization_id, entity_type, entity_id, occurred_at DESC)`, `(organization_id, occurred_at DESC)`, `(organization_id, actor_id, occurred_at)` | Historial y consulta |
| search_document | GIN de trigramas sobre el texto normalizado | Búsqueda |
| notification | `(organization_id, recipient_id, read_at, created_at DESC)` | Bandeja |

---

## 7. Borrado, fusión y retención

| Entidad | Borrado | Detalle |
|---|---|---|
| Party, Lead, Opportunity, Proposal, Product, ContractedService, Activity, Note, File | Lógico (`deleted_at`) → papelera | Recuperable 30 días (`D13`); purga física por tarea programada. Al eliminar un Party se pregunta qué hacer con oportunidades abiertas (bloquea si hay propuestas aceptadas o servicios activos). |
| Configuración (listas, etapas, estados, campos) | Desactivar/archivar; eliminar sólo si no está en uso | Asistente de reemplazo. |
| Pipeline | Archivar | Sin oportunidades abiertas. |
| Member | Nunca se elimina | Desactivado; datos históricos se conservan. |
| AuditLog | Nunca por usuarios | Retención configurable por plan (`D12`), mínimo propuesto 2 años. |
| DomainEvent | Purga a 30 días de despachado | — |
| ImportRow | 30 días | El `ImportJob` se conserva. |
| ExportJob (archivo) | Archivo a las 24 h–7 días | Registro y auditoría se conservan. |
| Notification | 90/180 días | — |
| Fusión | Reversible 30 días por administrador (desde `MergeRecord`) | Luego, el snapshot se purga. |
| Eliminación por privacidad de una persona | Anonimización irreversible | Requisito a validar (`D15`). |
| Baja de la organización en plataforma | Según política contractual de la plataforma (`DP02`) | Exportación previa y purga total. |

---

## 8. Resumen de cardinalidades

| Relación | Cardinalidad |
|---|---|
| Organización – cualquier registro | 1 : N |
| Member – Role (CRM) | N : 1 |
| Member – Team | N : M (con rol en el equipo) |
| Registro comercial – responsable | N : 1 (obligatorio) |
| Registro comercial – equipo | N : 0..1 |
| Party – Company / Person | 1 : 1 (según `kind`) |
| Company – Company (matriz) | N : 0..1 |
| Person – Company | N : M (PartyRelationship, con roles N : M) |
| Lead – Person/Company/Opportunity resultantes | 1 : 0..1 cada uno |
| Pipeline – Stage | 1 : N (≥ 3: una abierta, ganada, perdida) |
| Opportunity – Party (cliente) | N : 1 |
| Opportunity – Person (contactos) | N : M (con rol) |
| Opportunity – Proposal | 1 : N (a lo sumo 1 aceptada) |
| Proposal – Version – Line | 1 : N : N |
| Line – Product | N : 0..1 |
| Product (paquete) – Product | N : M (BundleItem) |
| PriceList – Product | N : M (ProductPrice con vigencias) |
| Party – ContractedService – ServiceTerm – Renewal | 1 : N : N : 0..1 |
| Activity – registros comerciales | N : M (ActivityLink) |
| Activity – participantes | 1 : N |
| Note / File / Tag / TimelineEntry – registros | N : M (tablas de vínculo) |
| Goal – Member o Team | N : 1 |
| AutomationRule – Version – Run – Step | 1 : N : N : N |
