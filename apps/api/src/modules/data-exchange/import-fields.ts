import type {
  CustomFieldDto,
  FieldEntity,
  ImportEntity,
  ImportField,
  ImportFieldKind,
  ListKey,
  Lookups,
  PermissionKey,
} from '@crm/contracts';
import { translate, type Locale } from '@crm/i18n';
import { normalizeText } from '@crm/shared';

type Label = { es: string; en?: string | undefined };
export interface Option {
  value: string;
  label: Label;
  /** Otro texto que la identifica. */
  key?: string;
}
/** Referencias con las que se interpretan los valores del archivo. */
export interface ImportCatalog {
  lookups: Lookups;
  members: { id: string; name: string; email: string }[];
  timezone: string;
}

export interface FieldSpec {
  key: string;
  label: string | { text: Label };
  kind: ImportFieldKind;
  required?: boolean;
  aliases?: string[];
  example?: string;
  options?: (c: ImportCatalog) => Option[];
}

type Action = 'import' | 'create' | 'edit' | 'assign' | 'delete';
const permissions = <R extends 'customers' | 'leads' | 'opportunities' | 'activities'>(
  r: R,
): Record<Action, PermissionKey> => ({
  import: `${r}.import`,
  create: `${r}.create`,
  edit: `${r}.edit`,
  assign: `${r}.assign`,
  delete: `${r}.delete`,
});
export const IMPORT_PERMISSIONS: Record<ImportEntity, Record<Action, PermissionKey>> = {
  companies: permissions('customers'),
  people: permissions('customers'),
  leads: permissions('leads'),
  opportunities: permissions('opportunities'),
  activities: permissions('activities'),
};

const list =
  (...keys: ListKey[]) =>
  (c: ImportCatalog): Option[] =>
    keys.flatMap((k) =>
      (c.lookups.lists[k] ?? [])
        .filter((v) => v.isActive)
        .map((v) => ({ value: v.id, label: v.label, ...(v.key ? { key: v.key } : {}) })),
    );
const texts = (prefix: string, values: string[]) => (): Option[] =>
  values.map((value) => ({
    value,
    label: { es: translate('es', `${prefix}.${value}`), en: translate('en', `${prefix}.${value}`) },
    key: value,
  }));

const text = (
  key: string,
  label: string,
  aliases: string[] = [],
  more: Partial<FieldSpec> = {},
): FieldSpec => ({ key, label, kind: 'text', aliases, ...more });
const option = (
  key: string,
  label: string,
  options: NonNullable<FieldSpec['options']>,
  aliases: string[] = [],
  more: Partial<FieldSpec> = {},
): FieldSpec => ({ key, label, kind: 'option', options, aliases, ...more });

const owner: FieldSpec = {
  key: 'ownerId',
  label: 'customers.columns.owner',
  kind: 'member',
  aliases: ['vendedor', 'asesor', 'owner', 'sales rep', 'correo del responsable'],
};
const team = option(
  'teamId',
  'customers.columns.team',
  (c) =>
    c.lookups.teams.filter((t) => t.isActive).map((t) => ({ value: t.id, label: { es: t.name } })),
  ['team'],
);
const tags: FieldSpec = {
  key: 'tagIds',
  label: 'customers.columns.tags',
  kind: 'options',
  aliases: ['etiqueta', 'tag', 'tags', 'labels'],
  options: (c) => c.lookups.tags.map((t) => ({ value: t.id, label: { es: t.name } })),
};
const ids: FieldSpec[] = [
  text('externalId', 'exchange.import.fields.externalId', ['id externo', 'external id', 'codigo'], {
    example: 'A-1001',
  }),
  text('id', 'exchange.import.fields.id', ['id del crm', 'crm id']),
];
const email: FieldSpec = {
  key: 'email',
  label: 'customers.columns.email',
  kind: 'email',
  aliases: ['email', 'e-mail', 'mail', 'correo electronico'],
  example: 'contacto@ejemplo.com',
};
const phone: FieldSpec = {
  key: 'phone',
  label: 'customers.columns.phone',
  kind: 'phone',
  aliases: ['telefono', 'celular', 'movil', 'phone', 'mobile', 'whatsapp', 'tel'],
  example: '+54 11 5555 0100',
};
const country: FieldSpec = {
  key: 'countryCode',
  label: 'customers.columns.countryCode',
  kind: 'country',
  aliases: ['country'],
  example: 'Argentina',
};
const city = text('city', 'customers.columns.city', ['city', 'localidad'], { example: 'Rosario' });
const address: FieldSpec[] = [
  text('line1', 'exchange.import.fields.line1', ['domicilio', 'calle', 'address', 'street']),
  city,
  text('region', 'exchange.import.fields.region', ['provincia', 'state', 'region', 'departamento']),
  text('postalCode', 'exchange.import.fields.postalCode', ['cp', 'zip', 'postal code']),
  country,
];
const common: FieldSpec[] = [
  option(
    'relationshipStatus',
    'customers.columns.relationshipStatus',
    texts('customers.statuses', ['contact', 'prospect', 'customer', 'former_customer']),
    ['estado de relacion', 'status', 'relationship status'],
  ),
  {
    key: 'customerSince',
    label: 'customers.fields.customerSince',
    kind: 'date',
    aliases: ['customer since'],
  },
  option('industryId', 'customers.fields.industryId', list('industry'), [
    'industria',
    'rubro',
    'industry',
  ]),
  option('segmentId', 'customers.fields.segmentId', list('segment'), ['segment']),
  option('paymentTermsId', 'customers.fields.paymentTermsId', list('payment_terms'), [
    'payment terms',
    'condiciones de pago',
  ]),
];
const source = option('sourceId', 'leads.columns.sourceId', list('lead_source'), [
  'origen',
  'source',
  'canal',
]);
const fullName = text(
  'fullName',
  'exchange.import.fields.fullName',
  ['nombre completo', 'contacto', 'full name', 'persona', 'lead'],
  { example: 'Ana Pérez' },
);
const customer = (key: 'partyId' | 'customerIds', required: boolean): FieldSpec => ({
  key,
  label: 'exchange.import.fields.customer',
  kind: 'reference',
  required,
  aliases: ['cliente', 'empresa', 'customer', 'account', 'cuenta', 'company'],
  example: 'ACME S.A.',
});

