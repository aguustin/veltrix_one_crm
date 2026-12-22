import {
  CreateActivitySchema,
  CreateCustomerSchema,
  CreateLeadSchema,
  CreateOpportunitySchema,
  type CreateActivity,
  type CreateCustomer,
  type CreateLead,
  type CreateOpportunity,
  type ImportCell,
  type ImportEntity,
  type ImportError,
  type ImportMapping,
  type ImportMatchKey,
} from '@crm/contracts';
import {
  normalizeDomain,
  normalizeEmail,
  normalizeTaxId,
  normalizeText,
  startOfDay,
  zonedTime,
} from '@crm/shared';
import { zodFieldErrors } from '../../core/errors/problem.filter';
import { openStages, type FieldSpec, type ImportCatalog, type Option } from './import-fields';

/** Datos de una fila listos para guardar (import_row.normalized). */
export interface RowData {
  /** Campos que van tal cual al alta o la edición. */
  fields: Record<string, unknown>;
  customFields: Record<string, unknown>;
  email?: string;
  phone?: string;
  address: Record<string, string | null>;
  tagIds: string[];
  ownerId?: string;
  teamId?: string;
  statusId?: string;
  pipelineId?: string;
  stageId?: string;
  companyId?: string;
  externalId?: string;
  /** Valor normalizado del dato de coincidencia. */
  match?: string;
}
export interface RowDefaults {
  ownerId?: string | undefined;
  teamId?: string | null | undefined;
  tagId?: string | undefined;
}
/** Referencia a otro registro, por resolver contra la base. */
export interface PendingRef {
  field: string;
  text: string;
}
export interface ReadRow {
  data: RowData;
  refs: PendingRef[];
  errors: ImportError[];
}

type Parsed = { value: unknown } | { error: string };
const ADDRESS = new Set(['line1', 'region', 'postalCode']);
const EMPTY_OK = new Set(['email', 'phone', 'tagIds', 'ownerId', 'teamId', 'statusId']);
const TRUE = new Set(['si', 'yes', 'true', 'verdadero', '1', 'x', 's', 'y']);
const FALSE = new Set(['no', 'false', 'falso', '0', 'n']);

/** Interpreta las celdas de un archivo según el mapeo elegido. No consulta la base. */
export class RowReader {
  private readonly columns: { spec: FieldSpec; header: string; index: number }[];
  private readonly choices = new Map<string, Map<string, string>>();
  private readonly members = new Map<string, string | null>();

  constructor(
    readonly entity: ImportEntity,
    private readonly mapping: ImportMapping,
    headers: string[],
    specs: FieldSpec[],
    private readonly catalog: ImportCatalog,
    private readonly options: { skipEmpty: boolean; matchBy: ImportMatchKey | null },
  ) {
    this.columns = specs.flatMap((spec) => {
      const header = mapping.fields[spec.key]?.header;
      const index = header === undefined ? -1 : headers.indexOf(header);
      return header === undefined || index < 0 ? [] : [{ spec, header, index }];
    });
    for (const { spec } of this.columns) {
      if (spec.options) this.choices.set(spec.key, choicesOf(spec.options(catalog)));
    }
    for (const m of catalog.members) {
      this.members.set(normalizeText(m.email), m.id);
      const name = normalizeText(m.name);
      // Dos personas con el mismo nombre: sólo se distinguen por correo.
      this.members.set(name, this.members.has(name) ? null : m.id);
    }
  }

  headerOf(field: string): string | null {
    const of = (key: string) => this.columns.find((c) => c.spec.key === key)?.header;
    // Sin nombre: cualquiera de las columnas que lo aportan.
    if (field === 'name') return of('name') ?? of('fullName') ?? of('firstName') ?? null;
    return of(field) ?? null;
  }

  read(cells: ImportCell[]): ReadRow {
    const data: RowData = { fields: {}, customFields: {}, address: {}, tagIds: [] };
    const errors: ImportError[] = [];
    const refs: PendingRef[] = [];
    for (const { spec, header, index } of this.columns) {
      const cell = cells[index] ?? null;
      if (cell === null || cell === '') {
        if (spec.required) errors.push({ header, code: 'required' });
        else if (!this.options.skipEmpty && !EMPTY_OK.has(spec.key)) put(data, spec.key, null);
        continue;
      }
      if (spec.kind === 'reference') {
        refs.push({ field: spec.key, text: String(cell) });
        continue;
      }
      const parsed = this.parse(spec, cell);
      if ('error' in parsed) errors.push({ header, code: parsed.error });
      else put(data, spec.key, parsed.value);
    }
    if (this.entity === 'opportunities') this.stage(data, cells, errors);
    const match = this.matchValue(data);
    if (match) data.match = match;
    return { data, refs, errors };
  }

