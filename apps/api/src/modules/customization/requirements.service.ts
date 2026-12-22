import { Injectable } from '@nestjs/common';
import {
  CUSTOM_PREFIX,
  DomainEventType,
  ErrorCode,
  REQUIRABLE_FIELDS,
  type FieldError,
  type FieldRequirementDto,
  type RequirementCondition,
  type RequirementEntity,
  type SetRequirements,
} from '@crm/contracts';
import type { FieldRequirement, Lead, Opportunity } from '@crm/db';
import { newId } from '@crm/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { writeBatch } from '../../core/db/write-batch';
import { AppError } from '../../core/errors/app-error';
import { Outbox } from '../../core/outbox/outbox';
import { AuditService } from '../audit/audit.service';
import { CustomFieldsService } from './custom-fields.service';

const invalid = (path: string, code: string) =>
  new AppError(ErrorCode.validationFailed, undefined, [{ path, code }]);

const PHONE_TYPES = new Set(['phone', 'mobile', 'whatsapp']);

/** Lo que se valida de una oportunidad. */
export type OpportunityValues = Pick<
  Opportunity,
  | 'stageId'
  | 'dealType'
  | 'amount'
  | 'expectedCloseDate'
  | 'primaryContactId'
  | 'sourceId'
  | 'customFields'
>;
/** Lo que se valida de un lead; los contactos se leen de la base. */
export type LeadValues = Pick<
  Lead,
  | 'id'
  | 'statusId'
  | 'companyName'
  | 'jobTitle'
  | 'website'
  | 'sourceId'
  | 'city'
  | 'countryCode'
  | 'customFields'
>;

/** Código de los errores por campos que exige la etapa, el estado o el tipo. */
export const REQUIRED_BY_RULE = 'required';
const REQUIRED_FIELDS = 'required_fields';

/** En acciones masivas, un registro al que le faltan campos exigidos se informa aparte. */
export const bulkCode = (error: AppError): string =>
  error.message === REQUIRED_FIELDS ? REQUIRED_FIELDS : error.code;

export interface CheckOptions {
  /**
   * Condiciones a las que el registro acaba de entrar (alta, cambio de etapa, estado o tipo): se
   * exigen todos sus campos. En las demás sólo se impide vaciar los campos tocados.
   */
  entered: readonly RequirementCondition[];
  /** Campos que cambió esta operación (nativos o `cf:<clave>`). */
  touched?: readonly string[];
}

const pathOf = (ref: string) =>
  ref.startsWith(CUSTOM_PREFIX) ? `customFields.${ref.slice(CUSTOM_PREFIX.length)}` : ref;

const empty = (value: unknown) =>
  value === null ||
  value === undefined ||
  value === '' ||
  (Array.isArray(value) && value.length === 0);

/**
 * Campos obligatorios por etapa, por tipo de negocio y por estado de lead (E8). Se exigen al
 * entrar y mientras el registro siga ahí, por cualquier camino: ficha, tablero, acciones masivas,
 * importación y API. La validación lee el registro ya guardado, dentro de la misma transacción.
 */
