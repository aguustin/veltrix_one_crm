import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { ErrorCode, USAGE_LIMITS, type RecordUsage } from '@crm/contracts';
import { Prisma } from '@crm/db';
import type { Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { currentOrganizationId } from '../../core/db/prisma.service';
import { SystemDb } from '../../core/db/system-db';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { JobRegistry } from '../../core/queue/job-registry';
import { QueueName } from '../../core/queue/queues';
import { Scheduler } from '../../core/queue/scheduler';

const DAY_MS = 86_400_000;
const PURGE_JOB = 'usage.purge';

/**
 * E19 (D43): uso de la PWA para evaluar una aplicación nativa. Sólo suma contadores por
 * organización, día, dispositivo, sistema, modo y acción: no guarda quién, qué registro ni qué
 * navegador. El reporte entre organizaciones se arma con `pnpm usage:report` (sin identificarlas).
 */
@Injectable()
export class UsageService implements OnModuleInit {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly systemDb: SystemDb,
    private readonly jobs: JobRegistry,
    private readonly scheduler: Scheduler,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    this.scheduler.register({
      id: 'usage-purge',
      queue: QueueName.maintenance,
      jobName: PURGE_JOB,
      everyMs: DAY_MS,
    });
    this.jobs.register(QueueName.maintenance, PURGE_JOB, async () => {
      const before = new Date(this.clock.now().getTime() - USAGE_LIMITS.retentionDays * DAY_MS);
      return { deleted: await this.systemDb.purgeUsage(before) };
    });
  }

  async record(input: RecordUsage): Promise<void> {
    // Fecha local del navegador: se acepta hasta un día por delante (husos) y lo acumulado sin
    // conexión de los últimos días; lo demás se descarta entero (un reloj muy desfasado).
    const now = this.clock.now().getTime();
    const min = new Date(now - USAGE_LIMITS.backfillDays * DAY_MS).toISOString().slice(0, 10);
    const max = new Date(now + DAY_MS).toISOString().slice(0, 10);
    if (input.items.some((i) => i.day < min || i.day > max))
      throw new AppError(ErrorCode.validationFailed, 'usage_day_out_of_range');

    // Agrupado antes de escribir: una fila por clave, en orden fijo (sin bloqueos cruzados).
    const totals = new Map<string, { day: string; event: string; count: number }>();
    for (const i of input.items) {
      const key = `${i.day}|${i.event}`;
      const t = totals.get(key) ?? { day: i.day, event: i.event, count: 0 };
      t.count = Math.min(t.count + i.count, 1000);
      totals.set(key, t);
    }
    const rows = [...totals.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => v);
    await this.tenantDb.run(async (tx) => {
      const org = currentOrganizationId();
      const values = rows.map(
        (r) =>
          Prisma.sql`(${org}::uuid, ${r.day}::date, ${input.device}, ${input.os}, ${input.mode}, ${r.event}, ${r.count})`,
      );
      await tx.$executeRaw`
        INSERT INTO usage_daily (organization_id, day, device, os, mode, event, count)
        VALUES ${Prisma.join(values)}
        ON CONFLICT (organization_id, day, device, os, mode, event)
        DO UPDATE SET count = usage_daily.count + EXCLUDED.count`;
    });
  }
}