  private matchValue({ fields, email, externalId }: RowData): string | undefined {
    const text = (v: unknown) => (typeof v === 'string' ? v : '');
    switch (this.options.matchBy) {
      case 'email':
        return email ? normalizeEmail(email) : undefined;
      case 'domain':
        return normalizeDomain(text(fields.domain) || text(fields.website)) ?? undefined;
      case 'taxId':
        return normalizeTaxId(text(fields.taxId)) || undefined;
      case 'externalId':
        return externalId;
      case 'id':
        return text(fields.id).toLowerCase() || undefined;
      default:
        return undefined;
    }
  }

  /** La misma etapa puede existir en varios pipelines: se busca en el de la fila o el habitual. */
  private stage(data: RowData, cells: ImportCell[], errors: ImportError[]): void {
    const column = this.columns.find((c) => c.spec.key === 'stageId');
    const cell = column ? (cells[column.index] ?? null) : null;
    if (!column || cell === null || this.mapping.fields.stageId?.values?.[String(cell)]) return;
    const { pipelines } = this.catalog.lookups;
    const pipeline = data.pipelineId
      ? pipelines.find((p) => p.id === data.pipelineId)
      : pipelines.find((p) => p.isDefault);
    const stageId = choicesOf(pipeline ? openStages(pipeline) : []).get(
      normalizeText(String(cell)),
    );
    if (stageId) data.stageId = stageId;
    else if (data.stageId) {
      // Existe, pero en otro pipeline.
      const owner = pipelines.find((p) => p.stages.some((s) => s.id === data.stageId));
      if (data.pipelineId || !owner) errors.push({ header: column.header, code: 'other_pipeline' });
      else data.pipelineId = owner.id;
    }
  }

  private parse(spec: FieldSpec, cell: string | number | boolean): Parsed {
    const text = String(cell).trim();
    switch (spec.kind) {
      case 'number':
        return typeof cell === 'number' ? { value: cell } : number(text, this.mapping.decimal);
      case 'date':
      case 'datetime': {
        const at = date(text, this.mapping.dateFormat);
        if (!at) return { error: 'invalid_date' };
        if (spec.kind === 'date') return { value: at.day };
        if (spec.key === 'at') return { value: at.time ? `${at.day}T${at.time}` : at.day };
        return {
          value: zonedTime(at.day, at.time ?? '00:00', this.catalog.timezone).toISOString(),
        };
      }
      case 'boolean': {
        const key = normalizeText(text);
        return TRUE.has(key)
          ? { value: true }
          : FALSE.has(key)
            ? { value: false }
            : { error: 'invalid_option' };
      }
      case 'option':
        return this.choose(spec.key, text);
      case 'options': {
        const values: unknown[] = [];
        for (const part of text.split(/[,;|]/).map((p) => p.trim())) {
          if (!part) continue;
          const chosen = this.choose(spec.key, part);
          if ('error' in chosen) return chosen;
          values.push(chosen.value);
        }
        return { value: [...new Set(values)] };
      }
      case 'member': {
        const id = this.members.get(normalizeText(text));
        return id ? { value: id } : { error: id === null ? 'ambiguous' : 'member_not_found' };
      }
      case 'country': {
        const code = countryCode(text);
        return code ? { value: code } : { error: 'invalid_country' };
      }
      default:
        return { value: text };
    }
  }

  private choose(key: string, text: string): Parsed {
    const mapped = this.mapping.fields[key]?.values?.[text];
    const value = mapped || this.choices.get(key)?.get(normalizeText(text));
    return value ? { value } : { error: 'invalid_option' };
  }
}

function choicesOf(options: Option[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const o of options) {
    for (const name of [o.label.es, o.label.en, o.key, o.value]) {
      const key = name && normalizeText(name);
      if (key && !out.has(key)) out.set(key, o.value);
    }
  }
  return out;
}

