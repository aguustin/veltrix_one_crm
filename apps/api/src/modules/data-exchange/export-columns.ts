import type {
  ActivityRow,
  AuditRow,
  CustomerRow,
  CustomFieldDto,
  FieldEntity,
  ExportEntity,
  LeadRow,
  Lookups,
  MemberRef,
  OpportunityRow,
  ProductRow,
  ProposalRow,
} from '@crm/contracts';
import { translate, type Locale } from '@crm/i18n';
import { localDate, localTime } from '@crm/shared';

export type CellValue = string | number | null;

/** Lo que hace falta para mostrar valores legibles en vez de identificadores. */
export interface ValueContext {
  locale: Locale;
  timezone: string;
  lookups: Lookups;
  /** Miembros referenciados en campos personalizados (página de clientes). */
  members: Record<string, MemberRef>;
}

export interface ExportColumnSpec<R> {
  key: string;
  /** Clave de i18n del encabezado o, en campos personalizados, el texto ya traducido. */
  label: string | { text: string };
  numeric?: boolean;
  value: (row: R, c: ValueContext) => CellValue;
}

type Label = { es: string; en?: string };
const label = (l: Label | null | undefined, locale: Locale): string =>
  l ? (locale === 'en' ? (l.en ?? l.es) : l.es) : '';
const t = (c: ValueContext, key: string): string => {
  try {
    return translate(c.locale, key);
  } catch {
    return key.slice(key.lastIndexOf('.') + 1);
  }
};
/** Fecha y hora en la zona de la organización: `2026-12-18 09:30`. */
const dateTime = (iso: string | null, c: ValueContext): string | null =>
  iso ? `${localDate(new Date(iso), c.timezone)} ${localTime(new Date(iso), c.timezone)}` : null;
const listValue = (id: string | null, c: ValueContext): string | null => {
  if (!id) return null;
  for (const values of Object.values(c.lookups.lists)) {
    const v = values.find((x) => x.id === id);
    if (v) return label(v.label, c.locale);
  }
  return null;
};
const tags = (ids: string[], c: ValueContext): string =>
  ids
    .map((id) => c.lookups.tags.find((x) => x.id === id)?.name)
    .filter(Boolean)
    .join(', ');
const stage = (id: string, c: ValueContext) => {
  for (const p of c.lookups.pipelines) {
    const s = p.stages.find((x) => x.id === id);
    if (s) return label(s.name, c.locale);
  }
  return null;
};
const num = (v: string | null): number | null => (v === null || v === '' ? null : Number(v));

/** Valor legible de un campo personalizado. */
function customValue(def: CustomFieldDto, raw: unknown, c: ValueContext): CellValue {
  if (raw === null || raw === undefined || raw === '') return null;
  const option = (id: unknown) => {
    const o = def.options.find((x) => x.id === id);
    return o ? label(o.label, c.locale) : String(id);
  };
  switch (def.fieldType) {
    case 'select':
      return option(raw);
    case 'multiselect':
      return Array.isArray(raw) ? raw.map(option).join(', ') : option(raw);
    case 'boolean':
      return t(c, raw ? 'common.yes' : 'common.no');
    case 'number':
    case 'currency':
    case 'percent':
      return typeof raw === 'number' ? raw : Number(raw);
    case 'datetime':
      return dateTime(String(raw), c);
    case 'member':
      return c.members[String(raw)]?.name ?? null;
    case 'record_ref':
      return null;
    default:
      return Array.isArray(raw) ? raw.join(', ') : String(raw);
  }
}

const customers: ExportColumnSpec<CustomerRow>[] = [
  { key: 'name', label: 'customers.columns.name', value: (r) => r.name },
  {
    key: 'kind',
    label: 'customers.columns.kind',
    value: (r, c) => t(c, `customers.kinds.${r.kind}`),
  },
  {
    key: 'relationshipStatus',
    label: 'customers.columns.relationshipStatus',
    value: (r, c) => t(c, `customers.statuses.${r.relationshipStatus}`),
  },
  {
    key: 'company',
    label: 'customers.columns.company',
    value: (r) => r.primaryCompany?.name ?? null,
  },
  { key: 'email', label: 'customers.columns.email', value: (r) => r.email },
  { key: 'phone', label: 'customers.columns.phone', value: (r) => r.phone },
  {
    key: 'industryId',
    label: 'customers.columns.industryId',
    value: (r, c) => listValue(r.industryId, c),
  },
  {
    key: 'segmentId',
    label: 'customers.columns.segmentId',
    value: (r, c) => listValue(r.segmentId, c),
  },
  { key: 'sizeId', label: 'customers.columns.sizeId', value: (r, c) => listValue(r.sizeId, c) },
  { key: 'city', label: 'customers.columns.city', value: (r) => r.city },
  { key: 'countryCode', label: 'customers.columns.countryCode', value: (r) => r.countryCode },
  { key: 'owner', label: 'customers.columns.owner', value: (r) => r.owner.name },
  { key: 'team', label: 'customers.columns.team', value: (r) => r.team?.name ?? null },
  { key: 'tags', label: 'customers.columns.tags', value: (r, c) => tags(r.tagIds, c) },
  {
    key: 'lastInteractionAt',
    label: 'customers.columns.lastInteractionAt',
    value: (r, c) => dateTime(r.lastInteractionAt, c),
  },
  {
    key: 'nextActivityAt',
    label: 'customers.columns.nextActivityAt',
    value: (r, c) => dateTime(r.nextActivityAt, c),
  },
  {
    key: 'createdAt',
    label: 'customers.columns.createdAt',
    value: (r, c) => dateTime(r.createdAt, c),
  },
  {
    key: 'updatedAt',
    label: 'customers.columns.updatedAt',
    value: (r, c) => dateTime(r.updatedAt, c),
  },
];

