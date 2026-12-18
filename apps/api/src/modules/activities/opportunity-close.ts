import { Injectable, type OnModuleInit } from '@nestjs/common';
import { DomainEventType } from '@crm/contracts';
import { translate } from '@crm/i18n';
import { startOfDay } from '@crm/shared';
import type { Tx } from '../../core/db/prisma.service';
import { ConsumerRegistry } from '../../core/outbox/consumer-registry';
import { Outbox } from '../../core/outbox/outbox';
import { AuditService } from '../audit/audit.service';
import { PreferencesService } from '../settings/preferences.service';
import { plannedTimes } from './activity-times';
import { ActivityWriter } from './activity-writer';

interface ClosePayload {
  partyId: string;
  ownerId: string;
  openActivities?: 'keep' | 'cancel';
  recontactOn?: string | null;
}

/**
 * F07: al cerrar una oportunidad, quien la cierra elige qué pasa con sus actividades pendientes y,
 * si la pierde, puede pedir una tarea de recontacto. Lo resuelve este módulo a partir del evento.
 */
@Injectable()
export class OpportunityCloseConsumer implements OnModuleInit {
  constructor(
    private readonly consumers: ConsumerRegistry,
    private readonly writer: ActivityWriter,
    private readonly preferences: PreferencesService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
  ) {}

  onModuleInit(): void {
    this.consumers.register({
      name: 'activities.opportunity-closed',
      eventTypes: [DomainEventType.opportunityWon, DomainEventType.opportunityLost],
      handle: async (event, tx) => {
        const payload = event.payload as unknown as ClosePayload;
        if (payload.openActivities === 'cancel') {
          await this.cancelOpen(tx, event.entityId, event.actorId);
        }
        if (event.eventType === DomainEventType.opportunityLost && payload.recontactOn) {
          await this.recontact(tx, event.entityId, payload, event.actorId);
        }
      },
    });
  }

  private async cancelOpen(tx: Tx, opportunityId: string, actor: string | null): Promise<void> {
    const open = await tx.activity.findMany({
      where: { status: 'planned', deletedAt: null, links: { some: { opportunityId } } },
    });
    for (const a of open) {
      const after = await tx.activity.update({
        where: { id: a.id },
        data: { status: 'cancelled', updatedBy: actor, version: { increment: 1 } },
      });
      await this.writer.setReminders(tx, after, (await this.writer.specOf(tx, after)).reminders);
      await this.writer.sync(tx, after);
      await this.audit.record(tx, {
        category: 'data',
        action: 'activity.cancelled',
        entityType: 'activity',
        entityId: a.id,
        changes: { status: { from: 'planned', to: 'cancelled' } },
        context: { opportunityId },
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.activityCancelled,
        entityType: 'activity',
        entityId: a.id,
        payload: { type: a.type },
      });
    }
  }

  /** Tarea de día completo para el responsable, en su idioma y zona horaria. */
  private async recontact(
    tx: Tx,
    opportunityId: string,
    payload: ClosePayload,
    actor: string | null,
  ): Promise<void> {
    const opportunity = await tx.opportunity.findFirst({
      where: { id: opportunityId, deletedAt: null },
      select: { name: true, ownerId: true, teamId: true, partyId: true },
    });
    if (!opportunity) return;
    const owner = await tx.member.findFirst({
      where: { id: opportunity.ownerId, status: 'active' },
      select: { id: true },
    });
    if (!owner) return;
    const { locale, timezone } = await this.preferences.effective(tx, opportunity.ownerId);
    const spec = {
      type: 'task' as const,
      subject: translate(locale, 'activities.recontactSubject', { name: opportunity.name }).slice(
        0,
        200,
      ),
      description: null,
      categoryId: null,
      priority: 'normal' as const,
      direction: null,
      location: null,
      ownerId: opportunity.ownerId,
      assignedBy: actor && actor !== opportunity.ownerId ? actor : null,
      teamId: opportunity.teamId,
      allDay: true,
      timezone,
      durationMinutes: null,
      customerIds: [opportunity.partyId],
      leadIds: [],
      opportunityIds: [opportunityId],
      participants: [],
      reminders: [],
    };
    const at = startOfDay(payload.recontactOn as string, timezone);
    const activity = await this.writer.insert(tx, spec, plannedTimes({ ...spec, at }), {
      createdBy: actor,
    });
    await this.writer.sync(tx, activity);
    await this.audit.record(tx, {
      category: 'data',
      action: 'activity.created',
      entityType: 'activity',
      entityId: activity.id,
      context: { opportunityId, recontact: true },
    });
    await this.outbox.record(tx, {
      eventType: DomainEventType.activityCreated,
      entityType: 'activity',
      entityId: activity.id,
      payload: { type: 'task', status: 'planned', participants: [] },
    });
    if (spec.assignedBy) {
      await this.outbox.record(tx, {
        eventType: DomainEventType.activityAssigned,
        entityType: 'activity',
        entityId: activity.id,
        payload: { from: null, to: spec.ownerId },
      });
    }
  }
}
