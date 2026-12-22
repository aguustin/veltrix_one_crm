import { Inject, Injectable } from '@nestjs/common';
import { DomainEventType } from '@crm/contracts';
import type { Opportunity, PipelineStage, Prisma } from '@crm/db';
import { newId, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { Outbox } from '../../core/outbox/outbox';
import { AuditService } from '../audit/audit.service';
import { TimelineRecorder } from '../collaboration/timeline-recorder';
import { RequirementsService, type OpportunityValues } from '../customization/requirements.service';
import type { RateTable } from './money';

type Fields = Record<string, unknown>;

/**
 * Cambio de etapa: la única forma de mover una oportunidad. Deja el historial inmutable con el tiempo
 * exacto en la etapa anterior (K14), la auditoría, la línea de tiempo y el evento.
 */
@Injectable()
export class StageMover {
  constructor(
    private readonly audit: AuditService,
    private readonly timeline: TimelineRecorder,
    private readonly outbox: Outbox,
    private readonly requirements: RequirementsService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async move(
    tx: Tx,
    memberId: string | null,
    opportunity: Opportunity,
    to: PipelineStage,
    rates: RateTable,
    extra: Prisma.OpportunityUncheckedUpdateInput = {},
    /**
     * false sólo al reubicar oportunidades por un cambio de configuración (etapa eliminada,
     * pipeline archivado): ese movimiento no lo decide quien trabaja la oportunidad.
     */
    enforceRequirements = true,
  ): Promise<void> {
    const now = this.clock.now();
    const from = await tx.pipelineStage.findFirstOrThrow({ where: { id: opportunity.stageId } });
    const seconds = Math.max(
      0,
      Math.floor((now.getTime() - opportunity.stageEnteredAt.getTime()) / 1000),
    );
    // E8: los campos que exige la etapa de destino, antes de escribir nada.
    if (enforceRequirements) {
      await this.requirements.assertOpportunity(
        tx,
        { ...opportunity, ...(extra as Partial<OpportunityValues>), stageId: to.id },
        { entered: ['stage'] },
      );
    }
    const { value } = rates.value(opportunity.amount, opportunity.currency);
    await tx.opportunity.update({
      where: { id: opportunity.id },
      data: {
        ...extra,
        pipelineId: to.pipelineId,
        stageId: to.id,
        status: to.category,
        stageEnteredAt: now,
        isStalled: false,
        stalledSince: null,
        updatedBy: memberId,
        version: { increment: 1 },
      },
    });
    await tx.opportunityStageHistory.create({
      data: {
        id: newId(),
        organizationId: currentOrganizationId(),
        opportunityId: opportunity.id,
        pipelineId: to.pipelineId,
        fromStageId: from.id,
        toStageId: to.id,
        changedAt: now,
        changedBy: memberId,
        secondsInPreviousStage: seconds,
        amountBaseAtChange: value,
      },
    });
    const pipelineChanged = from.pipelineId !== to.pipelineId;
    const changes: Fields = { stageId: { from: from.id, to: to.id } };
    if (pipelineChanged) changes.pipelineId = { from: from.pipelineId, to: to.pipelineId };
    await this.audit.record(tx, {
      category: 'data',
      action: 'opportunity.stage_changed',
      entityType: 'opportunity',
      entityId: opportunity.id,
      changes: changes as Prisma.InputJsonObject,
    });
    // Ganar y perder tienen su propia entrada.
    if (to.category === 'open') {
      await this.timeline.add(tx, {
        type: pipelineChanged ? 'pipeline_changed' : 'stage_changed',
        partyIds: [],
        opportunityIds: [opportunity.id],
        payload: { from: from.name, to: to.name } as Prisma.InputJsonObject,
        ...(memberId ? {} : { memberId: null }),
      });
    }
    await this.outbox.record(tx, {
      eventType: DomainEventType.opportunityStageChanged,
      entityType: 'opportunity',
      entityId: opportunity.id,
      payload: {
        pipelineId: to.pipelineId,
        from: from.id,
        to: to.id,
        category: to.category,
        secondsInPreviousStage: seconds,
      },
    });
  }
}
