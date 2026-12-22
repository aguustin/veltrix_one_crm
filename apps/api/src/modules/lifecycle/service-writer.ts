import { Inject, Injectable } from '@nestjs/common';
import { DomainEventType, ErrorCode, type CreateService } from '@crm/contracts';
import { Prisma, type ContractedService, type Renewal, type ServiceTerm } from '@crm/db';
import { newId, normalizeText, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { AppError } from '../../core/errors/app-error';
import { Outbox } from '../../core/outbox/outbox';
import { AuditService } from '../audit/audit.service';
import { TimelineRecorder } from '../collaboration/timeline-recorder';
import { CustomersService } from '../customers/customers.service';
import { invalid } from '../customers/party-writer';
import { rateTable } from '../sales/money';
import { HealthService } from './health.service';
import {
  addDays,
  day,
  dayDate,
  monthsBetween,
  serviceStatus,
  termAmount,
  termEnd,
} from './service-terms';

export interface NewTerm {
  startDate: string;
  endDate: string | null;
  amount: Prisma.Decimal;
  currency: string;
  /** Ya valuado (cierre de la oportunidad, D09); si no, con la tasa del inicio del período. */
  amountBase?: Prisma.Decimal | null;
  fxRate?: Prisma.Decimal | null;
}

/**
 * Escrituras de servicios, períodos y renovaciones dentro de una transacción. Toda operación deja
 * auditoría, línea de tiempo del cliente, evento de dominio (para automatizaciones y para
 * Commerce/Desk) y recalcula la salud del cliente.
 */
@Injectable()
export class ServiceWriter {
  constructor(
    private readonly customers: CustomersService,
    private readonly health: HealthService,
    private readonly audit: AuditService,
    private readonly timeline: TimelineRecorder,
    private readonly outbox: Outbox,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Alta de un servicio con su primer período (y su renovación, si el período tiene fin). */
  async create(
    tx: Tx,
    memberId: string | null,
    input: CreateService & { ownerId: string; teamId: string | null; renewalNoticeDays: number },
  ): Promise<string> {
    const id = newId();
    const organizationId = currentOrganizationId();
    const termMonths = input.termMonths ?? null;
    const endDate = input.endDate ?? (termMonths ? termEnd(input.startDate, termMonths) : null);
    const months = termMonths ?? (endDate ? monthsBetween(input.startDate, endDate) : null);
    await tx.contractedService.create({
      data: {
        id,
        organizationId,
        partyId: input.partyId,
        productId: input.productId ?? null,
        name: input.name,
        nameKey: normalizeText(input.name).slice(0, 300),
        description: input.description ?? null,
        originOpportunityId: input.originOpportunityId ?? null,
        originProposalLineId: input.originProposalLineId ?? null,
        renewalMode: input.renewalMode,
        renewalNoticeDays: input.renewalNoticeDays,
        termMonths,
        recurrence: input.recurrence,
        recurringAmount: new Prisma.Decimal(input.recurringAmount),
        currency: input.currency,
        ownerId: input.ownerId,
        teamId: input.teamId,
        createdBy: memberId,
        updatedBy: memberId,
      },
    });
    await this.addTerm(tx, memberId, id, 1, input.ownerId, null, {
      startDate: input.startDate,
      endDate,
      amount: termAmount(input.recurringAmount, input.recurrence, months),
      currency: input.currency,
    });
    await this.refreshStatus(tx, id);
    await this.audit.record(tx, {
      category: 'data',
      action: 'service.created',
      entityType: 'service',
      entityId: id,
      changes: {
        name: { from: null, to: input.name },
        partyId: { from: null, to: input.partyId },
        startDate: { from: null, to: input.startDate },
        endDate: { from: null, to: endDate },
        recurringAmount: { from: null, to: input.recurringAmount },
        currency: { from: null, to: input.currency },
        ownerId: { from: null, to: input.ownerId },
      },
    });
    await this.timeline.add(tx, {
      type: 'service_added',
      partyIds: [input.partyId],
      opportunityIds: input.originOpportunityId ? [input.originOpportunityId] : [],
      payload: { serviceId: id, name: input.name, startDate: input.startDate, endDate },
    });
    await this.emit(tx, DomainEventType.serviceCreated, id, {
      partyId: input.partyId,
      productId: input.productId ?? null,
      ownerId: input.ownerId,
      originOpportunityId: input.originOpportunityId ?? null,
      originProposalLineId: input.originProposalLineId ?? null,
    });
    // F08 paso 3: el cliente pasa o permanece en "cliente".
    await this.customers.setStatusBySystem(tx, input.partyId, 'customer', 'service_registered');
    await this.health.recompute(tx, [input.partyId]);
    return id;
  }

  /** Nuevo período como actual; si tiene fin, su renovación queda pendiente. */
  async addTerm(
    tx: Tx,
    memberId: string | null,
    serviceId: string,
    termNumber: number,
    ownerId: string,
    renewalId: string | null,
    term: NewTerm,
  ): Promise<ServiceTerm> {
    const organizationId = currentOrganizationId();
    let { amountBase, fxRate } = term;
    if (amountBase === undefined) {
      const valuation = (await rateTable(tx, term.startDate)).value(term.amount, term.currency);
      amountBase = valuation.value;
      fxRate = valuation.rate;
    }
    const created = await tx.serviceTerm
      .create({
        data: {
          id: newId(),
          organizationId,
          contractedServiceId: serviceId,
          termNumber,
          startDate: dayDate(term.startDate),
          endDate: term.endDate ? dayDate(term.endDate) : null,
          amount: term.amount,
          currency: term.currency,
          amountBase: amountBase ?? null,
          fxRate: fxRate ?? null,
          renewalId,
          createdBy: memberId,
        },
      })
      .catch((error: unknown) => {
        // Exclusión GiST: el período se superpone con otro del servicio.
        if (String(error).includes('service_term_no_overlap'))
          throw invalid('startDate', 'overlaps');
        throw error;
      });
    await tx.contractedService.update({
      where: { id: serviceId },
      data: { currentTermId: created.id },
    });
    if (term.endDate) {
      await tx.renewal.create({
        data: {
          id: newId(),
          organizationId,
          contractedServiceId: serviceId,
          termId: created.id,
          dueDate: dayDate(term.endDate),
          ownerId,
        },
      });
    }
    return created;
  }

  /** Estado según el período en curso y su renovación. Devuelve si cambió. */
  async refreshStatus(tx: Tx, serviceId: string, today?: string): Promise<boolean> {
    const s = await tx.contractedService.findFirstOrThrow({ where: { id: serviceId } });
    const term = s.currentTermId
      ? await tx.serviceTerm.findFirst({ where: { id: s.currentTermId } })
      : null;
    const renewal = term ? await tx.renewal.findFirst({ where: { termId: term.id } }) : null;
    const next = serviceStatus(
      {
        status: s.status,
        noticeDays: s.renewalNoticeDays,
        endDate: term?.endDate ? day(term.endDate) : null,
        renewal: renewal?.status ?? null,
      },
      today ?? (await this.health.today(tx)),
    );
    if (next === s.status) return false;
    await tx.contractedService.update({ where: { id: serviceId }, data: { status: next } });
    await this.emit(tx, DomainEventType.serviceStatusChanged, serviceId, {
      partyId: s.partyId,
      from: s.status,
      to: next,
    });
    return true;
  }

  /**
   * Renovación decidida como renovada: período nuevo que empieza al día siguiente del vencimiento.
   * `amount` es el importe del período completo.
   */
  async renew(
    tx: Tx,
    memberId: string | null,
    renewal: Renewal,
    service: ContractedService,
    next: {
      endDate: string | null;
      termMonths: number | null;
      amount: Prisma.Decimal;
      recurringAmount: Prisma.Decimal;
      currency: string;
      amountBase?: Prisma.Decimal | null;
      fxRate?: Prisma.Decimal | null;
      automatic?: boolean;
    },
  ): Promise<ServiceTerm> {
    const previous = await tx.serviceTerm.findFirstOrThrow({ where: { id: renewal.termId } });
    const last = await tx.serviceTerm.findFirstOrThrow({
      where: { contractedServiceId: service.id },
      orderBy: { termNumber: 'desc' },
    });
    const startDate = addDays(day(renewal.dueDate), 1);
    const term = await this.addTerm(
      tx,
      memberId,
      service.id,
      last.termNumber + 1,
      service.ownerId,
      renewal.id,
      {
        startDate,
        endDate: next.endDate,
        amount: next.amount,
        currency: next.currency,
        ...(next.amountBase !== undefined
          ? { amountBase: next.amountBase, fxRate: next.fxRate ?? null }
          : {}),
      },
    );
    await tx.renewal.update({
      where: { id: renewal.id },
      data: {
        status: 'renewed',
        newTermId: term.id,
        isAutomatic: Boolean(next.automatic),
        decidedAt: this.clock.now(),
        decidedBy: memberId,
        version: { increment: 1 },
      },
    });
    await tx.contractedService.update({
      where: { id: service.id },
      data: {
        // Un "no renovado" decidido antes queda sin efecto si después se renueva.
        status: service.status === 'not_renewed' ? 'active' : service.status,
        recurringAmount: next.recurringAmount,
        currency: next.currency,
        termMonths: next.termMonths,
        ...(memberId ? { updatedBy: memberId } : {}),
        version: { increment: 1 },
      },
    });
    await this.refreshStatus(tx, service.id);
    const variation = {
      from: { amount: previous.amount.toFixed(2), currency: previous.currency },
      to: { amount: term.amount.toFixed(2), currency: term.currency },
    };
    await this.audit.record(tx, {
      category: 'data',
      action: 'service.renewed',
      entityType: 'service',
      entityId: service.id,
      changes: {
        endDate: { from: day(renewal.dueDate), to: next.endDate },
        amount: { from: variation.from.amount, to: variation.to.amount },
      },
      context: { renewalId: renewal.id, automatic: Boolean(next.automatic) },
    });
    await this.timeline.add(tx, {
      type: 'service_renewed',
      partyIds: [service.partyId],
      opportunityIds: renewal.opportunityId ? [renewal.opportunityId] : [],
      payload: {
        serviceId: service.id,
        name: service.name,
        startDate,
        endDate: next.endDate,
        automatic: Boolean(next.automatic),
        ...variation,
      },
    });
    await this.emit(tx, DomainEventType.serviceRenewed, service.id, {
      partyId: service.partyId,
      renewalId: renewal.id,
      termId: term.id,
      opportunityId: renewal.opportunityId,
      automatic: Boolean(next.automatic),
    });
    await this.health.recompute(tx, [service.partyId]);
    return term;
  }

  /**
   * No renovado con motivo. Si el CRM ya había renovado solo (automática informativa) y el período
   * nuevo no tiene nada decidido, se deshace: el período nuevo desaparece.
   */
  async notRenewed(
    tx: Tx,
    memberId: string | null,
    renewal: Renewal,
    service: ContractedService,
    reason: { reasonId: string | null; comment: string | null; via?: 'opportunity' },
  ): Promise<void> {
    const decision = {
      status: 'not_renewed' as const,
      newTermId: null,
      outcomeReasonId: reason.reasonId,
      outcomeComment: reason.comment,
      isAutomatic: false,
      decidedAt: this.clock.now(),
      decidedBy: memberId,
      version: { increment: 1 },
    };
    if (renewal.status === 'renewed') {
      if (
        !renewal.isAutomatic ||
        !renewal.newTermId ||
        service.currentTermId !== renewal.newTermId
      ) {
        throw new AppError(ErrorCode.conflict, undefined, [{ path: 'status', code: 'renewed' }]);
      }
      const following = await tx.renewal.findFirst({ where: { termId: renewal.newTermId } });
      if (following && following.status !== 'upcoming') {
        throw new AppError(ErrorCode.conflict, undefined, [
          { path: 'status', code: 'next_term_in_use' },
        ]);
      }
      if (following) await tx.renewal.delete({ where: { id: following.id } });
      // Primero la decisión (suelta el período nuevo), después se quita el período.
      await tx.renewal.update({ where: { id: renewal.id }, data: decision });
      await tx.contractedService.update({
        where: { id: service.id },
        data: { currentTermId: renewal.termId },
      });
      await tx.serviceTerm.delete({ where: { id: renewal.newTermId } });
    } else if (renewal.status !== 'upcoming' && renewal.status !== 'in_progress') {
      throw new AppError(ErrorCode.conflict, undefined, [{ path: 'status', code: renewal.status }]);
    } else {
      await tx.renewal.update({ where: { id: renewal.id }, data: decision });
    }
    await tx.contractedService.update({
      where: { id: service.id },
      data: {
        status: 'not_renewed',
        ...(memberId ? { updatedBy: memberId } : {}),
        version: { increment: 1 },
      },
    });
    await this.audit.record(tx, {
      category: 'data',
      action: 'service.not_renewed',
      entityType: 'service',
      entityId: service.id,
      changes: { status: { from: service.status, to: 'not_renewed' } },
      context: {
        renewalId: renewal.id,
        reasonId: reason.reasonId,
        ...(reason.via ? { via: reason.via } : {}),
      },
    });
    await this.timeline.add(tx, {
      type: 'service_not_renewed',
      partyIds: [service.partyId],
      opportunityIds: renewal.opportunityId ? [renewal.opportunityId] : [],
      payload: { serviceId: service.id, name: service.name, reasonId: reason.reasonId },
    });
    await this.emit(tx, DomainEventType.serviceNotRenewed, service.id, {
      partyId: service.partyId,
      renewalId: renewal.id,
      reasonId: reason.reasonId,
    });
    await this.health.recompute(tx, [service.partyId]);
  }

  emit(
    tx: Tx,
    eventType: DomainEventType,
    serviceId: string,
    payload: Prisma.InputJsonObject,
  ): Promise<string> {
    return this.outbox.record(tx, {
      eventType,
      entityType: 'service',
      entityId: serviceId,
      payload,
    });
  }
}
