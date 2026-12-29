import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { Prisma, type DealType } from '@crm/db';
import { addDays, localDate, newId, startOfDay, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { requestContext } from '../../core/context/request-context';
import { SystemDb } from '../../core/db/system-db';
import { TenantDb } from '../../core/db/tenant-db';
import { JobRegistry } from '../../core/queue/job-registry';
import { QueueName } from '../../core/queue/queues';
import { Scheduler } from '../../core/queue/scheduler';
import { rateTable } from '../sales/money';
import { probabilityOf } from '../sales/opportunity-reader';
import { PerformanceSnapshots } from './performance-snapshots';

const SNAPSHOT_JOB = 'reporting.pipeline-snapshot';
const HOUR_MS = 3_600_000;
/** Un snapshot tomado más tarde ya no representa el cierre del día: se deja sin dato. */
const LATEST_HOURS = 6;

/**
 * Snapshot diario del pipeline abierto (docs/arquitectura.md §21). El de un día es el estado al
 * cerrarse ese día: se toma en las primeras horas del día siguiente, en la zona de la organización.
 */
@Injectable()
export class PipelineSnapshots implements OnModuleInit {
  private readonly logger = new Logger(PipelineSnapshots.name);

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly systemDb: SystemDb,
    private readonly jobs: JobRegistry,
    private readonly scheduler: Scheduler,
    private readonly performance: PerformanceSnapshots,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    this.scheduler.register({
      id: 'reporting-snapshot',
      queue: QueueName.scheduled,
      jobName: SNAPSHOT_JOB,
      everyMs: HOUR_MS,
    });
    this.jobs.register(QueueName.scheduled, SNAPSHOT_JOB, async () => {
      let taken = 0;
      for (const o of (await this.systemDb.listOrganizations()).filter(
        (x) => x.status === 'active',
      )) {
        try {
          const day = await requestContext.run(
            { requestId: `job:${SNAPSHOT_JOB}`, actorType: 'system', organizationId: o.id },
            async () => {
              const taken = await this.take(o.id);
              // E12: pronóstico y objetivos del mismo día, y las series recurrentes.
              await this.performance.takePending(o.id);
              await this.performance.recur(o.id);
              return taken;
            },
          );
          if (day) taken += 1;
        } catch (error) {
          // Una organización con problemas no frena a las demás.
          this.logger.error({ organizationId: o.id, error }, 'snapshot fallido');
        }
      }
      return { taken };
    });
  }

  /** Toma el snapshot del día anterior si corresponde. Devuelve el día tomado o null. */
  take(organizationId: string): Promise<string | null> {
    const now = this.clock.now();
    return this.tenantDb.run(
      async (tx) => {
        const { timezone } = await tx.orgSettings.findFirstOrThrow({ select: { timezone: true } });
        const today = localDate(now, timezone);
        const day = addDays(today, -1);
        if (now.getTime() - startOfDay(today, timezone).getTime() > LATEST_HOURS * HOUR_MS) {
          return null;
        }
        const date = new Date(`${day}T00:00:00Z`);
        // La fila de control serializa dos ejecuciones simultáneas.
        const inserted = await tx.$executeRaw`
          INSERT INTO pipeline_snapshot_run (organization_id, snapshot_date, taken_at)
          VALUES (${organizationId}::uuid, ${date}::date, ${now})
          ON CONFLICT DO NOTHING`;
        if (inserted === 0) return null;
        const rates = await rateTable(tx, day);
        const open = await tx.opportunity.findMany({
          where: { status: 'open', deletedAt: null },
          select: {
            pipelineId: true,
            stageId: true,
            ownerId: true,
            teamId: true,
            dealType: true,
            amount: true,
            currency: true,
            isStalled: true,
            isDemo: true,
            probabilityOverride: true,
            stage: { select: { probability: true } },
          },
        });
        type Cell = {
          pipelineId: string;
          stageId: string;
          ownerId: string;
          teamId: string | null;
          dealType: DealType;
          openCount: number;
          amountBase: Prisma.Decimal;
          weightedBase: Prisma.Decimal;
          stalledCount: number;
          stalledAmountBase: Prisma.Decimal;
          withoutAmount: number;
          withoutRate: number;
          fx: Record<string, string>;
        };
        const cells = new Map<string, Cell>();
        const zero = new Prisma.Decimal(0);
        for (const o of open) {
          // Los datos de demostración no entran en la historia (R-EXC).
          if (o.isDemo) continue;
          const key = [o.stageId, o.ownerId, o.teamId ?? '', o.dealType].join('|');
          let cell = cells.get(key);
          if (!cell) {
            cell = {
              pipelineId: o.pipelineId,
              stageId: o.stageId,
              ownerId: o.ownerId,
              teamId: o.teamId,
              dealType: o.dealType,
              openCount: 0,
              amountBase: zero,
              weightedBase: zero,
              stalledCount: 0,
              stalledAmountBase: zero,
              withoutAmount: 0,
              withoutRate: 0,
              fx: {},
            };
            cells.set(key, cell);
          }
          cell.openCount += 1;
          if (o.isStalled) cell.stalledCount += 1;
          if (o.amount === null) {
            cell.withoutAmount += 1;
            continue;
          }
          const v = rates.value(o.amount, o.currency);
          if (v.value === null) {
            cell.withoutRate += 1;
            continue;
          }
          if (o.currency && v.rate) cell.fx[o.currency] = v.rate.toString();
          cell.amountBase = cell.amountBase.add(v.value);
          cell.weightedBase = cell.weightedBase.add(
            v.value.mul(probabilityOf(o)).div(100).toDecimalPlaces(2),
          );
          if (o.isStalled) cell.stalledAmountBase = cell.stalledAmountBase.add(v.value);
        }
        if (cells.size > 0) {
          await tx.pipelineSnapshot.createMany({
            data: [...cells.values()].map(({ fx, ...c }) => ({
              id: newId(),
              organizationId,
              snapshotDate: date,
              ...c,
              fxRatesUsed: fx,
            })),
          });
        }
        return day;
      },
      { organizationId, timeoutMs: 120_000 },
    );
  }
}
