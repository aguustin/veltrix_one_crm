import { Injectable } from '@nestjs/common';
import {
  SERVICE_FILTERS,
  type AutomationEntity,
  type CustomFieldDto,
  type FilterItem,
  type FilterType,
} from '@crm/contracts';
import type { Prisma } from '@crm/db';
import { addDays, localDate, startOfDay } from '@crm/shared';
import {
  assertIds,
  assertOp,
  dateWhere,
  filterError,
  selectWhere,
} from '../../core/db/filter-where';
import { conditionValues, withGroups } from '../../core/db/custom-field-where';
import type { Tx } from '../../core/db/prisma.service';
import type { AccessContext } from '../access/access.service';
import { PartyAccess } from '../customers/party-access';
import { CustomFieldsService } from '../customization/custom-fields.service';
import { LeadAccess } from '../leads/lead-access';
import { ServiceAccess } from '../lifecycle/service-access';
import { OpportunityAccess } from '../sales/opportunity-access';
import { customerWhere } from '../customers/customer-filters';
import { leadWhere } from '../leads/lead-filters';
import { opportunityWhere } from '../sales/opportunity-filters';

/** Lo que el motor necesita saber de un registro. */
export interface RecordInfo {
  entityType: AutomationEntity;
  id: string;
  name: string;
  ownerId: string;
  teamId: string | null;
  /** Cliente del registro (oportunidad, servicio) o el propio cliente. */
  partyId: string | null;
  /** Correo del contacto principal, para `send_email`. */
  email: string | null;
  /** Persona del contacto principal (variables de plantillas). */
  personId: string | null;
}

export interface ConditionContext {
  /** Para `$me`: el creador de la regla. */
  memberId: string;
  now: Date;
  timezone: string;
}

type Where = Record<string, unknown>;

/** Lectura de registros por entidad y evaluación de condiciones con el DSL de filtros. */
@Injectable()
export class AutomationRecords {
  constructor(
    private readonly fields: CustomFieldsService,
    private readonly parties: PartyAccess,
    private readonly leads: LeadAccess,
    private readonly opportunities: OpportunityAccess,
    private readonly services: ServiceAccess,
  ) {}

  /** Nombres con el acceso de quien mira: lo que no puede ver queda restringido y sin nombre. */
  async refs(
    tx: Tx,
    ctx: AccessContext,
    entity: AutomationEntity,
    ids: string[],
  ): Promise<Map<string, { id: string; name: string; restricted: boolean }>> {
    const wanted = [...new Set(ids)];
    if (wanted.length === 0) return new Map();
    if (entity === 'service') {
      const visible = await tx.contractedService.findMany({
        where: { AND: [this.services.where(ctx), { id: { in: wanted } }] },
        select: { id: true, name: true },
      });
      const names = new Map(visible.map((v) => [v.id, v.name]));
      return new Map(
        wanted.map((id) => [id, { id, name: names.get(id) ?? '', restricted: !names.has(id) }]),
      );
    }
    const refs =
      entity === 'lead'
        ? await this.leads.refs(tx, ctx, wanted)
        : entity === 'party'
          ? await this.parties.refs(tx, ctx, wanted)
          : await this.opportunities.refs(tx, ctx, wanted);
    return new Map(
      wanted.map((id) => {
        const r = refs.get(id) as { name: string; restricted: boolean } | undefined;
        return [id, { id, name: r && !r.restricted ? r.name : '', restricted: !r || r.restricted }];
      }),
    );
  }

