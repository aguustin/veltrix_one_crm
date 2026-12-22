import { Injectable } from '@nestjs/common';
import {
  COMPATIBLE_FIELD_TYPES,
  DomainEventType,
  ErrorCode,
  type CreateCustomField,
  type CustomFieldDto,
  type FieldEntity,
  type FieldError,
  type FieldType,
  type UpdateCustomField,
} from '@crm/contracts';
import { Prisma, type CustomFieldDefinition } from '@crm/db';
import { isUuid, newId, normalizeText } from '@crm/shared';
import { z } from 'zod';
import { requestContext } from '../../core/context/request-context';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { writeBatch } from '../../core/db/write-batch';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { Outbox } from '../../core/outbox/outbox';
import { AuditService, diff } from '../audit/audit.service';

const invalid = (path: string, code: string) =>
  new AppError(ErrorCode.validationFailed, undefined, [{ path, code }]);

const SELECTS = new Set<FieldType>(['select', 'multiselect']);
/** Hasta 15 cifras: caben en un número JSON sin perder precisión. */
const DECIMAL = /^-?\d{1,11}(\.\d{1,4})?$/;

export const toCustomField = (d: CustomFieldDefinition): CustomFieldDto => ({
  id: d.id,
  entityType: d.entityType as FieldEntity,
  key: d.key,
  label: d.label as CustomFieldDto['label'],
  help: d.help as CustomFieldDto['help'],
  fieldType: d.fieldType as FieldType,
  options: d.options as CustomFieldDto['options'],
  defaultValue: d.defaultValue,
  isRequired: d.isRequired,
  isSensitive: d.isSensitive,
  isSearchable: d.isSearchable,
  isFilterable: d.isFilterable,
  showInQuickCreate: d.showInQuickCreate,
  sort: d.sort,
  archived: d.archivedAt !== null,
  version: d.version,
});

