import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { DomainEventType } from '@crm/contracts';
import { Prisma } from '@crm/db';
import type { Clock } from '@crm/shared';
import type { Job } from 'bullmq';
import { CLOCK } from '../../core/clock/clock';
import { requestContext } from '../../core/context/request-context';
import type { Tx } from '../../core/db/prisma.service';
import { SystemDb } from '../../core/db/system-db';
import { TenantDb } from '../../core/db/tenant-db';
import { ConsumerRegistry } from '../../core/outbox/consumer-registry';
import { JobRegistry } from '../../core/queue/job-registry';
import { QueueService } from '../../core/queue/queue.service';
import { QueueName } from '../../core/queue/queues';
import { Scheduler } from '../../core/queue/scheduler';
import { PartyAccess } from '../customers/party-access';
import { Notifier } from '../notifications/notifier';
import { HealthService } from './health.service';
import { ServiceAccess } from './service-access';
import { addDays, day, dayDate, monthsBetween, termAmount, termEnd } from './service-terms';
import { ServiceWriter } from './service-writer';
import { ServicesService } from './services.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const DAILY_JOB = 'lifecycle.daily';
const DAILY_ORG_JOB = 'lifecycle.daily-org';
const BATCH = 200;
/** Una renovación automática atrasada se pone al día de a un período por vuelta. */
const MAX_CATCH_UP = 24;

interface OrgJob {
  organizationId: string;
}

/**
 * Tareas del ciclo de vida: a diario, estados de los servicios, renovaciones automáticas, avisos de
 * vencimiento y salud de todos los clientes; por eventos, la salud de los clientes afectados.
 */
@Injectable()
export class LifecycleJobs implements OnModuleInit {
  private readonly logger = new Logger(LifecycleJobs.name);

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly systemDb: SystemDb,
    private readonly access: ServiceAccess,
    private readonly parties: PartyAccess,
    private readonly writer: ServiceWriter,
    private readonly services: ServicesService,
    private readonly health: HealthService,
    private readonly notifier: Notifier,
    private readonly consumers: ConsumerRegistry,
    private readonly jobs: JobRegistry,
    private readonly queues: QueueService,
    private readonly scheduler: Scheduler,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    this.notifier.registerServices(async (tx, ctx, ids) => {
      if (ctx.permissions['services.view'].scope === 'none') return new Map();
      const rows = await tx.contractedService.findMany({
        where: { AND: [this.access.where(ctx), { id: { in: ids }, deletedAt: null }] },
        select: { id: true, name: true, partyId: true },
      });
      const parties = await this.parties.refs(
        tx,
        ctx,
        rows.map((r) => r.partyId),
      );
      return new Map(
        rows.map((r) => [
          r.id,
          {
            kind: 'service' as const,
            id: r.id,
            name: r.name,
            customer: parties.get(r.partyId) ?? {
              id: r.partyId,
              kind: 'company' as const,
              name: '',
              restricted: true,
            },
          },
        ]),
      );
    });

    // Salud inmediata ante interacciones (cambian `last_interaction_at`) y cambios de ventas.
    this.consumers.register({
      name: 'lifecycle.health',
      eventTypes: [
        DomainEventType.activityCreated,
        DomainEventType.activityUpdated,
        DomainEventType.activityCompleted,
        DomainEventType.activityReopened,
        DomainEventType.activityDeleted,
        DomainEventType.activityRestored,
        DomainEventType.opportunityReopened,
        DomainEventType.opportunityDeleted,
        DomainEventType.opportunityRestored,
        DomainEventType.partyMerged,
        DomainEventType.partyMergeReverted,
        DomainEventType.partyRestored,
        DomainEventType.partyUpdated,
      ],
      handle: async (event, tx) => {
        const ids = await this.affected(tx, event.eventType, event.entityId, event.payload);
        if (ids.length > 0) await this.health.recompute(tx, ids);
      },
    });