const leads: ExportColumnSpec<LeadRow>[] = [
  { key: 'name', label: 'leads.columns.name', value: (r) => r.name },
  { key: 'companyName', label: 'leads.columns.companyName', value: (r) => r.companyName },
  { key: 'jobTitle', label: 'leads.fields.jobTitle', value: (r) => r.jobTitle },
  { key: 'email', label: 'leads.columns.email', value: (r) => r.email },
  { key: 'phone', label: 'leads.columns.phone', value: (r) => r.phone },
  {
    key: 'statusId',
    label: 'leads.columns.statusId',
    value: (r, c) => label(c.lookups.leadStatuses.find((s) => s.id === r.statusId)?.name, c.locale),
  },
  { key: 'sourceId', label: 'leads.columns.sourceId', value: (r, c) => listValue(r.sourceId, c) },
  { key: 'owner', label: 'leads.columns.owner', value: (r) => r.owner.name },
  { key: 'team', label: 'leads.columns.team', value: (r) => r.team?.name ?? null },
  { key: 'tags', label: 'leads.columns.tags', value: (r, c) => tags(r.tagIds, c) },
  { key: 'city', label: 'leads.columns.city', value: (r) => r.city },
  { key: 'countryCode', label: 'leads.columns.countryCode', value: (r) => r.countryCode },
  {
    key: 'statusChangedAt',
    label: 'leads.columns.statusChangedAt',
    value: (r, c) => dateTime(r.statusChangedAt, c),
  },
  {
    key: 'firstContactedAt',
    label: 'exchange.columns.firstContactedAt',
    value: (r, c) => dateTime(r.firstContactedAt, c),
  },
  {
    key: 'lastInteractionAt',
    label: 'leads.columns.lastInteractionAt',
    value: (r, c) => dateTime(r.lastInteractionAt, c),
  },
  {
    key: 'nextActivityAt',
    label: 'leads.columns.nextActivityAt',
    value: (r, c) => dateTime(r.nextActivityAt, c),
  },
  { key: 'createdAt', label: 'leads.columns.createdAt', value: (r, c) => dateTime(r.createdAt, c) },
];