const SPECS: Record<ImportEntity, FieldSpec[]> = {
  companies: [
    text(
      'name',
      'customers.fields.name',
      ['empresa', 'nombre comercial', 'company', 'cliente', 'company name'],
      { required: true, example: 'ACME S.A.' },
    ),
    text('legalName', 'customers.fields.legalName', ['legal name']),
    text(
      'taxId',
      'customers.fields.taxId',
      ['cuit', 'rut', 'rfc', 'nit', 'ruc', 'cif', 'nif', 'tax id', 'vat'],
      { example: '30-12345678-9' },
    ),
    email,
    phone,
    text('domain', 'customers.fields.domain', ['dominio', 'domain'], { example: 'acme.com' }),
    text('website', 'customers.fields.website', ['web', 'url', 'website']),
    option('sizeId', 'customers.fields.sizeId', list('company_size'), ['size', 'empleados']),
    ...common,
    ...address,
    owner,
    team,
    tags,
    ...ids,
  ],
  people: [
    fullName,
    text('firstName', 'customers.fields.firstName', ['nombres', 'first name', 'name']),
    text('lastName', 'customers.fields.lastName', ['apellidos', 'last name', 'surname']),
    email,
    phone,
    text('jobTitle', 'customers.fields.jobTitle', ['puesto', 'job title', 'title', 'position']),
    {
      key: 'companyId',
      label: 'exchange.import.fields.company',
      kind: 'reference',
      aliases: ['empresa', 'company', 'organizacion', 'cuenta'],
      example: 'ACME S.A.',
    },
    ...common,
    ...address,
    owner,
    team,
    tags,
    ...ids,
  ],
  leads: [
    fullName,
    text('firstName', 'leads.fields.firstName', ['nombres', 'first name', 'name']),
    text('lastName', 'leads.fields.lastName', ['apellidos', 'last name', 'surname']),
    text('companyName', 'leads.fields.companyName', ['company', 'organizacion'], {
      example: 'ACME S.A.',
    }),
    text('jobTitle', 'leads.fields.jobTitle', ['puesto', 'job title', 'title']),
    email,
    phone,
    text('website', 'leads.fields.website', ['web', 'url', 'website']),
    city,
    country,
    source,
    text('sourceDetail', 'leads.fields.sourceDetail', ['campana', 'campaign']),
    option(
      'statusId',
      'leads.fields.statusId',
      (c) =>
        c.lookups.leadStatuses
          .filter(
            (s) => !s.isArchived && s.category !== 'converted' && s.category !== 'disqualified',
          )
          .map((s) => ({ value: s.id, label: s.name })),
      ['status'],
    ),
    owner,
    team,
    tags,
    ...ids,
  ],
  opportunities: [
    text('name', 'opportunities.fields.name', ['oportunidad', 'negocio', 'opportunity', 'deal'], {
      required: true,
      example: 'Renovación anual',
    }),
    customer('partyId', true),
    option(
      'pipelineId',
      'opportunities.fields.pipeline',
      (c) =>
        c.lookups.pipelines
          .filter((p) => !p.isArchived)
          .map((p) => ({ value: p.id, label: p.name })),
      ['embudo'],
    ),
    option(
      'stageId',
      'opportunities.fields.stage',
      (c) => c.lookups.pipelines.flatMap(openStages),
      ['stage', 'fase'],
    ),
    {
      key: 'amount',
      label: 'opportunities.fields.amount',
      kind: 'number',
      aliases: ['monto', 'valor', 'amount', 'value', 'total'],
      example: '1500',
    },
    option(
      'currency',
      'opportunities.fields.currency',
      (c) => c.lookups.currencies.map((value) => ({ value, label: { es: value } })),
      ['divisa'],
    ),
    {
      key: 'expectedCloseDate',
      label: 'opportunities.fields.expectedCloseDate',
      kind: 'date',
      aliases: ['fecha de cierre', 'fecha estimada de cierre', 'close date'],
      example: '2027-03-31',
    },
    option(
      'dealType',
      'opportunities.fields.dealType',
      texts('opportunities.dealTypes', ['new_business', 'renewal', 'upsell', 'cross_sell']),
      ['tipo'],
    ),
    source,
    owner,
    team,
    tags,
    ...ids,
  ],
  activities: [
    option(
      'type',
      'activities.fields.type',
      texts('activities.types', ['call', 'meeting', 'email', 'task']),
      ['tipo de actividad'],
      { required: true },
    ),
    text('subject', 'activities.fields.subject', ['titulo', 'title'], {
      required: true,
      example: 'Llamada de seguimiento',
    }),
    {
      key: 'at',
      label: 'activities.fields.date',
      kind: 'datetime',
      aliases: ['vencimiento', 'inicio', 'fecha y hora', 'due date'],
      example: '2026-12-18 10:30',
    },
    option(
      'status',
      'activities.fields.status',
      texts('activities.statuses', ['planned', 'completed']),
    ),
    customer('customerIds', false),
    {
      key: 'leadIds',
      label: 'exchange.import.fields.lead',
      kind: 'reference',
      aliases: ['lead'],
    },
    {
      key: 'opportunityIds',
      label: 'exchange.import.fields.opportunity',
      kind: 'reference',
      aliases: ['negocio'],
    },
    {
      key: 'durationMinutes',
      label: 'activities.fields.durationMinutes',
      kind: 'number',
      aliases: ['duracion', 'duration', 'minutos'],
    },
    option(
      'priority',
      'activities.fields.priority',
      texts('activities.priorities', ['low', 'normal', 'high']),
    ),
    option('categoryId', 'activities.fields.categoryId', list('activity_category')),
    option('outcomeId', 'activities.fields.outcomeId', list('call_outcome', 'meeting_outcome')),
    option(
      'direction',
      'activities.fields.direction',
      texts('activities.directions', ['inbound', 'outbound']),
    ),
    text('location', 'activities.fields.location', ['lugar', 'location']),
    text('description', 'activities.fields.description', [
      'notas',
      'nota',
      'detalle',
      'comentarios',
      'notes',
    ]),
    owner,
    ...ids,
  ],
};