  async load(tx: Tx, entity: AutomationEntity, id: string): Promise<RecordInfo | null> {
    switch (entity) {
      case 'lead': {
        const l = await tx.lead.findFirst({
          where: { id, deletedAt: null },
          select: { id: true, displayName: true, ownerId: true, teamId: true },
        });
        if (!l) return null;
        return {
          entityType: entity,
          id,
          name: l.displayName,
          ownerId: l.ownerId,
          teamId: l.teamId,
          partyId: null,
          email: await this.primaryEmail(tx, { leadId: id }),
          personId: null,
        };
      }
      case 'party': {
        const p = await tx.party.findFirst({
          where: { id, deletedAt: null, mergedIntoId: null },
          select: { id: true, displayName: true, ownerId: true, teamId: true, kind: true },
        });
        if (!p) return null;
        return {
          entityType: entity,
          id,
          name: p.displayName,
          ownerId: p.ownerId,
          teamId: p.teamId,
          partyId: id,
          email: await this.primaryEmail(tx, { partyId: id }),
          personId: p.kind === 'person' ? id : null,
        };
      }
      case 'opportunity': {
        const o = await tx.opportunity.findFirst({
          where: { id, deletedAt: null },
          select: {
            id: true,
            name: true,
            ownerId: true,
            teamId: true,
            partyId: true,
            primaryContactId: true,
          },
        });
        if (!o) return null;
        const contact = o.primaryContactId ?? o.partyId;
        return {
          entityType: entity,
          id,
          name: o.name,
          ownerId: o.ownerId,
          teamId: o.teamId,
          partyId: o.partyId,
          email: await this.primaryEmail(tx, { partyId: contact }),
          personId: o.primaryContactId,
        };
      }
      case 'service': {
        const s = await tx.contractedService.findFirst({
          where: { id, deletedAt: null },
          select: { id: true, name: true, ownerId: true, teamId: true, partyId: true },
        });
        if (!s) return null;
        return {
          entityType: entity,
          id,
          name: s.name,
          ownerId: s.ownerId,
          teamId: s.teamId,
          partyId: s.partyId,
          email: await this.primaryEmail(tx, { partyId: s.partyId }),
          personId: null,
        };
      }
    }
  }

  /** Campos personalizados que valen para la entidad. */
  definitions(tx: Tx, entity: AutomationEntity): Promise<CustomFieldDto[]> {
    if (entity === 'service') return Promise.resolve([]);
    return this.fields.definitions(tx, entity === 'party' ? ['company', 'person'] : entity);
  }

  /**
   * Condiciones como filtro de Prisma, con el mismo DSL de listados y vistas. Lanza con los campos u
   * operadores desconocidos (así se valida al guardar).
   */
  async where(
    tx: Tx,
    entity: AutomationEntity,
    conditions: readonly FilterItem[],
    ctx: ConditionContext,
  ): Promise<Where> {
    const fields = (await this.definitions(tx, entity)).filter((f) => f.isFilterable);
    const base = { memberId: ctx.memberId, now: ctx.now, timezone: ctx.timezone };
    const and: Where[] =
      entity === 'lead'
        ? leadWhere(conditions, { ...base, fields })
        : entity === 'party'
          ? customerWhere(conditions, { ...base, fields })
          : entity === 'opportunity'
            ? opportunityWhere(conditions, {
                ...base,
                fields,
                today: localDate(ctx.now, ctx.timezone),
              })
            : serviceWhere(conditions, base);
    return { AND: [live(entity), ...and] };
  }

  /** El registro cumple las condiciones. */
  async matches(
    tx: Tx,
    entity: AutomationEntity,
    id: string,
    conditions: readonly FilterItem[],
    ctx: ConditionContext,
  ): Promise<boolean> {
    const where = { AND: [{ id }, await this.where(tx, entity, conditions, ctx)] };
    return (await this.count(tx, entity, where)) > 0;
  }

  async count(tx: Tx, entity: AutomationEntity, where: Where): Promise<number> {
    switch (entity) {
      case 'lead':
        return tx.lead.count({ where: where as Prisma.LeadWhereInput });
      case 'party':
        return tx.party.count({ where: where as Prisma.PartyWhereInput });
      case 'opportunity':
        return tx.opportunity.count({ where: where as Prisma.OpportunityWhereInput });
      case 'service':
        return tx.contractedService.count({ where: where as Prisma.ContractedServiceWhereInput });
    }
  }