const opportunities: ExportColumnSpec<OpportunityRow>[] = [
  { key: 'name', label: 'opportunities.columns.name', value: (r) => r.name },
  { key: 'party', label: 'opportunities.columns.party', value: (r) => r.party.name },
  {
    key: 'pipeline',
    label: 'exchange.columns.pipeline',
    value: (r, c) =>
      label(c.lookups.pipelines.find((p) => p.id === r.pipelineId)?.name, c.locale) || null,
  },
  { key: 'stageId', label: 'opportunities.columns.stageId', value: (r, c) => stage(r.stageId, c) },
  {
    key: 'status',
    label: 'exchange.columns.status',
    value: (r, c) => t(c, `opportunities.statuses.${r.status}`),
  },
  {
    key: 'dealType',
    label: 'opportunities.columns.dealType',
    value: (r, c) => t(c, `opportunities.dealTypes.${r.dealType}`),
  },
  {
    key: 'amount',
    label: 'opportunities.columns.amount',
    numeric: true,
    value: (r) => num(r.amount),
  },
  { key: 'currency', label: 'opportunities.columns.currency', value: (r) => r.currency },
  {
    key: 'amountBase',
    label: 'exchange.columns.amountBase',
    numeric: true,
    value: (r) => num(r.amountBase.value),
  },
  {
    key: 'probability',
    label: 'opportunities.columns.probability',
    numeric: true,
    value: (r) => r.probability,
  },
  {
    key: 'expectedCloseDate',
    label: 'opportunities.columns.expectedCloseDate',
    value: (r) => r.expectedCloseDate,
  },
  {
    key: 'closedAt',
    label: 'opportunities.columns.closedAt',
    value: (r, c) => dateTime(r.closedAt, c),
  },
  {
    key: 'lostReasonId',
    label: 'opportunities.columns.lostReasonId',
    value: (r, c) => listValue(r.lostReasonId, c),
  },
  {
    key: 'sourceId',
    label: 'opportunities.columns.sourceId',
    value: (r, c) => listValue(r.sourceId, c),
  },
  { key: 'owner', label: 'opportunities.columns.owner', value: (r) => r.owner.name },
  { key: 'team', label: 'opportunities.columns.team', value: (r) => r.team?.name ?? null },
  { key: 'tags', label: 'opportunities.columns.tags', value: (r, c) => tags(r.tagIds, c) },
  {
    key: 'stageEnteredAt',
    label: 'opportunities.columns.stageEnteredAt',
    value: (r, c) => dateTime(r.stageEnteredAt, c),
  },
  {
    key: 'nextActivityAt',
    label: 'opportunities.columns.nextActivityAt',
    value: (r, c) => dateTime(r.nextActivityAt, c),
  },
  {
    key: 'lastInteractionAt',
    label: 'opportunities.columns.lastInteractionAt',
    value: (r, c) => dateTime(r.lastInteractionAt, c),
  },
  {
    key: 'createdAt',
    label: 'opportunities.columns.createdAt',
    value: (r, c) => dateTime(r.createdAt, c),
  },
];

const proposals: ExportColumnSpec<ProposalRow>[] = [
  { key: 'number', label: 'proposals.columns.number', value: (r) => r.number },
  { key: 'title', label: 'proposals.columns.title', value: (r) => r.title },
  { key: 'party', label: 'proposals.columns.party', value: (r) => r.party.name },
  { key: 'opportunity', label: 'proposals.columns.opportunity', value: (r) => r.opportunity.name },
  {
    key: 'versionNumber',
    label: 'proposals.columns.versionNumber',
    numeric: true,
    value: (r) => r.versionNumber,
  },
  {
    key: 'status',
    label: 'proposals.columns.status',
    value: (r, c) => t(c, `proposals.statuses.${r.status}`),
  },
  { key: 'total', label: 'proposals.columns.total', numeric: true, value: (r) => num(r.total) },
  { key: 'currency', label: 'exchange.columns.currency', value: (r) => r.currency },
  { key: 'validUntil', label: 'proposals.columns.validUntil', value: (r) => r.validUntil },
  { key: 'owner', label: 'proposals.columns.owner', value: (r) => r.owner.name },
  { key: 'sentAt', label: 'proposals.columns.sentAt', value: (r, c) => dateTime(r.sentAt, c) },
  {
    key: 'updatedAt',
    label: 'proposals.columns.updatedAt',
    value: (r, c) => dateTime(r.updatedAt, c),
  },
];

const activities: ExportColumnSpec<ActivityRow>[] = [
  {
    key: 'type',
    label: 'activities.fields.type',
    value: (r, c) => t(c, `activities.types.${r.type}`),
  },
  { key: 'subject', label: 'activities.fields.subject', value: (r) => r.subject },
  {
    key: 'status',
    label: 'activities.fields.status',
    value: (r, c) => t(c, `activities.statuses.${r.status}`),
  },
  {
    key: 'priority',
    label: 'activities.fields.priority',
    value: (r, c) => t(c, `activities.priorities.${r.priority}`),
  },
  {
    key: 'categoryId',
    label: 'activities.fields.categoryId',
    value: (r, c) => listValue(r.categoryId, c),
  },
  {
    key: 'outcomeId',
    label: 'activities.fields.outcomeId',
    value: (r, c) => listValue(r.outcomeId, c),
  },
  { key: 'dueAt', label: 'activities.fields.dueAt', value: (r, c) => dateTime(r.dueAt, c) },
  { key: 'startAt', label: 'activities.fields.startAt', value: (r, c) => dateTime(r.startAt, c) },
  {
    key: 'completedAt',
    label: 'activities.fields.completedAt',
    value: (r, c) => dateTime(r.completedAt, c),
  },
  {
    key: 'durationMinutes',
    label: 'activities.fields.durationMinutes',
    numeric: true,
    value: (r) => r.durationMinutes,
  },
  { key: 'owner', label: 'activities.fields.owner', value: (r) => r.owner.name },
  {
    key: 'customers',
    label: 'activities.fields.customerIds',
    value: (r) => r.customers.map((x) => x.name).join(', ') || null,
  },
  {
    key: 'opportunities',
    label: 'activities.fields.opportunityIds',
    value: (r) => r.opportunities.map((x) => x.name).join(', ') || null,
  },
  { key: 'location', label: 'activities.fields.location', value: (r) => r.location },
  {
    key: 'createdAt',
    label: 'activities.fields.createdAt',
    value: (r, c) => dateTime(r.createdAt, c),
  },
];

