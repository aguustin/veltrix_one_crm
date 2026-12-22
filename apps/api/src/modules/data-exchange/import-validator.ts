import { Injectable } from '@nestjs/common';
import {
  ErrorCode,
  type ImportCell,
  type ImportEntity,
  type ImportError,
  type ImportMapping,
  type ImportMatchKey,
  type ImportRowStatus,
  type ImportStrategy,
} from '@crm/contracts';
import type { ImportJob } from '@crm/db';
import { normalizeTaxId } from '@crm/shared';
import type { Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { AccessService, type AccessContext } from '../access/access.service';
import { CustomFieldsService } from '../customization/custom-fields.service';
import { LookupsService } from '../customization/lookups.service';
import {
  FIELD_ENTITY,
  IMPORT_PERMISSIONS,
  importFields,
  type FieldSpec,
  type ImportCatalog,
} from './import-fields';
import { ImportRecords, type RefKind } from './import-records';
import { rowErrors, RowReader, toCreate, type ReadRow, type RowData } from './import-rows';

export interface RawRow {
  id: string;
  rowNumber: number;
  raw: ImportCell[];
}
export interface CheckedRow {
  id: string;
  data: RowData;
  status: ImportRowStatus;
  errors: ImportError[];
  targetId: string | null;
}
/** Valores ya usados por otra fila del archivo. */
export interface SeenValues {
  match: Set<string>;
  taxId: Set<string>;
}

const REF_KIND: Record<string, RefKind> = {
  companyId: 'company',
  leadIds: 'lead',
  opportunityIds: 'opportunity',
};

/** Configuración de una importación, lista para interpretar filas. */
export interface ImportPlan {
  entity: ImportEntity;
  matchBy: ImportMatchKey | null;
  strategy: ImportStrategy;
  reader: RowReader;
  catalog: ImportCatalog;
}

/** Decide qué pasaría con cada fila, sin modificar ningún registro. */
@Injectable()
export class ImportValidator {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly lookups: LookupsService,
    private readonly fields: CustomFieldsService,
    private readonly records: ImportRecords,
  ) {}

  async catalog(entity: ImportEntity): Promise<{ catalog: ImportCatalog; specs: FieldSpec[] }> {
    const lookups = await this.lookups.lookups();
    const { members, timezone } = await this.tenantDb.run(async (tx) => ({
      members: await tx.member.findMany({
        where: { status: 'active' },
        select: { id: true, displayName: true, email: true },
      }),
      ...(await tx.orgSettings.findFirstOrThrow({ select: { timezone: true } })),
    }));
    return {
      catalog: {
        lookups,
        timezone,
        members: members.map((m) => ({ id: m.id, name: m.displayName, email: m.email ?? '' })),
      },
      specs: importFields(entity, lookups),
    };
  }

  async plan(job: ImportJob): Promise<ImportPlan> {
    const entity = job.entityType as ImportEntity;
    const { catalog, specs } = await this.catalog(entity);
    const matchBy = job.matchBy as ImportMatchKey | null;
    return {
      entity,
      matchBy,
      strategy: job.strategy as ImportStrategy,
      catalog,
      reader: new RowReader(
        entity,
        job.mapping as unknown as ImportMapping,
        job.headers as string[],
        specs,
        catalog,
        { skipEmpty: job.skipEmpty, matchBy },
      ),
    };
  }

  async check(
    tx: Tx,
    ctx: AccessContext,
    plan: ImportPlan,
    rows: RawRow[],
    seen: SeenValues,
  ): Promise<CheckedRow[]> {
    const { entity, matchBy, reader } = plan;
    const read = rows.map((r) => ({ id: r.id, ...reader.read(r.raw) }));
    await this.references(tx, ctx, plan, read);

    const values = [...new Set(read.flatMap((r) => r.data.match ?? []))];
    const matches = matchBy
      ? await this.records.matches(tx, entity, matchBy, values)
      : new Map<string, string[]>();
    const editable = await this.records.editable(tx, ctx, entity, [
      ...new Set([...matches.values()].flat()),
    ]);
    const taxKey = (d: RowData) =>
      entity === 'companies' && typeof d.fields.taxId === 'string'
        ? normalizeTaxId(d.fields.taxId)
        : '';
    const taken = await this.records.takenTaxIds(tx, [
      ...new Set(read.map((r) => taxKey(r.data)).filter(Boolean)),
    ]);
    const fieldEntity = FIELD_ENTITY[entity];
    const custom = fieldEntity ? await this.fields.definitions(tx, fieldEntity) : [];
    const seesSensitive = this.access.has(ctx, 'fields.sensitive.view');
    const canAssign = this.access.has(ctx, IMPORT_PERMISSIONS[entity].assign);
    const clock = { timezone: plan.catalog.timezone, now: new Date() };

    const out: CheckedRow[] = [];
    for (const row of read) {
      const { data } = row;
      const errors = [...row.errors];
      const fail = (field: string, code: string) =>
        errors.push({ header: reader.headerOf(field), code });
      const decision = this.decide(plan, data, matches, editable, seen);
      if (decision.status === 'skipped') {
        out.push({ id: row.id, data, ...decision, errors: [decision.error] });
        continue;
      }
      if (decision.status === 'invalid') errors.push(decision.error);

      const tax = taxKey(data);
      if (
        tax &&
        ((taken.get(tax) ?? decision.targetId) !== decision.targetId || seen.taxId.has(tax))
      )
        fail('taxId', 'tax_id_taken');
      if (data.ownerId && data.ownerId !== ctx.memberId && !canAssign) {
        fail('ownerId', 'not_allowed');
      }
      if (custom.length > 0) {
        try {
          const creating = decision.status !== 'update';
          const given = creating
            ? Object.fromEntries(Object.entries(data.customFields).filter(([, v]) => v !== null))
            : data.customFields;
          await this.fields.apply(tx, custom, {}, given, { creating, seesSensitive });
        } catch (error) {
          if (!(error instanceof AppError)) throw error;
          for (const e of rowErrors(error.fieldErrors ?? [])) fail(e.field, e.code);
        }
      }
      if (errors.length === 0 && decision.status !== 'update') {
        const made = toCreate(entity, data, {}, clock);
        if ('errors' in made) for (const e of made.errors) fail(e.field, e.code);
      }
      const bad = errors.length > 0;
      if (!bad) {
        if (data.match) seen.match.add(data.match);
        if (tax) seen.taxId.add(tax);
      }
      out.push({
        id: row.id,
        data,
        status: bad ? 'invalid' : decision.status,
        // Un campo puede fallar por dos motivos: basta con el primero.
        errors: errors.filter(
          (e, i) => e.header === null || errors.findIndex((x) => x.header === e.header) === i,
        ),
        targetId: bad ? null : decision.targetId,
      });
    }
    return out;
  }

  private decide(
    { matchBy, strategy, reader }: ImportPlan,
    data: RowData,
    matches: Map<string, string[]>,
    editable: Set<string>,
    seen: SeenValues,
  ):
    | { status: 'create' | 'update'; targetId: string | null }
    | { status: 'skipped' | 'invalid'; targetId: string | null; error: ImportError } {
    if (!matchBy) return { status: 'create', targetId: null };
    const header = reader.headerOf(matchBy);
    const error = (code: string) => ({ header, code });
    if (!data.match) {
      return strategy === 'update'
        ? { status: 'invalid', targetId: null, error: error('required') }
        : { status: 'create', targetId: null };
    }
    if (seen.match.has(data.match)) {
      return { status: 'skipped', targetId: null, error: error('repeated_in_file') };
    }
    const found = matches.get(data.match) ?? [];
    if (found.length === 0) {
      if (strategy === 'update') {
        return { status: 'skipped', targetId: null, error: error('no_match') };
      }
      // Un ID del CRM que no existe es un error de la fila, no un registro nuevo.
      return matchBy === 'id'
        ? { status: 'invalid', targetId: null, error: error('no_match') }
        : { status: 'create', targetId: null };
    }
    if (strategy === 'create') {
      return { status: 'skipped', targetId: null, error: error('already_exists') };
    }
    if (found.length > 1) return { status: 'invalid', targetId: null, error: error('ambiguous') };
    const targetId = found[0] as string;
    return editable.has(targetId)
      ? { status: 'update', targetId }
      : { status: 'invalid', targetId: null, error: error('not_editable') };
  }

  /** Reemplaza las menciones a otros registros por su identificador. */
  private async references(
    tx: Tx,
    ctx: AccessContext,
    { reader }: ImportPlan,
    rows: ReadRow[],
  ): Promise<void> {
    const byKind = new Map<RefKind, string[]>();
    const kindOf = (field: string) => REF_KIND[field] ?? 'customer';
    for (const r of rows) {
      for (const ref of r.refs) {
        const kind = kindOf(ref.field);
        byKind.set(kind, [...(byKind.get(kind) ?? []), ref.text]);
      }
    }
    for (const [kind, texts] of byKind) {
      const found = await this.records.resolve(tx, ctx, kind, texts);
      for (const r of rows) {
        for (const { field, text } of r.refs) {
          if (kindOf(field) !== kind) continue;
          const hit = found.get(text);
          if (!hit || 'error' in hit) {
            r.errors.push({
              header: reader.headerOf(field),
              code: hit?.error === 'ambiguous' ? 'ambiguous' : `${kind}_not_found`,
            });
          } else if (field === 'companyId') r.data.companyId = hit.id;
          else if (field.startsWith('customFields.')) r.data.customFields[field.slice(13)] = hit.id;
          else r.data.fields[field] = field === 'partyId' ? hit.id : [hit.id];
        }
      }
    }
  }
}

/** Motivo por el que un registro no se pudo guardar. */
export function saveErrors(error: unknown, reader: RowReader): ImportError[] {
  if (!(error instanceof AppError)) return [{ header: null, code: 'unexpected' }];
  const fields = rowErrors(error.fieldErrors ?? []);
  if (fields.length > 0) {
    return fields.map((f) => ({ header: reader.headerOf(f.field), code: f.code }));
  }
  return [
    {
      header: null,
      code:
        error.code === ErrorCode.forbidden || error.code === ErrorCode.notFound
          ? 'not_editable'
          : 'conflict',
    },
  ];
}
