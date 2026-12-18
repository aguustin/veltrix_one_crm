import { Inject, Injectable } from '@nestjs/common';
import { RECURRENCE_WINDOW_DAYS, type Recurrence } from '@crm/contracts';
import type { Activity, ActivityRecurrence, Prisma } from '@crm/db';
import { addDays, localDate, localTime, newId, zonedTime, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { refreshInteractionDates } from '../customers/interaction-dates';
import { refreshLeadDates } from '../leads/lead-dates';
import { refreshOpportunityDates } from '../sales/opportunity-dates';
import { mainTime, plannedTimes } from './activity-times';
import { ActivityWriter, invalid, refreshRecordDates, type Spec } from './activity-writer';
import { continuesFrom, fromRRule, occurrences, toRRule, type SeriesRule } from './recurrence';

const day = (d: Date) => d.toISOString().slice(0, 10);
const dateColumn = (d: string) => new Date(`${d}T00:00:00Z`);

/** Contenido de cada repetición y su hora local. */
interface Template extends Spec {
  time: string;
}

/**
 * Series de repeticiones. Cada ocurrencia es una actividad normal, creada por adelantado dentro de
 * una ventana de 90 días que avanza todos los días.
 */
@Injectable()
export class ActivitySeries {
  constructor(
    private readonly writer: ActivityWriter,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Convierte una actividad programada en la primera de una serie. */
  async start(
    tx: Tx,
    first: Activity,
    spec: Spec,
    recurrence: Recurrence,
    createdBy: string | null,
  ): Promise<void> {
    const at = mainTime(first);
    if (!at) throw invalid('at', 'required');
    const series = await this.create(tx, spec, at, recurrence, createdBy);
    await tx.activity.update({
      where: { id: first.id },
      data: { recurrenceId: series.id, recurrenceDate: dateColumn(localDate(at, spec.timezone)) },
    });
    await this.reconcile(tx, series, [first], first.id, createdBy);
  }

  /**
   * Aplica un cambio a las ocurrencias pendientes desde `pivot`. Las completadas o canceladas no se
   * tocan; lo que se hubiera cambiado a mano en una ocurrencia futura se reemplaza.
   */
  async change(
    tx: Tx,
    edited: Activity,
    pivot: string,
    spec: Spec,
    at: Date,
    recurrence: Recurrence | null,
    actor: string | null,
  ): Promise<void> {
    const recurrenceId = edited.recurrenceId as string;
    const affected = await this.pending(tx, recurrenceId, pivot);
    const others = affected.filter((a) => a.id !== edited.id);
    await this.cut(tx, recurrenceId, pivot);

    if (!recurrence) {
      // Deja de repetirse: queda sólo la que se está editando.
      await this.remove(tx, others);
      await tx.activity.update({
        where: { id: edited.id },
        data: { recurrenceId: null, recurrenceDate: null, isRecurrenceException: false },
      });
      return;
    }
    const series = await this.create(tx, spec, at, recurrence, actor);
    await this.reconcile(tx, series, affected, edited.id, actor);
  }

  /** Quita las ocurrencias pendientes desde `pivot` y termina la serie. */
  async end(
    tx: Tx,
    recurrenceId: string,
    pivot: string,
    actor: string,
    now: Date,
  ): Promise<Activity[]> {
    const affected = await this.pending(tx, recurrenceId, pivot);
    const ids = affected.map((a) => a.id);
    await tx.activity.updateMany({
      where: { id: { in: ids } },
      data: { deletedAt: now, deletedBy: actor },
    });
    await tx.activityRecurrence.update({ where: { id: recurrenceId }, data: { endedAt: now } });
    return affected;
  }

  /** Deshace `end`: vuelven las que se eliminaron en el mismo momento. */
  async reopen(tx: Tx, recurrenceId: string, deletedAt: Date): Promise<Activity[]> {
    const series = await tx.activityRecurrence.findFirst({
      where: { id: recurrenceId, endedAt: deletedAt },
    });
    if (!series) return [];
    await tx.activityRecurrence.update({ where: { id: recurrenceId }, data: { endedAt: null } });
    const rows = await tx.activity.findMany({ where: { recurrenceId, deletedAt } });
    await tx.activity.updateMany({
      where: { recurrenceId, deletedAt },
      data: { deletedAt: null, deletedBy: null },
    });
    return rows;
  }

  /** Fecha de la primera ocurrencia pendiente: desde ahí se aplica un cambio a "todas". */
  async firstPending(tx: Tx, recurrenceId: string): Promise<string | null> {
    const [first] = await this.pending(tx, recurrenceId, '0001-01-01', 1);
    return first?.recurrenceDate ? day(first.recurrenceDate) : null;
  }

  /** Repetición vigente a partir de `pivot`: si termina tras N veces, las que faltan. */
  async remaining(tx: Tx, recurrenceId: string, pivot: string): Promise<Recurrence> {
    const series = await tx.activityRecurrence.findFirstOrThrow({ where: { id: recurrenceId } });
    const rule = this.rule(series);
    const past = rule.count ? occurrences(rule, rule.start, addDays(pivot, -1)).length : 0;
    return { ...fromRRule(series), count: rule.count ? Math.max(1, rule.count - past) : null };
  }

  /** Tarea diaria: crea las ocurrencias que entraron en la ventana. */
  async extend(tx: Tx): Promise<{ series: number; created: number }> {
    const horizon = this.horizon();
    const rows = await tx.activityRecurrence.findMany({
      where: { endedAt: null, generatedUntil: { lt: dateColumn(horizon) } },
      orderBy: { id: 'asc' },
      take: 200,
    });
    let created = 0;
    for (const series of rows) created += await this.extendOne(tx, series, horizon);
    return { series: rows.length, created };
  }

  // ── Internos ─────────────────────────────────────────────────
  private async extendOne(tx: Tx, series: ActivityRecurrence, horizon: string): Promise<number> {
    const template = series.template as unknown as Template;
    const owner = await tx.member.findFirst({
      where: { id: template.ownerId, status: 'active' },
      select: { id: true },
    });
    const customerIds = await this.currentCustomers(tx, template.customerIds);
    const leadIds = await this.currentLeads(tx, template.leadIds ?? []);
    const opportunityIds = await this.currentOpportunities(tx, template.opportunityIds ?? []);
    const stop = { where: { id: series.id }, data: { endedAt: this.clock.now() } };
    const hadRecords =
      template.customerIds.length +
        (template.leadIds ?? []).length +
        (template.opportunityIds ?? []).length >
      0;
    const current = customerIds.length + leadIds.length + opportunityIds.length;
    if (!owner || (hadRecords && current === 0)) {
      // Sin responsable o sin ningún cliente vigente ya no tiene sentido seguir.
      await tx.activityRecurrence.update(stop);
      return 0;
    }
    const from = addDays(day(series.generatedUntil), 1);
    const dates = occurrences(this.rule(series), from, horizon);
    const spec = { ...template, customerIds, leadIds, opportunityIds };
    for (const date of dates) await this.insertAt(tx, series, spec, date, series.createdBy);
    await refreshInteractionDates(tx, customerIds);
    await refreshLeadDates(tx, leadIds);
    await refreshOpportunityDates(tx, opportunityIds);
    await tx.activityRecurrence.update({
      where: { id: series.id },
      data: {
        generatedUntil: dateColumn(horizon),
        ...(continuesFrom(this.rule(series), addDays(horizon, 1)) ? {} : stop.data),
      },
    });
    return dates.length;
  }

  /** Los clientes pueden haberse fusionado o eliminado desde que se creó la serie. */
  private async currentCustomers(tx: Tx, ids: string[]): Promise<string[]> {
    const rows = await tx.party.findMany({
      where: { id: { in: ids } },
      select: { id: true, deletedAt: true, mergedIntoId: true, mergedInto: true },
    });
    const current = ids.flatMap((id) => {
      const row = rows.find((r) => r.id === id);
      const target = row?.mergedInto ?? row;
      return target && !target.deletedAt ? [target.id] : [];
    });
    return [...new Set(current)];
  }

  /** Los leads de la plantilla que siguen vigentes. */
  private async currentLeads(tx: Tx, ids: string[]): Promise<string[]> {
    if (ids.length === 0) return [];
    const rows = await tx.lead.findMany({
      where: { id: { in: ids }, deletedAt: null },
      select: { id: true },
    });
    return ids.filter((id) => rows.some((r) => r.id === id));
  }

  /** Las oportunidades de la plantilla que siguen vigentes. */
  private async currentOpportunities(tx: Tx, ids: string[]): Promise<string[]> {
    if (ids.length === 0) return [];
    const rows = await tx.opportunity.findMany({
      where: { id: { in: ids }, deletedAt: null },
      select: { id: true },
    });
    return ids.filter((id) => rows.some((r) => r.id === id));
  }

  private async create(
    tx: Tx,
    spec: Spec,
    at: Date,
    recurrence: Recurrence,
    createdBy: string | null,
  ): Promise<ActivityRecurrence> {
    const start = localDate(at, spec.timezone);
    if (recurrence.until && recurrence.until < start) {
      throw invalid('recurrence.until', 'before_start');
    }
    const template: Template = { ...spec, time: localTime(at, spec.timezone) };
    return tx.activityRecurrence.create({
      data: {
        id: newId(),
        organizationId: currentOrganizationId(),
        rrule: toRRule(recurrence, start),
        dtstart: at,
        until: recurrence.until ? dateColumn(recurrence.until) : null,
        count: recurrence.count ?? null,
        timezone: spec.timezone,
        template: template as unknown as Prisma.InputJsonObject,
        generatedUntil: dateColumn(this.horizon(start)),
        createdBy,
      },
    });
  }

  /**
   * Hace que las ocurrencias pendientes coincidan con la serie. Reutiliza las que ya existen, en
   * orden, para que conserven su identidad (enlaces y avisos); sobra o falta lo que corresponda.
   */
  private async reconcile(
    tx: Tx,
    series: ActivityRecurrence,
    existing: Activity[],
    editedId: string,
    actor: string | null,
  ): Promise<void> {
    const spec = series.template as unknown as Template;
    const dates = occurrences(
      this.rule(series),
      localDate(series.dtstart, series.timezone),
      day(series.generatedUntil),
    );
    const kept = existing.slice(0, dates.length);
    let removed = existing.slice(dates.length);
    const edited = removed.find((a) => a.id === editedId);
    if (edited && kept.length > 0) {
      const last = kept.pop() as Activity;
      kept.push(edited);
      removed = [last, ...removed.filter((a) => a.id !== editedId)];
    }
    await this.remove(tx, removed);
    for (const [i, date] of dates.entries()) {
      const current = kept[i];
      if (!current) {
        await this.insertAt(tx, series, spec, date, actor);
        continue;
      }
      const times = this.timesAt(series, spec, date);
      const now = this.clock.now();
      const saved = await tx.activity.update({
        where: { id: current.id },
        data: {
          ...this.writer.columns(spec, times),
          recurrenceId: series.id,
          recurrenceDate: dateColumn(date),
          isRecurrenceException: false,
          overdueNotifiedAt: times.dueAt && times.dueAt < now ? now : null,
          updatedBy: actor,
          version: { increment: 1 },
        },
      });
      await this.writer.setLinks(tx, saved.id, spec);
      await this.writer.setParticipants(tx, saved.id, spec.participants);
      await this.writer.setReminders(tx, saved, spec.reminders);
    }
    await refreshInteractionDates(tx, spec.customerIds);
    await refreshLeadDates(tx, spec.leadIds ?? []);
    await refreshOpportunityDates(tx, spec.opportunityIds ?? []);
  }

  private insertAt(
    tx: Tx,
    series: ActivityRecurrence,
    spec: Template,
    date: string,
    createdBy: string | null,
  ): Promise<Activity> {
    return this.writer.insert(tx, spec, this.timesAt(series, spec, date), {
      createdBy,
      recurrenceId: series.id,
      recurrenceDate: dateColumn(date),
    });
  }

  private timesAt(series: ActivityRecurrence, spec: Template, date: string) {
    return plannedTimes({ ...spec, at: zonedTime(date, spec.time, series.timezone) });
  }

  private pending(tx: Tx, recurrenceId: string, from: string, take?: number): Promise<Activity[]> {
    return tx.activity.findMany({
      where: {
        recurrenceId,
        status: 'planned',
        deletedAt: null,
        recurrenceDate: { gte: dateColumn(from) },
      },
      orderBy: { recurrenceDate: 'asc' },
      take,
    });
  }

  /** La serie anterior no genera más allá de `pivot`: la continúa otra. */
  private async cut(tx: Tx, recurrenceId: string, pivot: string): Promise<void> {
    await tx.activityRecurrence.update({
      where: { id: recurrenceId },
      data: { until: dateColumn(addDays(pivot, -1)), count: null, endedAt: this.clock.now() },
    });
  }

  private async remove(tx: Tx, rows: Activity[]): Promise<void> {
    if (rows.length === 0) return;
    const ids = rows.map((a) => a.id);
    const links = await tx.activityLink.findMany({ where: { activityId: { in: ids } } });
    await tx.activity.deleteMany({ where: { id: { in: ids } } });
    await refreshRecordDates(tx, links);
  }

  private rule(series: ActivityRecurrence): SeriesRule {
    return {
      rrule: series.rrule,
      start: localDate(series.dtstart, series.timezone),
      until: series.until ? day(series.until) : null,
      count: series.count,
    };
  }

  /** Último día con ocurrencias creadas: 90 días desde hoy o, si empieza más tarde, la primera. */
  private horizon(start?: string): string {
    const window = addDays(day(this.clock.now()), RECURRENCE_WINDOW_DAYS);
    return start && start > window ? start : window;
  }
}