const products: ExportColumnSpec<ProductRow>[] = [
  { key: 'code', label: 'catalog.columns.code', value: (r) => r.code },
  { key: 'name', label: 'catalog.columns.name', value: (r) => r.name },
  { key: 'kind', label: 'catalog.columns.kind', value: (r, c) => t(c, `catalog.kinds.${r.kind}`) },
  {
    key: 'category',
    label: 'catalog.columns.category',
    value: (r, c) => label(r.category?.name, c.locale) || null,
  },
  {
    key: 'recurrence',
    label: 'catalog.fields.recurrence',
    value: (r, c) => t(c, `proposals.recurrence.${r.recurrence}`),
  },
  {
    key: 'price',
    label: 'catalog.columns.price',
    numeric: true,
    value: (r) => num(r.defaultPrice?.unitPrice ?? null),
  },
  {
    key: 'currency',
    label: 'exchange.columns.currency',
    value: (r) => r.defaultPrice?.currency ?? null,
  },
  { key: 'currencies', label: 'catalog.columns.currencies', value: (r) => r.currencies.join(', ') },
  {
    key: 'status',
    label: 'catalog.columns.status',
    value: (r, c) => t(c, r.isActive ? 'catalog.active' : 'catalog.inactive'),
  },
];

const audit: ExportColumnSpec<AuditRow>[] = [
  {
    key: 'occurredAt',
    label: 'settings.auditPage.columns.occurredAt',
    value: (r, c) => dateTime(r.occurredAt, c),
  },
  {
    key: 'actor',
    label: 'settings.auditPage.columns.actor',
    value: (r, c) => r.actor?.name ?? t(c, `settings.auditPage.actors.${r.actorType}`),
  },
  { key: 'action', label: 'settings.auditPage.detail.action', value: (r) => r.action },
  {
    key: 'category',
    label: 'settings.auditPage.columns.category',
    value: (r, c) => t(c, `settings.auditPage.categories.${r.category}`),
  },
  { key: 'entityType', label: 'settings.auditPage.columns.entity', value: (r) => r.entityType },
  { key: 'entityId', label: 'exchange.columns.entityId', value: (r) => r.entityId },
  {
    key: 'changes',
    label: 'settings.auditPage.detail.changes',
    value: (r) => (Object.keys(r.changes).length ? JSON.stringify(r.changes) : null),
  },
  { key: 'ip', label: 'settings.auditPage.columns.ip', value: (r) => r.ip },
  { key: 'requestId', label: 'settings.auditPage.detail.requestId', value: (r) => r.requestId },
];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const EXPORT_COLUMNS: Record<ExportEntity, ExportColumnSpec<any>[]> = {
  customers,
  leads,
  opportunities,
  proposals,
  activities,
  products,
  audit,
};

/**
 * Columnas de campos personalizados (sólo los que quien exporta puede ver). En clientes, empresas y
 * personas pueden tener un campo con la misma clave: comparten columna.
 */
export function customFieldColumns<R extends { customFields: Record<string, unknown> }>(
  definitions: CustomFieldDto[],
  locale: Locale,
  kindOf: (row: R) => FieldEntity,
  kinds: readonly FieldEntity[],
): ExportColumnSpec<R>[] {
  const byKey = new Map<string, CustomFieldDto[]>();
  for (const d of definitions) {
    if (d.archived || !kinds.includes(d.entityType)) continue;
    byKey.set(d.key, [...(byKey.get(d.key) ?? []), d]);
  }
  return [...byKey.entries()].map(([key, defs]) => ({
    key: `customFields.${key}`,
    label: { text: label(defs[0]?.label, locale) },
    numeric: defs.every((d) => ['number', 'currency', 'percent'].includes(d.fieldType)),
    value: (r, c) => {
      const def = defs.find((d) => d.entityType === kindOf(r));
      return def ? customValue(def, r.customFields[key], c) : null;
    },
  }));
}

export const headerOf = <R>(col: ExportColumnSpec<R>, locale: Locale): string =>
  typeof col.label === 'string' ? safeTranslate(locale, col.label) : col.label.text;

function safeTranslate(locale: Locale, key: string): string {
  try {
    return translate(locale, key);
  } catch {
    return key.slice(key.lastIndexOf('.') + 1);
  }
}