function put(data: RowData, key: string, value: unknown): void {
  if (key.startsWith('customFields.')) data.customFields[key.slice(13)] = value;
  else if (key === 'fullName') {
    if (typeof value !== 'string') return;
    const { firstName, lastName } = splitName(value);
    data.fields.firstName ??= firstName;
    if (lastName) data.fields.lastName ??= lastName;
  } else if (key === 'tagIds') data.tagIds = value as string[];
  else if (ADDRESS.has(key)) data.address[key] = value as string | null;
  else if (
    key === 'email' ||
    key === 'phone' ||
    key === 'ownerId' ||
    key === 'teamId' ||
    key === 'statusId' ||
    key === 'pipelineId' ||
    key === 'stageId' ||
    key === 'externalId'
  ) {
    if (typeof value === 'string') data[key] = value.slice(0, 320);
  } else data.fields[key] = value;
}

/** "Pérez, Ana" y "Ana Pérez" → nombre y apellido. */
export function splitName(full: string): { firstName: string; lastName: string | null } {
  const comma = full.indexOf(',');
  if (comma > 0) {
    const firstName = full.slice(comma + 1).trim();
    if (firstName) return { firstName, lastName: full.slice(0, comma).trim() };
  }
  const words = full.trim().split(/\s+/);
  if (words.length === 1) return { firstName: words[0] as string, lastName: null };
  // Cuatro palabras o más: lo habitual es dos nombres y dos apellidos.
  const cut = words.length >= 4 ? words.length - 2 : 1;
  return { firstName: words.slice(0, cut).join(' '), lastName: words.slice(cut).join(' ') };
}

/**
 * Número con el separador decimal elegido. Los miles deben estar bien agrupados: "1234.56" con coma
 * decimal es un error, no 123456.
 */