/** Definición y validación de campos personalizados (docs/modelo-datos.md §1.4). */
@Injectable()
export class CustomFieldsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
  ) {}

  // ── Definiciones ─────────────────────────────────────────────
  async definitions(
    tx: Tx,
    entityType?: FieldEntity | readonly FieldEntity[],
  ): Promise<CustomFieldDto[]> {
    const types = entityType === undefined ? undefined : [entityType].flat();
    const read = async () =>
      (
        await tx.customFieldDefinition.findMany({
          where: { ...(types ? { entityType: { in: types } } : {}) },
          orderBy: [{ sort: 'asc' }, { id: 'asc' }],
        })
      ).map(toCustomField);
    const batch = writeBatch.current();
    return batch ? batch.remember(`fields:${types?.join(',') ?? '*'}`, read) : read();
  }

  /** Campos por los que puede filtrar quien consulta. */
  async filterable(
    tx: Tx,
    entityType: FieldEntity | readonly FieldEntity[],
    seesSensitive: boolean,
  ): Promise<CustomFieldDto[]> {
    return (await this.definitions(tx, entityType)).filter(
      (d) => d.isFilterable && !d.archived && (seesSensitive || !d.isSensitive),
    );
  }

  list(entityType: FieldEntity): Promise<{ items: CustomFieldDto[] }> {
    return this.tenantDb.run(async (tx) => ({ items: await this.definitions(tx, entityType) }));
  }

  create(entityType: FieldEntity, input: CreateCustomField): Promise<CustomFieldDto> {
    return this.tenantDb.run(async (tx) => {
      const existing = await this.definitions(tx, entityType);
      const key = input.key ?? this.deriveKey(input.label.es, existing);
      if (existing.some((f) => f.key === key)) throw invalid('key', 'duplicated');
      const { fieldType, label, ...rest } = input;
      const draft = { fieldType, options: rest.options ?? [], defaultValue: rest.defaultValue };
      this.assertShape(draft);
      const id = newId();
      const created = await tx.customFieldDefinition.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          entityType,
          key,
          label,
          fieldType,
          help: rest.help ?? Prisma.DbNull,
          options: draft.options as Prisma.InputJsonValue,
          defaultValue: this.json(rest.defaultValue),
          isRequired: rest.isRequired ?? false,
          isSensitive: rest.isSensitive ?? false,
          isSearchable: rest.isSearchable ?? false,
          isFilterable: rest.isFilterable ?? false,
          showInQuickCreate: rest.showInQuickCreate ?? false,
          sort: Math.max(0, ...existing.map((f) => f.sort)) + 1,
          createdBy: this.actor(),
          updatedBy: this.actor(),
        },
      });
      await this.record(tx, 'custom_field.created', id, diff({}, { entityType, key, fieldType }));
      return toCustomField(created);
    });
  }

  update(
    entityType: FieldEntity,
    id: string,
    { version, archived, ...fields }: UpdateCustomField,
  ): Promise<CustomFieldDto> {
    return this.tenantDb.run(async (tx) => {
      const before = (await this.definitions(tx, entityType)).find((f) => f.id === id);
      if (!before) throw new AppError(ErrorCode.notFound);
      if (before.version !== version) throw new AppError(ErrorCode.versionConflict);
      const { fieldType } = fields;
      if (
        fieldType &&
        fieldType !== before.fieldType &&
        !COMPATIBLE_FIELD_TYPES[before.fieldType]?.includes(fieldType)
      ) {
        throw invalid('fieldType', 'incompatible_type');
      }
      const next = { ...before, ...fields };
      this.assertShape(next);
      if (fields.options) {
        // Quitar una opción en uso dejaría valores sin nombre: se desactiva.
        const removed = before.options.filter((o) => !next.options.some((n) => n.id === o.id));
        for (const option of removed) {
          if ((await this.usage(tx, before, option.id)) > 0) throw invalid('options', 'in_use');
        }
      }
      const saved = await tx.customFieldDefinition.update({
        where: { id },
        data: {
          ...fields,
          help: fields.help === undefined ? undefined : (fields.help ?? (Prisma.DbNull as never)),
          options: fields.options as Prisma.InputJsonValue | undefined,
          defaultValue:
            'defaultValue' in fields || fields.options ? this.json(next.defaultValue) : undefined,
          ...(archived === undefined ? {} : { archivedAt: archived ? new Date() : null }),
          updatedBy: this.actor(),
          version: { increment: 1 },
        },
      });
      await this.record(
        tx,
        'custom_field.updated',
        id,
        diff(before as unknown as Record<string, unknown>, {
          ...fields,
          ...(archived === undefined ? {} : { archived }),
        }),
      );
      return toCustomField(saved);
    });
  }

  reorder(entityType: FieldEntity, ids: string[]): Promise<{ items: CustomFieldDto[] }> {
    return this.tenantDb.run(async (tx) => {
      const before = (await this.definitions(tx, entityType)).map((f) => f.id);
      if (ids.length !== before.length || new Set([...ids, ...before]).size !== before.length) {
        throw new AppError(ErrorCode.versionConflict);
      }
      for (const [i, id] of ids.entries()) {
        await tx.customFieldDefinition.update({ where: { id }, data: { sort: i + 1 } });
      }
      await this.record(tx, 'custom_fields.reordered', entityType, {
        order: { from: before, to: ids },
      });
      return { items: await this.definitions(tx, entityType) };
    });
  }

  /** Sólo si ningún registro tiene un valor; si no, se archiva. */
  delete(entityType: FieldEntity, id: string): Promise<void> {
    return this.tenantDb.run(async (tx) => {
      const field = (await this.definitions(tx, entityType)).find((f) => f.id === id);
      if (!field) throw new AppError(ErrorCode.notFound);
      if ((await this.usage(tx, field)) > 0) {
        throw new AppError(ErrorCode.conflict, undefined, [{ path: 'id', code: 'in_use' }]);
      }
      await tx.customFieldDefinition.delete({ where: { id } });
      // Sin el campo, las reglas que lo exigían no tienen sentido.
      await tx.fieldRequirement.deleteMany({
        where: { entityType, fieldRef: `cf:${field.key}` },
      });
      await this.record(tx, 'custom_field.deleted', id, { key: { from: field.key, to: null } });
    });
  }

  // ── Valores ──────────────────────────────────────────────────
  /**
   * Combina los cambios con los valores actuales y los valida. Los campos que el usuario no puede
   * ver se conservan sin avisar de su contenido, y no puede modificarlos.
   */
  async apply(
    tx: Tx,
    definitions: CustomFieldDto[],
    current: Record<string, unknown>,
    input: Record<string, unknown> | undefined,
    options: { creating: boolean; seesSensitive: boolean },
  ): Promise<Record<string, unknown>> {
    const errors: FieldError[] = [];
    const next = { ...current };
    for (const key of Object.keys(input ?? {})) {
      const def = definitions.find((d) => d.key === key && !d.archived);
      if (!def || (def.isSensitive && !options.seesSensitive)) {
        errors.push({ path: `customFields.${key}`, code: 'unknown_field' });
      }
    }
    for (const def of definitions) {
      if (def.archived || (def.isSensitive && !options.seesSensitive)) continue;
      const path = `customFields.${def.key}`;
      const given = input?.[def.key];
      if (given === undefined) {
        if (options.creating && def.defaultValue !== null && def.defaultValue !== undefined) {
          next[def.key] = def.defaultValue;
        }
      } else {
        const result = this.coerce(def, given, current[def.key]);
        if ('error' in result) errors.push({ path, code: result.error });
        else if (result.value === null) delete next[def.key];
        else next[def.key] = result.value;
      }
      // Al editar, sólo se exige si se intenta vaciar: un campo nuevo no bloquea registros viejos.
      const touched = options.creating || given !== undefined;
      if (def.isRequired && touched && next[def.key] === undefined) {
        if (!errors.some((e) => e.path === path)) errors.push({ path, code: 'required' });
      }
    }
    await this.assertReferences(tx, definitions, input ?? {}, errors);
    if (errors.length > 0) throw new AppError(ErrorCode.validationFailed, undefined, errors);
    return next;
  }

  /** Quita los valores sensibles para quien no puede verlos, y los de campos archivados. */
  visible(
    definitions: CustomFieldDto[],
    values: unknown,
    seesSensitive: boolean,
  ): Record<string, unknown> {
    const source = (values ?? {}) as Record<string, unknown>;
    return Object.fromEntries(
      definitions
        .filter((d) => !d.archived && (seesSensitive || !d.isSensitive) && d.key in source)
        .map((d) => [d.key, source[d.key]]),
    );
  }

  /** Texto para el índice de búsqueda: nunca incluye campos sensibles. */
  searchText(definitions: CustomFieldDto[], values: unknown): string {
    const source = (values ?? {}) as Record<string, unknown>;
    return definitions
      .filter((d) => d.isSearchable && !d.isSensitive && !d.archived && d.key in source)
      .flatMap((d) => {
        const value = source[d.key];
        if (!SELECTS.has(d.fieldType)) return [String(value)];
        const ids = Array.isArray(value) ? value : [value];
        return d.options.filter((o) => ids.includes(o.id)).flatMap((o) => Object.values(o.label));
      })
      .join(' ');
  }

  private coerce(
    def: CustomFieldDto,
    value: unknown,
    previous: unknown,
  ): { value: unknown } | { error: string } {
    if (value === null || value === '' || (Array.isArray(value) && value.length === 0)) {
      return { value: null };
    }
    const option = (id: unknown) =>
      def.options.some(
        (o) =>
          o.id === id &&
          // Una opción desactivada se conserva donde ya estaba, pero no puede elegirse.
          (o.isActive || previous === id || (Array.isArray(previous) && previous.includes(id))),
      );
    const text = (max: number, check?: z.ZodString, error = 'invalid') => {
      if (typeof value !== 'string') return { error: 'invalid' };
      const trimmed = value.trim();
      if (!trimmed) return { value: null };
      if (trimmed.length > max) return { error: 'too_big' };
      return check && !check.safeParse(trimmed).success ? { error } : { value: trimmed };
    };
    switch (def.fieldType) {
      case 'text':
        return text(500);
      case 'long_text':
        return text(5000);
      case 'url':
        return text(
          2000,
          z
            .string()
            .url()
            .regex(/^https?:/i),
          'invalid_url',
        );
      case 'email':
        return text(320, z.string().email(), 'invalid_email');
      case 'phone':
        return text(60, z.string().regex(/^[+\d][\d\s().-]{4,}$/), 'invalid_phone');
      case 'number':
      case 'currency':
      case 'percent':
        return DECIMAL.test(String(value)) ? { value: Number(value) } : { error: 'invalid_number' };
      case 'date':
        return z.string().date().safeParse(value).success ? { value } : { error: 'invalid_date' };
      case 'datetime':
        return z.string().datetime({ offset: true }).safeParse(value).success
          ? { value: new Date(value as string).toISOString() }
          : { error: 'invalid_date' };
      case 'boolean':
        return typeof value === 'boolean' ? { value } : { error: 'invalid' };
      case 'select':
        return option(value) ? { value } : { error: 'invalid_option' };
      case 'multiselect':
        return Array.isArray(value) && value.every(option)
          ? { value: [...new Set(value)] }
          : { error: 'invalid_option' };
      case 'member':
      case 'record_ref':
        return isUuid(value) ? { value } : { error: 'invalid' };
    }
  }

  private async assertReferences(
    tx: Tx,
    definitions: CustomFieldDto[],
    input: Record<string, unknown>,
    errors: FieldError[],
  ): Promise<void> {
    for (const def of definitions) {
      const value = input[def.key];
      if (!isUuid(value)) continue;
      const found =
        def.fieldType === 'member'
          ? await tx.member.count({ where: { id: value } })
          : def.fieldType === 'record_ref'
            ? await tx.party.count({ where: { id: value, deletedAt: null } })
            : 1;
      if (found === 0) errors.push({ path: `customFields.${def.key}`, code: 'not_found' });
    }
  }

  // ── Internos ─────────────────────────────────────────────────
  private assertShape(field: {
    fieldType: FieldType;
    options: CustomFieldDto['options'];
    defaultValue?: unknown;
  }): void {
    if (SELECTS.has(field.fieldType) ? field.options.length === 0 : field.options.length > 0) {
      throw invalid('options', SELECTS.has(field.fieldType) ? 'required' : 'not_allowed');
    }
    const value = field.defaultValue;
    if (value === undefined || value === null) return;
    if (field.fieldType === 'member' || field.fieldType === 'record_ref') {
      throw invalid('defaultValue', 'not_allowed');
    }
    const result = this.coerce(field as CustomFieldDto, value, undefined);
    if ('error' in result) throw invalid('defaultValue', result.error);
  }

  private deriveKey(label: string, existing: CustomFieldDto[]): string {
    const base =
      normalizeText(label)
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^[^a-z]+|_+$/g, '')
        .slice(0, 50) || 'campo';
    let key = base;
    for (let i = 2; existing.some((f) => f.key === key); i++) key = `${base}_${i}`;
    return key;
  }

  /** Registros con valor en el campo (o con una opción concreta). */
  private async usage(tx: Tx, field: CustomFieldDto, optionId?: string): Promise<number> {
    const option =
      optionId === undefined
        ? Prisma.empty
        : Prisma.sql`AND (custom_fields->>${field.key} = ${optionId}
            OR jsonb_exists(CASE WHEN jsonb_typeof(custom_fields->${field.key}) = 'array'
                                 THEN custom_fields->${field.key} ELSE '[]' END, ${optionId}))`;
    const query =
      field.entityType === 'lead'
        ? Prisma.sql`SELECT count(*)::int AS n FROM lead
            WHERE jsonb_exists(custom_fields, ${field.key}) ${option}`
        : field.entityType === 'opportunity'
          ? Prisma.sql`SELECT count(*)::int AS n FROM opportunity
              WHERE jsonb_exists(custom_fields, ${field.key}) ${option}`
          : Prisma.sql`SELECT count(*)::int AS n FROM party
              WHERE kind = ${field.entityType}::party_kind
                AND jsonb_exists(custom_fields, ${field.key}) ${option}`;
    const [row] = await tx.$queryRaw<{ n: number }[]>(query);
    return row?.n ?? 0;
  }

  private json(value: unknown): Prisma.InputJsonValue | typeof Prisma.DbNull {
    return value === undefined || value === null ? Prisma.DbNull : (value as Prisma.InputJsonValue);
  }

  private actor(): string | null {
    return requestContext.get()?.memberId ?? null;
  }

  private async record(
    tx: Tx,
    action: string,
    entityId: string,
    changes: Prisma.InputJsonObject,
  ): Promise<void> {
    await this.audit.record(tx, {
      category: 'administration',
      action,
      entityType: 'custom_field',
      entityId,
      changes,
    });
    await this.outbox.record(tx, {
      eventType: DomainEventType.settingsUpdated,
      entityType: 'custom_field',
      entityId,
      payload: { action },
    });
  }
}
