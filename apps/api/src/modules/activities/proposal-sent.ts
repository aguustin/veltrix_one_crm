import { Injectable, type OnModuleInit } from '@nestjs/common';
import { DomainEventType } from '@crm/contracts';
import { translate } from '@crm/i18n';
import { startOfDay } from '@crm/shared';
import type { Tx } from '../../core/db/prisma.service';
import { ConsumerRegistry } from '../../core/outbox/consumer-registry';
import { Outbox } from '../../core/outbox/outbox';
import { AuditService } from '../audit/audit.service';
import { PreferencesService } from '../settings/preferences.service';
import { loggedTimes, plannedTimes } from './activity-times';
import { ActivityWriter } from './activity-writer';

/** Lo que publica el módulo de propuestas al registrar un envío (F04 paso 4). */
export interface ProposalSentPayload {
  number: string;
  versionNumber: number;
  partyId: string;
  opportunityId: string;
  contactPersonId: string | null;
  ownerId: string;
  teamId: string | null;
  sentAt: string;
  /** Día de la tarea de seguimiento (F04 paso 5); null: sin seguimiento. */
  followUpOn: string | null;
  /** E10: se envió por correo desde el CRM; el correo ya registra la actividad. */
  viaEmail?: boolean;
}

/**
 * P1: el envío se registra a mano. Este módulo crea la actividad "Propuesta enviada" (un correo ya
 * realizado) y, si se pidió, la tarea de seguimiento para el responsable.
 */
@Injectable()
export class ProposalSentConsumer implements OnModuleInit {
  constructor(
    private readonly consumers: ConsumerRegistry,
    private readonly writer: ActivityWriter,
    private readonly preferences: PreferencesService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
  ) {}

  onModuleInit(): void {
    this.consumers.register({
      name: 'activities.proposal-sent',
      eventTypes: [DomainEventType.proposalSent],
      handle: async (event, tx) => {
        const payload = event.payload as unknown as ProposalSentPayload;
        if (!payload.viaEmail) await this.logSent(tx, event.entityId, payload, event.actorId);
        if (payload.followUpOn) await this.followUp(tx, payload, event.actorId);
      },
    });
  }

  private async logSent(
    tx: Tx,
    proposalId: string,
    p: ProposalSentPayload,
    actor: string | null,
  ): Promise<void> {
    const who = actor ?? p.ownerId;
    const member = await tx.member.findFirst({ where: { id: who, status: 'active' } });
    const ownerId = member ? who : p.ownerId;
    const { locale, timezone } = await this.preferences.effective(tx, ownerId);
    const at = new Date(p.sentAt);
    const spec = {
      type: 'email' as const,
      subject: translate(locale, 'activities.proposalSentSubject', {
        number: p.number,
        version: p.versionNumber,
      }).slice(0, 200),
      description: null,
      categoryId: null,
      priority: 'normal' as const,
      direction: 'outbound' as const,
      location: null,
      ownerId,
      assignedBy: null,
      teamId: p.teamId,
      allDay: false,
      timezone,
      durationMinutes: null,
      customerIds: [p.partyId],
      leadIds: [],
      opportunityIds: [p.opportunityId],
      participants: p.contactPersonId ? [{ personId: p.contactPersonId }] : [],
      reminders: [],
    };
    const activity = await this.writer.insert(tx, spec, loggedTimes(at, null), {
      createdBy: actor,
      status: 'completed',
      completedAt: at,
      completedBy: ownerId,
      source: 'system',
    });
    await this.writer.sync(tx, activity);
    await this.audit.record(tx, {
      category: 'data',
      action: 'activity.created',
      entityType: 'activity',
      entityId: activity.id,
      context: { proposalId },
    });
    await this.outbox.record(tx, {
      eventType: DomainEventType.activityCreated,
      entityType: 'activity',
      entityId: activity.id,
      payload: { type: 'email', status: 'completed', participants: [] },
    });
  }

  private async followUp(tx: Tx, p: ProposalSentPayload, actor: string | null): Promise<void> {
    const owner = await tx.member.findFirst({ where: { id: p.ownerId, status: 'active' } });
    if (!owner) return;
    const { locale, timezone } = await this.preferences.effective(tx, p.ownerId);
    const spec = {
      type: 'task' as const,
      subject: translate(locale, 'activities.proposalFollowUpSubject', { number: p.number }).slice(
        0,
        200,
      ),
      description: null,
      categoryId: null,
      priority: 'normal' as const,
      direction: null,
      location: null,
      ownerId: p.ownerId,
      assignedBy: actor && actor !== p.ownerId ? actor : null,
      teamId: p.teamId,
      allDay: true,
      timezone,
      durationMinutes: null,
      customerIds: [p.partyId],
      leadIds: [],
      opportunityIds: [p.opportunityId],
      participants: [],
      reminders: [],
    };
    const at = startOfDay(p.followUpOn as string, timezone);
    const activity = await this.writer.insert(tx, spec, plannedTimes({ ...spec, at }), {
      createdBy: actor,
      source: 'system',
    });
    await this.writer.sync(tx, activity);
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