    this.scheduler.register({
      id: 'lifecycle-daily',
      queue: QueueName.maintenance,
      jobName: DAILY_JOB,
      everyMs: DAY_MS,
    });
    this.jobs.register(QueueName.maintenance, DAILY_JOB, async () => {
      const orgs = (await this.systemDb.listOrganizations()).filter((o) => o.status === 'active');
      await this.queues.get(QueueName.maintenance).addBulk(
        orgs.map((o) => ({
          name: DAILY_ORG_JOB,
          data: { organizationId: o.id } satisfies OrgJob,
        })),
      );
      return { organizations: orgs.length };
    });
    this.jobs.register(QueueName.maintenance, DAILY_ORG_JOB, (job: Job) => {
      const { organizationId } = job.data as OrgJob;
      return requestContext.run(
        { requestId: `job:${job.id}`, actorType: 'system', organizationId },
        () => this.daily(organizationId),
      );
    });
  }

  /** Clientes cuya salud puede haber cambiado con el evento. */
  private async affected(
    tx: Tx,
    type: string,
    entityId: string,
    payload: Prisma.JsonValue,
  ): Promise<string[]> {
    const p = (payload ?? {}) as Record<string, unknown>;
    if (type.startsWith('activity.')) {
      const links = await tx.activityLink.findMany({
        where: { activityId: entityId, partyId: { not: null } },
        select: { partyId: true },
      });
      return links.map((l) => l.partyId as string);
    }
    if (type.startsWith('opportunity.')) {
      const o = await tx.opportunity.findFirst({
        where: { id: entityId },
        select: { partyId: true },
      });
      return o ? [o.partyId] : [];
    }
    if (type === DomainEventType.partyUpdated) {
      const fields = Array.isArray(p.fields) ? p.fields : [];
      return fields.includes('relationshipStatus') ? [entityId] : [];
    }
    return [entityId, p.survivorId, p.mergedId].filter(
      (id): id is string => typeof id === 'string',
    );
  }

  /** Una organización: cada paso en su propia transacción y por lotes. */
  async daily(organizationId: string): Promise<Record<string, number>> {
    const run = <T>(fn: (tx: Tx) => Promise<T>) =>
      this.tenantDb.run(fn, { organizationId, timeoutMs: 60_000 });
    const today = await run((tx) => this.health.today(tx));
    const result = { statuses: 0, automatic: 0, notices: 0, health: 0, purged: 0 };
    result.purged = await run((tx) => this.services.purgeExpired(tx));

    // 1. Estados (por vencer, vencido).
    for (let after: string | undefined; ;) {
      const ids = await run(async (tx) => {
        const rows = await tx.contractedService.findMany({
          where: {
            deletedAt: null,
            status: { in: ['active', 'expiring', 'expired'] },
            ...(after ? { id: { gt: after } } : {}),
          },
          orderBy: { id: 'asc' },
          select: { id: true },
          take: BATCH,
        });
        for (const r of rows)
          if (await this.writer.refreshStatus(tx, r.id, today)) result.statuses++;
        return rows.map((r) => r.id);
      });
      if (ids.length < BATCH) break;
      after = ids[ids.length - 1];
    }

    // 2. Renovaciones automáticas informativas: al vencer, el CRM registra el período nuevo.
    for (let round = 0; round < MAX_CATCH_UP; round++) {
      const done = await run(async (tx) => {
        const due = await tx.renewal.findMany({
          where: {
            status: 'upcoming',
            dueDate: { lt: dayDate(today) },
            service: {
              deletedAt: null,
              renewalMode: 'automatic_informative',
              status: { notIn: ['cancelled', 'not_renewed'] },
            },
          },
          include: { service: true },
          orderBy: { dueDate: 'asc' },
          take: BATCH,
        });
        for (const r of due) {
          const { service, ...renewal } = r;
          const previous = await tx.serviceTerm.findFirstOrThrow({ where: { id: r.termId } });
          const start = addDays(day(r.dueDate), 1);
          const months =
            service.termMonths ?? monthsBetween(day(previous.startDate), day(r.dueDate));
          await this.writer.renew(tx, null, renewal, service, {
            endDate: termEnd(start, months),
            termMonths: months,
            amount: termAmount(service.recurringAmount, service.recurrence, months),
            recurringAmount: service.recurringAmount,
            currency: service.currency,
            automatic: true,
          });
          await this.notifier.notify(tx, {
            type: 'renewal_auto_renewed',
            titleKey: 'renewal_auto_renewed',
            recipientId: service.ownerId,
            serviceId: service.id,
            params: { endDate: termEnd(start, months) },
            dedupeKey: `renewal_auto:${r.id}`,
          });
        }
        return due.length;
      });
      result.automatic += done;
      if (done < BATCH) break;
    }

    // 3. Avisos de vencimiento: una vez por renovación, N días antes (o ya vencida, sin aviso).
    for (;;) {
      const sent = await run(async (tx) => {
        const due = await tx.$queryRaw<
          { id: string; serviceId: string; ownerId: string; partyId: string; dueDate: Date }[]
        >`
          SELECT r.id, r.contracted_service_id AS "serviceId", r.owner_id AS "ownerId",
                 s.party_id AS "partyId", r.due_date AS "dueDate"
            FROM renewal r JOIN contracted_service s ON s.id = r.contracted_service_id
           WHERE r.status = 'upcoming' AND r.notice_sent_at IS NULL AND s.deleted_at IS NULL
             AND s.status NOT IN ('cancelled', 'not_renewed')
             AND r.due_date <= ${dayDate(today)}::date + s.renewal_notice_days
           ORDER BY r.due_date LIMIT ${BATCH}`;
        for (const r of due) {
          await tx.renewal.update({
            where: { id: r.id },
            data: { noticeSentAt: this.clock.now() },
          });
          await this.notifier.notify(tx, {
            type: 'renewal_due',
            titleKey: 'renewal_due',
            recipientId: r.ownerId,
            serviceId: r.serviceId,
            params: { dueDate: day(r.dueDate) },
            dedupeKey: `renewal_due:${r.id}`,
            groupKey: 'renewal_due',
          });
          await this.writer.emit(tx, DomainEventType.renewalDue, r.serviceId, {
            partyId: r.partyId,
            renewalId: r.id,
            dueDate: day(r.dueDate),
          });
        }
        return due.length;
      });
      result.notices += sent;
      if (sent < BATCH) break;
    }

    // 4. Salud y regla de ex cliente de todos los clientes.
    for (let after: string | undefined; ;) {
      const ids = await run(async (tx) => {
        const rows = await tx.party.findMany({
          where: {
            deletedAt: null,
            OR: [
              { relationshipStatus: { in: ['customer', 'former_customer'] } },
              { healthStatus: { not: null } },
            ],
            ...(after ? { id: { gt: after } } : {}),
          },
          orderBy: { id: 'asc' },
          select: { id: true },
          take: BATCH,
        });
        await this.health.recompute(
          tx,
          rows.map((r) => r.id),
        );
        return rows.map((r) => r.id);
      });
      result.health += ids.length;
      if (ids.length < BATCH) break;
      after = ids[ids.length - 1];
    }
    this.logger.log({ msg: 'lifecycle daily', organizationId, ...result });
    return result;
  }
}