@Injectable()
export class RequirementsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly fields: CustomFieldsService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
  ) {}

  list(): Promise<{ items: FieldRequirementDto[] }> {
    return this.tenantDb.run(async (tx) => ({ items: group(await this.rules(tx)) }));
  }

  set(input: SetRequirements): Promise<FieldRequirementDto> {
    return this.tenantDb.run(async (tx) => {
      await this.assertCondition(tx, input);
      await this.assertFields(tx, input.entity, input.fields);
      const where = {
        entityType: input.entity,
        conditionType: input.condition,
        conditionValue: input.value,
      };
      const before = (await tx.fieldRequirement.findMany({ where })).map((r) => r.fieldRef);
      await tx.fieldRequirement.deleteMany({ where });
      if (input.fields.length > 0) {
        await tx.fieldRequirement.createMany({
          data: input.fields.map((fieldRef) => ({
            id: newId(),
            organizationId: currentOrganizationId(),
            ...where,
            fieldRef,
          })),
        });
      }
      const changed =
        before.length !== input.fields.length || before.some((f) => !input.fields.includes(f));
      if (changed) {
        await this.audit.record(tx, {
          category: 'administration',
          action: 'field_requirement.updated',
          entityType: 'field_requirement',
          changes: {
            [`${input.entity}.${input.condition}.${input.value}`]: {
              from: before.sort(),
              to: [...input.fields].sort(),
            },
          },
        });
        await this.outbox.record(tx, {
          eventType: DomainEventType.settingsUpdated,
          entityType: 'field_requirement',
          entityId: currentOrganizationId(),
          payload: { entity: input.entity, condition: input.condition },
        });
      }
      return { ...input, fields: input.fields };
    });
  }

  /** Valida una oportunidad ya guardada (alta y edición, dentro de su transacción). */
  async checkOpportunity(tx: Tx, id: string, options: CheckOptions): Promise<void> {
    if ((await this.applicable(tx, 'opportunity')).length === 0) return;
    const o = await tx.opportunity.findFirstOrThrow({ where: { id } });
    await this.assertOpportunity(tx, o, options);
  }

  /**
   * Valida los valores que va a tener la oportunidad, antes de guardarlos: así un fallo en una
   * acción masiva no deja ese registro a medio cambiar.
   */
  async assertOpportunity(tx: Tx, o: OpportunityValues, options: CheckOptions): Promise<void> {
    const rules = await this.applicable(tx, 'opportunity');
    if (rules.length === 0) return;
    const values: Record<string, unknown> = {
      amount: o.amount,
      expectedCloseDate: o.expectedCloseDate,
      primaryContactId: o.primaryContactId,
      sourceId: o.sourceId,
    };
    this.assert(
      rules,
      { stage: o.stageId, deal_type: o.dealType },
      values,
      (o.customFields ?? {}) as Record<string, unknown>,
      options,
    );
  }

  /** Valida un lead ya guardado (alta y edición, dentro de su transacción). */
  async checkLead(tx: Tx, id: string, options: CheckOptions): Promise<void> {
    if ((await this.applicable(tx, 'lead')).length === 0) return;
    const lead = await tx.lead.findFirstOrThrow({ where: { id } });
    await this.assertLead(tx, lead, options);
  }

  /** Valida los valores que va a tener el lead (p. ej. al cambiar de estado), antes de guardarlos. */
  async assertLead(tx: Tx, lead: LeadValues, options: CheckOptions): Promise<void> {
    const rules = await this.applicable(tx, 'lead');
    if (rules.length === 0) return;
    const needsContacts = rules.some((r) => r.fieldRef === 'email' || r.fieldRef === 'phone');
    const types = needsContacts
      ? (
          await tx.contactPoint.findMany({ where: { leadId: lead.id }, select: { type: true } })
        ).map((c) => c.type as string)
      : [];
    const values: Record<string, unknown> = {
      email: types.includes('email') ? true : null,
      phone: types.some((t) => PHONE_TYPES.has(t)) ? true : null,
      companyName: lead.companyName,
      jobTitle: lead.jobTitle,
      website: lead.website,
      sourceId: lead.sourceId,
      city: lead.city,
      countryCode: lead.countryCode,
    };
    this.assert(
      rules,
      { lead_status: lead.statusId },
      values,
      (lead.customFields ?? {}) as Record<string, unknown>,
      options,
    );
  }

  // ── Internos ─────────────────────────────────────────────────
  private async rules(tx: Tx, entity?: RequirementEntity): Promise<FieldRequirement[]> {
    const read = () =>
      tx.fieldRequirement.findMany({
        where: entity ? { entityType: entity } : {},
        orderBy: [{ createdAt: 'asc' }, { fieldRef: 'asc' }],
      });
    const batch = writeBatch.current();
    return batch ? batch.remember(`requirements:${entity ?? '*'}`, read) : read();
  }

  /** Reglas vigentes: sin las de campos personalizados archivados o eliminados. */
  private async applicable(tx: Tx, entity: RequirementEntity): Promise<FieldRequirement[]> {
    const rules = await this.rules(tx, entity);
    if (!rules.some((r) => r.fieldRef.startsWith(CUSTOM_PREFIX))) return rules;
    const live = new Set(
      (await this.fields.definitions(tx, entity))
        .filter((d) => !d.archived)
        .map((d) => `${CUSTOM_PREFIX}${d.key}`),
    );
    return rules.filter((r) => !r.fieldRef.startsWith(CUSTOM_PREFIX) || live.has(r.fieldRef));
  }

  private assert(
    rules: FieldRequirement[],
    state: Partial<Record<RequirementCondition, string>>,
    values: Record<string, unknown>,
    custom: Record<string, unknown>,
    options: CheckOptions,
  ): void {
    const touched = new Set(options.touched ?? []);
    const missing = new Set<string>();
    for (const rule of rules) {
      const condition = rule.conditionType as RequirementCondition;
      if (state[condition] !== rule.conditionValue) continue;
      if (!options.entered.includes(condition) && !touched.has(rule.fieldRef)) continue;
      const value = rule.fieldRef.startsWith(CUSTOM_PREFIX)
        ? custom[rule.fieldRef.slice(CUSTOM_PREFIX.length)]
        : values[rule.fieldRef];
      if (empty(value)) missing.add(rule.fieldRef);
    }
    if (missing.size === 0) return;
    const errors: FieldError[] = [...missing].map((ref) => ({
      path: pathOf(ref),
      code: REQUIRED_BY_RULE,
    }));
    throw new AppError(ErrorCode.validationFailed, REQUIRED_FIELDS, errors);
  }

  private async assertCondition(tx: Tx, input: SetRequirements): Promise<void> {
    if (input.condition === 'deal_type') return;
    const found =
      input.condition === 'stage'
        ? await tx.pipelineStage.count({ where: { id: input.value } })
        : await tx.leadStatus.count({ where: { id: input.value } });
    if (found === 0) throw invalid('value', 'not_found');
  }

  private async assertFields(
    tx: Tx,
    entity: RequirementEntity,
    refs: readonly string[],
  ): Promise<void> {
    const native = REQUIRABLE_FIELDS[entity] as readonly string[];
    const custom = refs.some((r) => r.startsWith(CUSTOM_PREFIX))
      ? await this.fields.definitions(tx, entity)
      : [];
    refs.forEach((ref, i) => {
      if (!ref.startsWith(CUSTOM_PREFIX)) {
        if (!native.includes(ref)) throw invalid(`fields.${i}`, 'unknown_field');
        return;
      }
      const def = custom.find((d) => `${CUSTOM_PREFIX}${d.key}` === ref && !d.archived);
      if (!def) throw invalid(`fields.${i}`, 'unknown_field');
      // Quien no ve un campo sensible no podría completarlo.
      if (def.isSensitive) throw invalid(`fields.${i}`, 'sensitive_not_allowed');
    });
  }
}

function group(rows: FieldRequirement[]): FieldRequirementDto[] {
  const out = new Map<string, FieldRequirementDto>();
  for (const r of rows) {
    const key = `${r.entityType}|${r.conditionType}|${r.conditionValue}`;
    const item = out.get(key) ?? {
      entity: r.entityType as RequirementEntity,
      condition: r.conditionType as RequirementCondition,
      value: r.conditionValue,
      fields: [],
    };
    item.fields.push(r.fieldRef);
    out.set(key, item);
  }
  return [...out.values()];
}