function number(text: string, decimal: ',' | '.'): Parsed {
  const bare = text.replace(/[\s\u00a0']|[A-Z]{2,3}\$?|[$€£%]/g, '');
  const thousands = decimal === ',' ? '\\.' : ',';
  const point = decimal === ',' ? ',' : '\\.';
  const valid = new RegExp(`^-?(\\d{1,3}(${thousands}\\d{3})+|\\d+)(${point}\\d+)?$`);
  if (!valid.test(bare)) return { error: 'invalid_number' };
  const plain = bare.replaceAll(decimal === ',' ? '.' : ',', '').replace(decimal, '.');
  return { value: Number(plain) };
}

/** Fecha en el orden elegido; AAAA-MM-DD se acepta siempre. Con hora opcional. */
function date(
  text: string,
  order: ImportMapping['dateFormat'],
): { day: string; time: string | null } | null {
  const m =
    /^(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})(?:[T ,]+(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*([ap])?\.?\s?m?\.?Z?)?$/i.exec(
      text,
    );
  if (!m) return null;
  const [a, b, c] = [m[1], m[2], m[3]] as [string, string, string];
  const [y, mo, d] =
    a.length === 4
      ? [a, b, c]
      : order === 'ymd'
        ? [a, b, c]
        : order === 'dmy'
          ? [c, b, a]
          : [c, a, b];
  const year = y.length === 2 ? 2000 + Number(y) : Number(y);
  if (year < 1900 || year > 2200) return null;
  const day = `${year}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
  const check = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(check.getTime()) || check.toISOString().slice(0, 10) !== day) return null;
  if (m[4] === undefined) return { day, time: null };
  let hour = Number(m[4]);
  const half = m[6]?.toLowerCase();
  if (half) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (half === 'p' ? 12 : 0);
  }
  if (hour > 23 || Number(m[5]) > 59) return null;
  return { day, time: `${String(hour).padStart(2, '0')}:${m[5]}` };
}

let countries: Map<string, string> | undefined;
function countryCode(text: string): string | undefined {
  if (!countries) {
    countries = new Map();
    const names = ['es', 'en'].map(
      (l) => new Intl.DisplayNames(l, { type: 'region', fallback: 'none' }),
    );
    const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
    for (const code of letters.flatMap((x) => letters.map((y) => x + y))) {
      for (const n of names) {
        const name = n.of(code);
        if (name) {
          countries.set(normalizeText(name), code);
          countries.set(code.toLowerCase(), code);
        }
      }
    }
  }
  return countries.get(normalizeText(text));
}

// ── Alta ───────────────────────────────────────────────────────
export type CreateInput =
  | { entity: 'companies' | 'people'; input: CreateCustomer }
  | { entity: 'leads'; input: CreateLead }
  | { entity: 'opportunities'; input: CreateOpportunity }
  | { entity: 'activities'; input: CreateActivity };

const defined = (o: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined));

/** Momento de una actividad: sin hora, es de día completo o, si ya ocurrió, al mediodía. */
export function activityTime(
  at: unknown,
  status: unknown,
  timezone: string,
  now: Date,
): Record<string, unknown> {
  if (typeof at !== 'string') return {};
  const [day, time] = at.split('T') as [string, string | undefined];
  if (time) return { at: zonedTime(day, time, timezone).toISOString(), allDay: false, timezone };
  if (status !== 'completed') {
    return { at: zonedTime(day, '09:00', timezone).toISOString(), allDay: true, timezone };
  }
  const noon = zonedTime(day, '12:00', timezone);
  const when = noon <= now ? noon : startOfDay(day, timezone);
  return { at: when.toISOString(), timezone };
}

export const toRichText = (text: string) => ({
  type: 'doc' as const,
  content: text
    .split(/\n+/)
    .filter((line) => line.trim())
    .map((line) => ({ type: 'paragraph', content: [{ type: 'text', text: line }] })),
});

/** Datos de alta validados con el mismo contrato que usa la API, o los errores por campo. */
export function toCreate(
  entity: ImportEntity,
  row: RowData,
  defaults: RowDefaults,
  clock: { timezone: string; now: Date },
): { ok: CreateInput } | { errors: { field: string; code: string }[] } {
  const { id: _id, ...fields } = defined(row.fields);
  const contactPoints = [
    ...(row.email ? [{ type: 'email', value: row.email, isPrimary: true }] : []),
    ...(row.phone ? [{ type: 'phone', value: row.phone, isPrimary: true }] : []),
  ];
  const tagIds = [...new Set([...row.tagIds, ...(defaults.tagId ? [defaults.tagId] : [])])];
  const ownerId = row.ownerId ?? defaults.ownerId;
  const base = {
    ...fields,
    ...(ownerId ? { ownerId } : {}),
    ...(entity === 'activities' ? {} : { tagIds, teamId: row.teamId ?? defaults.teamId ?? null }),
  };
  const run = () => {
    switch (entity) {
      case 'companies':
      case 'people': {
        const { city, countryCode, ...rest } = base as Record<string, unknown>;
        const address = defined({ ...row.address, city, countryCode });
        return CreateCustomerSchema.safeParse({
          ...rest,
          kind: entity === 'companies' ? 'company' : 'person',
          contactPoints,
          customFields: defined(row.customFields),
          ...(Object.keys(address).length > 0 ? { addresses: [address] } : {}),
          ...(row.companyId ? { link: { partyId: row.companyId } } : {}),
        });
      }
      case 'leads':
        return CreateLeadSchema.safeParse({
          ...base,
          contactPoints,
          customFields: defined(row.customFields),
          ...(row.statusId ? { statusId: row.statusId } : {}),
        });
      case 'opportunities':
        return CreateOpportunitySchema.safeParse({
          ...base,
          customFields: defined(row.customFields),
          ...(row.pipelineId ? { pipelineId: row.pipelineId } : {}),
          ...(row.stageId ? { stageId: row.stageId } : {}),
        });
      case 'activities': {
        const { at, description, ...rest } = base as Record<string, unknown>;
        return CreateActivitySchema.safeParse({
          ...rest,
          ...activityTime(at, rest.status, clock.timezone, clock.now),
          ...(typeof description === 'string' ? { description: toRichText(description) } : {}),
        });
      }
    }
  };
  const result = run();
  if (result.success) return { ok: { entity, input: result.data } as CreateInput };
  return { errors: rowErrors(zodFieldErrors(result.error), contactPoints) };
}

/** Lleva las rutas del contrato a los campos del mapeo. */
export function rowErrors(
  errors: { path: string; code: string }[],
  contactPoints: { type: string }[] = [],
): { field: string; code: string }[] {
  return errors.map(({ path, code }) => {
    const [head, index, last] = path.split('.');
    if (head === 'contactPoints') {
      return { field: contactPoints[Number(index)]?.type === 'phone' ? 'phone' : 'email', code };
    }
    if (head === 'addresses') return { field: last ?? 'line1', code };
    if (head === 'customFields') return { field: path, code };
    if (head === 'firstName' && code !== 'too_big') return { field: 'name', code: 'name_required' };
    return { field: head ?? path, code };
  });
}