/** Etapas donde puede crearse una oportunidad. */
export const openStages = (p: Lookups['pipelines'][number]): Option[] =>
  p.isArchived
    ? []
    : p.stages
        .filter((s) => s.category === 'open' && !s.isArchived)
        .map((s) => ({ value: s.id, label: s.name }));

const CUSTOM_KIND: Record<CustomFieldDto['fieldType'], ImportFieldKind> = {
  text: 'text',
  long_text: 'text',
  url: 'text',
  email: 'text',
  phone: 'text',
  number: 'number',
  currency: 'number',
  percent: 'number',
  date: 'date',
  datetime: 'datetime',
  boolean: 'boolean',
  select: 'option',
  multiselect: 'options',
  member: 'member',
  record_ref: 'reference',
};

/** Entidad de campos personalizados de cada importación. */
export const FIELD_ENTITY: Record<ImportEntity, FieldEntity | null> = {
  companies: 'company',
  people: 'person',
  leads: 'lead',
  opportunities: 'opportunity',
  activities: null,
};

/** Campos importables, incluidos los personalizados que quien importa puede ver. */
export function importFields(entity: ImportEntity, lookups: Lookups): FieldSpec[] {
  const kind = FIELD_ENTITY[entity];
  const custom = lookups.customFields
    .filter((d) => d.entityType === kind && !d.archived)
    .map((d): FieldSpec => {
      const options = d.options
        .filter((o) => o.isActive)
        .map((o) => ({ value: o.id, label: o.label }));
      return {
        key: `customFields.${d.key}`,
        label: { text: d.label },
        kind: CUSTOM_KIND[d.fieldType],
        required: d.isRequired && (d.defaultValue === null || d.defaultValue === undefined),
        aliases: [d.key.replaceAll('_', ' ')],
        ...(options.length > 0 ? { options: () => options } : {}),
      };
    });
  return [...SPECS[entity], ...custom];
}

const textOf = (l: Label, locale: Locale): string => (locale === 'en' ? (l.en ?? l.es) : l.es);
const labelOf = (s: FieldSpec, locale: Locale): string =>
  typeof s.label === 'string' ? translate(locale, s.label) : textOf(s.label.text, locale);

export function toFieldDto(s: FieldSpec, c: ImportCatalog, locale: Locale): ImportField {
  const options = s.options?.(c) ?? [];
  const [first] = options;
  const names = [labelOf(s, 'es'), labelOf(s, 'en'), ...(s.aliases ?? []), s.key];
  return {
    key: s.key,
    label: labelOf(s, locale),
    kind: s.kind,
    required: s.required ?? false,
    aliases: [...new Set(names.map(normalizeText))],
    example: s.example ?? (first ? textOf(first.label, locale) : ''),
    options: options.map((o) => ({ value: o.value, label: textOf(o.label, locale) })),
  };
}
