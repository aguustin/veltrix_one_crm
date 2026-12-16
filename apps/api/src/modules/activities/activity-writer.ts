import { Inject, Injectable } from '@nestjs/common';
import {
  ErrorCode,
  type ActivityDirection,
  type ActivityPriority,
  type ActivityType,
  type ListKey,
  type ParticipantInput,
  type UpdateActivity,
} from '@crm/contracts';
import { Prisma, type Activity } from '@crm/db';
import { isValidTimeZone } from '@crm/i18n';
import { newId, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { AppError } from '../../core/errors/app-error';
import type { AccessContext } from '../access/access.service';
import { TimelineRecorder } from '../collaboration/timeline-recorder';
import { refreshInteractionDates } from '../customers/interaction-dates';
import { PartyAccess } from '../customers/party-access';
import { ActivityAccess } from './activity-access';
import { reminderTime, type Times } from './activity-times';

export const invalid = (path: string, code: string) =>
  new AppError(ErrorCode.validationFailed, undefined, [{ path, code }]);

/** Contenido de una actividad, sin fechas. También es la plantilla de una serie (JSON). */
export interface Spec {
  type: ActivityType;
  subject: string;
  description: Prisma.JsonValue;
  categoryId: string | null;
  priority: ActivityPriority;
  direction: ActivityDirection | null;
  location: string | null;
  ownerId: string;
  assignedBy: string | null;
  teamId: string | null;
  allDay: boolean;
  timezone: string;
  durationMinutes: number | null;
  /** El primero es el principal. */
  customerIds: string[];
  participants: ParticipantInput[];
  reminders: number[];
}

type Input = Omit<UpdateActivity, 'version' | 'scope' | 'recurrence' | 'at' | 'outcomeId'>;

const json = (v: Prisma.JsonValue) => (v === null ? Prisma.DbNull : (v as Prisma.InputJsonValue));
const participantKey = (p: ParticipantInput) =>
  p.memberId ?? p.personId ?? (p.email as string).toLowerCase();

@Injectable()
export class ActivityWriter {
  constructor(
    private readonly access: ActivityAccess,
    private readonly parties: PartyAccess,
    private readonly timeline: TimelineRecorder,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Aplica los cambios pedidos sobre los valores actuales y valida el resultado. */
  async resolve(tx: Tx, ctx: AccessContext, base: Spec, input: Input): Promise<Spec> {
    const spec: Spec = { ...base };
    const set = <K extends keyof Spec>(key: K, value: Spec[K] | undefined) => {
      if (value !== undefined) spec[key] = value;
    };
    set('subject', input.subject);
    set('description', input.description as Prisma.JsonValue | undefined);
    set('categoryId', input.categoryId);
    set('priority', input.priority);
    set('direction', input.direction);
    set('location', input.location === '' ? null : input.location);
    set('allDay', input.allDay);
    set('timezone', input.timezone);
    set('durationMinutes', input.durationMinutes);
    set('reminders', input.reminders);
    if (spec.type !== 'call' && spec.type !== 'email') spec.direction = null;
    if (!isValidTimeZone(spec.timezone)) throw invalid('timezone', 'invalid_timezone');
    if (spec.categoryId && spec.categoryId !== base.categoryId) {
      await this.assertListValue(tx, 'activity_category', spec.categoryId, 'categoryId');
    }

    if (input.customerIds) {
      const current = new Set(base.customerIds);
      const added = input.customerIds.filter((id) => !current.has(id));
      const visible = await this.parties.refs(tx, ctx, added);
      for (const id of added) {
        const ref = visible.get(id);
        if (!ref || ref.restricted || ref.id !== id) throw invalid('customerIds', 'not_found');
      }
      spec.customerIds = input.customerIds;
    }
    if (input.participants) spec.participants = await this.participants(tx, ctx, base, input);

    if (input.ownerId && input.ownerId !== base.ownerId) {
      const owner = await tx.member.findFirst({
        where: { id: input.ownerId, status: 'active' },
        select: { id: true },
      });
      if (!owner) throw invalid('ownerId', 'not_found');
      spec.ownerId = input.ownerId;
      spec.assignedBy = input.ownerId === ctx.memberId ? null : ctx.memberId;
    }
    if (spec.customerIds.length === 0) {
      // Sin cliente es una tarea personal (D34).
      const personal =
        spec.type === 'task' && spec.ownerId === ctx.memberId && spec.participants.length === 0;
      if (!personal) throw invalid('customerIds', 'required');
    }
    const primary = spec.customerIds[0];
    spec.teamId = primary
      ? ((await tx.party.findFirst({ where: { id: primary }, select: { teamId: true } }))?.teamId ??
        null)
      : null;
    return spec;
  }

  private async participants(
    tx: Tx,
    ctx: AccessContext,
    base: Spec,
    { participants = [] }: Input,
  ): Promise<ParticipantInput[]> {
    const unique = [...new Map(participants.map((p) => [participantKey(p), p])).values()];
    const current = new Set(base.participants.map(participantKey));
    const added = unique.filter((p) => !current.has(participantKey(p)));
    const memberIds = added.flatMap((p) => (p.memberId ? [p.memberId] : []));
    const members = await tx.member.count({ where: { id: { in: memberIds }, status: 'active' } });
    const people = await this.parties.refs(
      tx,
      ctx,
      added.map((p) => p.personId),
    );
    const ok = added.every((p) => {
      if (!p.personId) return true;
      const ref = people.get(p.personId);
      return ref && !ref.restricted && ref.kind === 'person' && ref.id === p.personId;
    });
    if (members !== memberIds.length || !ok) throw invalid('participants', 'not_found');
    return unique;
  }

  async assertListValue(tx: Tx, listKey: ListKey, id: string, path: string): Promise<void> {
    const value = await tx.listValue.findFirst({
      where: { id, listKey, isActive: true },
      select: { id: true },
    });
    if (!value) throw invalid(path, 'not_found');
  }

  async assertOutcome(tx: Tx, type: ActivityType, outcomeId: string): Promise<void> {
    if (type !== 'call' && type !== 'meeting') throw invalid('outcomeId', 'invalid');
    const list = type === 'call' ? 'call_outcome' : 'meeting_outcome';
    await this.assertListValue(tx, list, outcomeId, 'outcomeId');
  }

  /** Contenido actual de una actividad guardada. */
  async specOf(tx: Tx, a: Activity): Promise<Spec> {
    const links = await tx.activityLink.findMany({
      where: { activityId: a.id },
      orderBy: [{ isPrimary: 'desc' }, { id: 'asc' }],
    });
    const participants = await tx.activityParticipant.findMany({ where: { activityId: a.id } });
    const reminders = await tx.reminder.findMany({
      where: { activityId: a.id, memberId: a.ownerId },
      orderBy: { minutesBefore: 'asc' },
    });
    return {
      type: a.type,
      subject: a.subject,
      description: a.description,
      categoryId: a.categoryId,
      priority: a.priority,
      direction: a.direction,
      location: a.location,
      ownerId: a.ownerId,
      assignedBy: a.assignedBy,
      teamId: a.teamId,
      allDay: a.allDay,
      timezone: a.timezone,
      durationMinutes: a.durationMinutes,
      customerIds: links.map((l) => l.partyId),
      participants: participants.map((p) =>
        p.memberId
          ? { memberId: p.memberId }
          : p.personId
            ? { personId: p.personId }
            : { email: p.email as string },
      ),
      reminders: reminders.map((r) => r.minutesBefore),
    };
  }

  /** Columnas que se guardan a partir del contenido y las fechas. */
  columns(spec: Spec, times: Times) {
    return {
      type: spec.type,
      subject: spec.subject,
      description: json(spec.description),
      categoryId: spec.categoryId,
      priority: spec.priority,
      direction: spec.direction,
      location: spec.location,
      ownerId: spec.ownerId,
      assignedBy: spec.assignedBy,
      teamId: spec.teamId,
      allDay: spec.allDay,
      timezone: spec.timezone,
      durationMinutes: spec.durationMinutes,
      ...times,
    };
  }

  /** Crea la actividad con sus vínculos, participantes y recordatorios. */
  async insert(
    tx: Tx,
    spec: Spec,
    times: Times,
    extra: Partial<Prisma.ActivityUncheckedCreateInput> & { createdBy: string | null },
  ): Promise<Activity> {
    const now = this.clock.now();
    const activity = await tx.activity.create({
      data: {
        ...this.columns(spec, times),
        id: newId(),
        organizationId: currentOrganizationId(),
        originalDueAt: times.dueAt,
        // Quien la carga ya vencida lo sabe: no se le avisa.
        overdueNotifiedAt: times.dueAt && times.dueAt < now ? now : null,
        createdAt: now,
        updatedBy: extra.createdBy,
        ...extra,
      },
    });
    await this.setLinks(tx, activity.id, spec.customerIds);
    await this.setParticipants(tx, activity.id, spec.participants);
    await this.setReminders(tx, activity, spec.reminders);
    return activity;
  }

  async setLinks(tx: Tx, activityId: string, customerIds: string[]): Promise<void> {
    await tx.activityLink.deleteMany({ where: { activityId } });
    if (customerIds.length === 0) return;
    const organizationId = currentOrganizationId();
    await tx.activityLink.createMany({
      data: customerIds.map((partyId, i) => ({
        id: newId(),
        organizationId,
        activityId,
        partyId,
        isPrimary: i === 0,
      })),
    });
  }

  async setParticipants(tx: Tx, activityId: string, list: ParticipantInput[]): Promise<void> {
    await tx.activityParticipant.deleteMany({ where: { activityId } });
    if (list.length === 0) return;
    const organizationId = currentOrganizationId();
    await tx.activityParticipant.createMany({
      data: list.map((p) => ({
        id: newId(),
        organizationId,
        activityId,
        memberId: p.memberId ?? null,
        personId: p.personId ?? null,
        email: p.email ?? null,
      })),
    });
  }

  /**
   * Recordatorios del responsable. Uno ya enviado para el mismo momento no se repite; los que
   * quedaron en el pasado se conservan sin enviar.
   */
  async setReminders(tx: Tx, a: Activity, minutes: number[]): Promise<void> {
    const before = await tx.reminder.findMany({ where: { activityId: a.id } });
    await tx.reminder.deleteMany({ where: { activityId: a.id } });
    const now = this.clock.now();
    const organizationId = currentOrganizationId();
    const data = minutes.flatMap((minutesBefore) => {
      const remindAt = reminderTime(a, minutesBefore);
      if (!remindAt) return [];
      const sent = before.find(
        (r) =>
          r.status === 'sent' &&
          r.memberId === a.ownerId &&
          r.remindAt.getTime() === remindAt.getTime(),
      );
      const pending = a.status === 'planned' && remindAt > now;
      return [
        {
          id: newId(),
          organizationId,
          activityId: a.id,
          memberId: a.ownerId,
          minutesBefore,
          remindAt,
          status: sent
            ? ('sent' as const)
            : pending
              ? ('pending' as const)
              : ('cancelled' as const),
          sentAt: sent?.sentAt ?? null,
        },
      ];
    });
    if (data.length > 0) await tx.reminder.createMany({ data });
  }

  /**
   * Deja al día lo que depende de la actividad: su entrada en la línea de tiempo y las fechas de
   * interacción de los registros vinculados (`touched` suma los que dejaron de estarlo).
   */
  async sync(tx: Tx, a: Activity, touched: string[] = []): Promise<void> {
    const links = await tx.activityLink.findMany({
      where: { activityId: a.id },
      select: { partyId: true },
    });
    const partyIds = links.map((l) => l.partyId);
    await this.timeline.remove(tx, 'activity', a.id);
    if (a.status === 'completed' && !a.deletedAt && partyIds.length > 0) {
      await this.timeline.add(tx, {
        type: a.originalDueAt ? 'activity_completed' : 'activity_logged',
        partyIds,
        source: { type: 'activity', id: a.id },
        occurredAt: a.completedAt as Date,
        memberId: a.completedBy,
      });
    }
    await refreshInteractionDates(tx, [...partyIds, ...touched]);
  }
}