  async ids(tx: Tx, entity: AutomationEntity, where: Where, take: number): Promise<string[]> {
    const args = { where, select: { id: true }, orderBy: { id: 'asc' as const }, take };
    const rows: { id: string }[] =
      entity === 'lead'
        ? await tx.lead.findMany(args as Prisma.LeadFindManyArgs)
        : entity === 'party'
          ? await tx.party.findMany(args as Prisma.PartyFindManyArgs)
          : entity === 'opportunity'
            ? await tx.opportunity.findMany(args as Prisma.OpportunityFindManyArgs)
            : await tx.contractedService.findMany(args as Prisma.ContractedServiceFindManyArgs);
    return rows.map((r) => r.id);
  }

  /**
   * Registros cuya fecha `field` más `offsetDays` cae hoy (en la zona de la organización): con -7 y
   * el cierre previsto, los que cierran dentro de 7 días.
   */
  async dueOn(
    tx: Tx,
    entity: AutomationEntity,
    field: string,
    offsetDays: number,
    today: string,
    timezone: string,
  ): Promise<Where | string[]> {
    const target = addDays(today, -offsetDays);
    if (field.startsWith('cf:')) {
      return { customFields: { path: [field.slice(3)], equals: target } };
    }
    if (entity === 'service' && field === 'endDate') {
      const terms = await tx.serviceTerm.findMany({
        where: { endDate: new Date(`${target}T00:00:00Z`) },
        select: { id: true, contractedServiceId: true },
      });
      if (terms.length === 0) return [];
      const services = await tx.contractedService.findMany({
        where: { currentTermId: { in: terms.map((t) => t.id) }, deletedAt: null },
        select: { id: true },
      });
      return services.map((s) => s.id);
    }
    if (entity === 'opportunity' && field === 'expectedCloseDate') {
      return { expectedCloseDate: new Date(`${target}T00:00:00Z`) };
    }
    return { [field]: { gte: startOfDay(target, timezone), lt: startOfDay(target, timezone, 1) } };
  }

  private async primaryEmail(
    tx: Tx,
    owner: { leadId: string } | { partyId: string },
  ): Promise<string | null> {
    const point = await tx.contactPoint.findFirst({
      // Quien pidió no recibir correos no los recibe de una automatización.
      where: { ...owner, type: 'email', optedOut: false },
      orderBy: [{ isPrimary: 'desc' }, { sort: 'asc' }],
      select: { value: true },
    });
    return point?.value.trim().toLowerCase() ?? null;
  }
}

/** Registros vivos: ni en la papelera ni fusionados. */
const live = (entity: AutomationEntity): Where =>
  entity === 'party' ? { deletedAt: null, mergedIntoId: null } : { deletedAt: null };

/** Condiciones sobre servicios contratados (SERVICE_FILTERS). */
function serviceWhere(
  conditions: readonly FilterItem[],
  ctx: { memberId: string; now: Date; timezone: string },
): Where[] {
  return withGroups(conditions, (c, i): Where => {
    const type = (SERVICE_FILTERS as Record<string, FilterType>)[c.field];
    if (!type) throw filterError(i, 'unknown_field');
    assertOp(type, c.op, i);
    const values = conditionValues(c, ctx.memberId);
    switch (c.field) {
      case 'productId':
      case 'partyId':
      case 'ownerId':
      case 'teamId':
        assertIds(values, i);
        return selectWhere(c.field, c.op, values, c.field === 'productId' || c.field === 'teamId');
      case 'status':
      case 'renewalMode':
        return selectWhere(c.field, c.op, values, false);
      case 'recurringAmount': {
        if (c.op === 'empty') return { id: { in: [] } };
        if (c.op === 'not_empty') return {};
        const n = Number(values[0]);
        if (!Number.isFinite(n)) throw filterError(i, 'invalid_number');
        return {
          recurringAmount: { [c.op === 'gte' ? 'gte' : c.op === 'lte' ? 'lte' : 'equals']: n },
        };
      }
      default:
        return dateWhere('createdAt', c.op, values[0], ctx, i, false);
    }
  }) as Where[];
}
