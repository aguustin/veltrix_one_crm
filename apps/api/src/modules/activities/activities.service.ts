import { Inject, Injectable } from '@nestjs/common';
import {
  DomainEventType,
  ErrorCode,
  type ActivityDto,
  type CreateActivity,
  type SeriesScope,
  type SetActivityStatus,
  type UpdateActivity,
} from '@crm/contracts';
import type { Activity, Prisma } from '@crm/db';
import { addDays, daysBetween, localDate, localTime, zonedTime, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { requestContext } from '../../core/context/request-context';
import { currentOrganizationId, onCommit, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { Outbox } from '../../core/outbox/outbox';
import { Realtime } from '../../core/realtime/realtime';
import type { AccessContext } from '../access/access.service';
import { AuditService, diff } from '../audit/audit.service';
import { PreferencesService } from '../settings/preferences.service';
import { ActivityAccess } from './activity-access';
import { ActivityReader } from './activity-reader';
import { ActivitySeries } from './activity-series';
import { loggedTimes, mainTime, plannedTimes, type Times } from './activity-times';
import { ActivityWriter, invalid, refreshRecordDates, type Spec } from './activity-writer';
import { shiftRule } from './recurrence';

type Fields = Record<string, unknown>;

/** Diferencia de reloj tolerada entre el dispositivo y el servidor. */
const CLOCK_SKEW_MS = 5 * 60 * 1000;
const day = (d: Date) => d.toISOString().slice(0, 10);

/** Alta, edición, cambios de estado y eliminación de actividades. */
@Injectable()
export class ActivitiesService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: ActivityAccess,
    private readonly reader: ActivityReader,
    private readonly writer: ActivityWriter,
    private readonly series: ActivitySeries,
    private readonly preferences: PreferencesService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    private readonly realtime: Realtime,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  get(id: string): Promise<ActivityDto> {
    const ctx = this.access.current();
    return this.tenantDb.run((tx) => this.one(tx, ctx, id));
  }

  create(input: CreateActivity): Promise<ActivityDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => this.one(tx, ctx, await this.createIn(tx, ctx, input)), {
      timeoutMs: 30_000,
    });
  }

  /** Alta dentro de una transacción ajena (importación). */
  async createIn(tx: Tx, ctx: AccessContext, input: CreateActivity): Promise<string> {
    const { type, status, recurrence, at, outcomeId, ...fields } = input;
    if (fields.ownerId && fields.ownerId !== ctx.memberId) this.assertAssign(ctx);
    const spec = await this.writer.resolve(
      tx,
      ctx,
      {
        type,
        subject: input.subject,
        description: null,
        categoryId: null,
        priority: 'normal',
        direction: null,
        location: null,
        ownerId: ctx.memberId,
        assignedBy: null,
        teamId: null,
        allDay: false,
        timezone: (await this.preferences.effective(tx, ctx.memberId)).timezone,
        durationMinutes: null,
        customerIds: [],
        leadIds: [],
        opportunityIds: [],
        participants: [],
        reminders: [],
      },
      fields,
    );
    if (outcomeId) await this.writer.assertOutcome(tx, type, outcomeId);

    let activity: Activity;
    if (status === 'completed') {
      if (recurrence) throw invalid('recurrence', 'invalid');
      const when = this.past(at ? new Date(at) : this.clock.now(), 'at');
      activity = await this.writer.insert(
        tx,
        { ...spec, allDay: false, reminders: [] },
        loggedTimes(when, spec.durationMinutes),
        {
          createdBy: ctx.memberId,
          status,
          completedAt: when,
          completedBy: ctx.memberId,
          outcomeId: outcomeId ?? null,
        },
      );
    } else {
      const times = plannedTimes({ ...spec, at: at ? new Date(at) : null });
      activity = await this.writer.insert(tx, spec, times, { createdBy: ctx.memberId });
      if (recurrence) {
        await this.series.start(tx, activity, spec, recurrence, ctx.memberId);
      }
    }
    await this.writer.sync(tx, activity);
    await this.record(tx, 'created', activity, diff<Fields>({}, this.auditable(spec, at)));
    await this.emit(tx, DomainEventType.activityCreated, activity, {
      type,
      status,
      participants: spec.participants.flatMap((p) => p.memberId ?? []),
    });
    if (spec.ownerId !== ctx.memberId) await this.assigned(tx, activity, null);
    return activity.id;
  }

  update(id: string, { version, ...input }: UpdateActivity): Promise<ActivityDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(
      async (tx) => {
        await this.updateIn(tx, ctx, id, input, version);
        return this.one(tx, ctx, id);
      },
      { timeoutMs: 30_000 },
    );
  }

  /** Dentro de una transacción ajena (importación). Sin `version`, se aplica sobre la actual. */
  async updateIn(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    input: Omit<UpdateActivity, 'version'>,
    version?: number,
  ): Promise<void> {
    const { scope, recurrence, at, outcomeId, ...fields } = input;
    const before = await this.access.load(tx, ctx, id, 'activities.edit');
    if (version !== undefined && before.version !== version) {
      throw new AppError(ErrorCode.versionConflict);
    }
    if (fields.ownerId && fields.ownerId !== before.ownerId) {
      await this.access.load(tx, ctx, id, 'activities.assign');
    }
    const current = await this.writer.specOf(tx, before);
    const spec = await this.writer.resolve(tx, ctx, current, fields);
    if (outcomeId && outcomeId !== before.outcomeId) {
      await this.writer.assertOutcome(tx, before.type, outcomeId);
    }

    const previousAt = this.shownTime(before);
    const nextAt = at === undefined ? previousAt : at ? new Date(at) : null;
    const inSeries = before.recurrenceId !== null && scope !== 'this';
    const becomesSeries = before.recurrenceId === null && Boolean(recurrence);
    if ((inSeries || becomesSeries) && before.status !== 'planned') {
      throw invalid('scope', 'not_planned');
    }

    if (inSeries) {
      await this.updateSeries(tx, ctx, before, spec, nextAt, scope, recurrence);
    } else {
      await this.updateOne(tx, ctx, before, spec, nextAt, outcomeId);
      if (becomesSeries && recurrence) {
        const saved = await tx.activity.findFirstOrThrow({ where: { id } });
        await this.series.start(tx, saved, spec, recurrence, ctx.memberId);
      }
    }
    const after = await tx.activity.findFirstOrThrow({ where: { id } });
    await this.writer.sync(tx, after, current);

    const changes = diff<Fields>(this.auditable(current, previousAt), this.auditable(spec, nextAt));
    if (Object.keys(changes).length > 0 || inSeries || becomesSeries) {
      await this.record(tx, 'updated', after, changes, inSeries ? { scope } : {});
    }
    const known = new Set(current.participants.map((p) => p.memberId));
    await this.emit(tx, DomainEventType.activityUpdated, after, {
      fields: Object.keys(changes),
      participants: spec.participants.flatMap((p) =>
        p.memberId && !known.has(p.memberId) ? p.memberId : [],
      ),
    });
    if (after.ownerId !== before.ownerId) await this.assigned(tx, after, before.ownerId);
  }

  setStatus(id: string, input: SetActivityStatus): Promise<ActivityDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const before = await this.access.load(tx, ctx, id, 'activities.edit');
      if (input.version && before.version !== input.version) {
        throw new AppError(ErrorCode.versionConflict);
      }
      const { status } = input;
      if (status === before.status) return this.one(tx, ctx, id);
      // Lo que se registró ya ocurrido nunca tuvo fecha: no puede volver a estar pendiente.
      if (status === 'planned' && before.type !== 'task' && !before.dueAt) {
        throw new AppError(ErrorCode.conflict, undefined, [{ path: 'status', code: 'logged' }]);
      }
      const done = status === 'completed';
      if (done && input.outcomeId) {
        await this.writer.assertOutcome(tx, before.type, input.outcomeId);
      }
      const completedAt = done
        ? this.past(input.completedAt ? new Date(input.completedAt) : this.clock.now(), 'at')
        : null;
      const after = await tx.activity.update({
        where: { id },
        data: {
          status,
          completedAt,
          completedBy: done ? ctx.memberId : null,
          outcomeId: done ? (input.outcomeId ?? null) : null,
          ...(done && input.durationMinutes !== undefined
            ? { durationMinutes: input.durationMinutes }
            : {}),
          ...(done && input.description
            ? { description: input.description as unknown as Prisma.InputJsonObject }
            : {}),
          updatedBy: ctx.memberId,
          version: { increment: 1 },
        },
      });
      const { reminders } = await this.writer.specOf(tx, after);
      await this.writer.setReminders(tx, after, reminders);
      await this.writer.sync(tx, after);
      const action = done ? 'completed' : status === 'cancelled' ? 'cancelled' : 'reopened';
      await this.record(tx, action, after, diff<Fields>(before, { status }));
      const event = {
        completed: DomainEventType.activityCompleted,
        cancelled: DomainEventType.activityCancelled,
        reopened: DomainEventType.activityReopened,
      }[action];
      await this.emit(tx, event, after, { type: after.type });
      return this.one(tx, ctx, id);
    });
  }

  delete(id: string, scope: SeriesScope): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run((tx) => this.trash(tx, ctx, id, scope), { timeoutMs: 30_000 });
  }

  async trash(tx: Tx, ctx: AccessContext, id: string, scope: SeriesScope = 'this'): Promise<void> {
    const before = await this.access.load(tx, ctx, id);
    if (!this.access.canDelete(ctx, before)) throw new AppError(ErrorCode.forbidden);
    const now = this.clock.now();
    let rows: Activity[] = [];
    if (scope !== 'this' && before.recurrenceId && before.recurrenceDate) {
      const pivot = scope === 'all' ? '0001-01-01' : day(before.recurrenceDate);
      rows = await this.series.end(tx, before.recurrenceId, pivot, ctx.memberId, now);
    }
    if (!rows.some((a) => a.id === id)) {
      await tx.activity.update({
        where: { id },
        data: { deletedAt: now, deletedBy: ctx.memberId },
      });
      rows.push(before);
    }
    await this.afterVisibility(tx, rows);
    await this.record(tx, 'deleted', before, {}, scope === 'this' ? {} : { scope });
    await this.emit(tx, DomainEventType.activityDeleted, before, { count: rows.length });
  }

  /** Deshace una eliminación propia, o cualquiera para quien puede eliminar. */
  restore(id: string): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run(
      async (tx) => {
        const before = await this.access.load(tx, ctx, id, undefined, { deleted: true });
        if (before.deletedBy !== ctx.memberId && !this.access.canDelete(ctx, before)) {
          throw new AppError(ErrorCode.forbidden);
        }
        const rows = before.recurrenceId
          ? await this.series.reopen(tx, before.recurrenceId, before.deletedAt as Date)
          : [];
        if (!rows.some((a) => a.id === id)) {
          await tx.activity.update({ where: { id }, data: { deletedAt: null, deletedBy: null } });
          rows.push(before);
        }
        await this.afterVisibility(tx, rows);
        await this.record(tx, 'restored', before, {});
        await this.emit(tx, DomainEventType.activityRestored, before, { count: rows.length });
      },
      { timeoutMs: 30_000 },
    );
  }

  // ── Edición ──────────────────────────────────────────────────
  private async updateOne(
    tx: Tx,
    ctx: AccessContext,
    before: Activity,
    spec: Spec,
    at: Date | null,
    outcomeId: string | null | undefined,
  ): Promise<void> {
    const logged = before.status === 'completed' && !before.dueAt && before.type !== 'task';
    let times: Times;
    if (logged) {
      times = loggedTimes(this.past(at as Date, 'at'), spec.durationMinutes);
    } else if (before.status === 'completed') {
      // De una completada se corrige cuándo ocurrió; su vencimiento queda como estaba.
      times = { dueAt: before.dueAt, startAt: before.startAt, endAt: before.endAt };
    } else {
      times = plannedTimes({ ...spec, at });
    }
    const now = this.clock.now();
    const moved = times.dueAt?.getTime() !== before.dueAt?.getTime();
    const saved = await tx.activity.update({
      where: { id: before.id },
      data: {
        ...this.writer.columns(spec, times),
        outcomeId,
        ...(before.status === 'completed' && at
          ? { completedAt: this.past(at, 'at') }
          : {
              // El primer vencimiento asignado no cambia al reprogramar.
              originalDueAt: before.originalDueAt ?? times.dueAt,
            }),
        // Reprogramar vuelve a habilitar el aviso de vencimiento.
        ...(moved ? { overdueNotifiedAt: times.dueAt && times.dueAt < now ? now : null } : {}),
        isRecurrenceException: before.recurrenceId !== null,
        updatedBy: ctx.memberId,
        version: { increment: 1 },
      },
    });
    await this.writer.setLinks(tx, saved.id, spec);
    await this.writer.setParticipants(tx, saved.id, spec.participants);
    await this.writer.setReminders(tx, saved, spec.reminders);
  }

  private async updateSeries(
    tx: Tx,
    ctx: AccessContext,
    before: Activity,
    spec: Spec,
    at: Date | null,
    scope: SeriesScope,
    recurrence: UpdateActivity['recurrence'],
  ): Promise<void> {
    if (!at) throw invalid('at', 'required');
    const recurrenceId = before.recurrenceId as string;
    const own = day(before.recurrenceDate as Date);
    const first = await this.series.firstPending(tx, recurrenceId);
    const pivot = scope === 'all' && first && first < own ? first : own;
    // Mover una ocurrencia corre toda la serie los mismos días.
    const shift = daysBetween(own, localDate(at, spec.timezone));
    const start = zonedTime(addDays(pivot, shift), localTime(at, spec.timezone), spec.timezone);
    const rule =
      recurrence === undefined
        ? shiftRule(await this.series.remaining(tx, recurrenceId, pivot), shift)
        : recurrence;
    if (rule === null) {
      // Termina en la que se edita: se guardan sus cambios y se quitan las demás.
      await this.updateOne(tx, ctx, before, spec, at, undefined);
    }
    await this.series.change(tx, before, pivot, spec, start, rule, ctx.memberId);
  }

  /** Fecha que ve quien edita: cuándo ocurrió o para cuándo está programada. */
  private shownTime(a: Activity): Date | null {
    return a.status === 'completed' ? a.completedAt : mainTime(a);
  }

  private past(at: Date, path: string): Date {
    if (at.getTime() > this.clock.now().getTime() + CLOCK_SKEW_MS) throw invalid(path, 'in_future');
    return at;
  }

  private assertAssign(ctx: AccessContext): void {
    if (!this.access.has(ctx, 'activities.assign')) throw new AppError(ErrorCode.forbidden);
  }

  // ── Efectos ──────────────────────────────────────────────────
  private async one(tx: Tx, ctx: AccessContext, id: string): Promise<ActivityDto> {
    const dto = (await this.reader.byIds(tx, ctx, [id])).get(id);
    if (!dto) throw new AppError(ErrorCode.notFound);
    return dto;
  }

  private async afterVisibility(tx: Tx, rows: Activity[]): Promise<void> {
    const ids = rows.map((a) => a.id);
    const current = await tx.activity.findMany({ where: { id: { in: ids } } });
    const completed = current.filter((a) => a.status === 'completed');
    for (const a of completed) await this.writer.sync(tx, a);
    const links = await tx.activityLink.findMany({
      where: { activityId: { in: ids } },
      select: { partyId: true, leadId: true, opportunityId: true },
    });
    await refreshRecordDates(tx, links);
  }

  private async assigned(tx: Tx, a: Activity, from: string | null): Promise<void> {
    await this.outbox.record(tx, {
      eventType: DomainEventType.activityAssigned,
      entityType: 'activity',
      entityId: a.id,
      payload: { from, to: a.ownerId },
    });
    await this.audit.record(tx, {
      category: 'assignment',
      action: 'activity.assigned',
      entityType: 'activity',
      entityId: a.id,
      changes: { ownerId: { from, to: a.ownerId } },
    });
    if (from) this.signal(from);
  }

  private async emit(
    tx: Tx,
    eventType: DomainEventType,
    a: Activity,
    payload: Prisma.InputJsonObject,
  ): Promise<void> {
    await this.outbox.record(tx, { eventType, entityType: 'activity', entityId: a.id, payload });
    this.signal(a.ownerId);
  }

  /** Avisa al responsable que su agenda cambió, si el cambio lo hizo otra persona. */
  private signal(memberId: string): void {
    // Por el contexto del request: un job (automatizaciones, E11) no tiene AccessContext propio.
    if (memberId === requestContext.get()?.memberId) return;
    const organizationId = currentOrganizationId();
    onCommit(() => this.realtime.publish({ organizationId, memberId, signal: 'activities' }));
  }

  /** Lo que se audita: de la descripción, sólo que cambió. */
  private auditable(spec: Spec, at: string | Date | null | undefined): Fields {
    const { description, teamId: _team, assignedBy: _assigned, ...fields } = spec;
    return {
      ...fields,
      at: at ? new Date(at).toISOString() : null,
      descriptionLength: description ? JSON.stringify(description).length : null,
    };
  }

  private record(
    tx: Tx,
    action: string,
    a: Activity,
    changes: Prisma.InputJsonObject,
    context: Prisma.InputJsonObject = {},
  ): Promise<void> {
    return this.audit.record(tx, {
      category: 'data',
      action: `activity.${action}`,
      entityType: 'activity',
      entityId: a.id,
      ...(Object.keys(changes).length > 0 ? { changes } : {}),
      context: { subject: a.subject, ...context },
    });
  }
}
