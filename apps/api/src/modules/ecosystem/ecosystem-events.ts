import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { isEcosystemSource } from '@crm/contracts';
import { z } from 'zod';
import { PlatformEventReceiver } from '../platform/events/platform-event-receiver';
import { EcosystemService } from './ecosystem.service';

const MergedSchema = z.object({ survivorId: z.string().min(1), mergedId: z.string().min(1) });
const SupportSchema = z.object({
  source: z.string(),
  subjectId: z.string().min(1),
  openTickets: z.number().int().nonnegative(),
  criticalTickets: z.number().int().nonnegative(),
  updatedAt: z.string().datetime(),
});

/**
 * E17: eventos de la plataforma y de otros productos (mismo sobre que C08, §5.9). No confían en el
 * orden ni en la unicidad: cada manejador es idempotente. Clinic nunca es un origen válido.
 */
@Injectable()
export class EcosystemEvents implements OnModuleInit {
  private readonly logger = new Logger(EcosystemEvents.name);

  constructor(
    private readonly receiver: PlatformEventReceiver,
    private readonly ecosystem: EcosystemService,
  ) {}

  onModuleInit(): void {
    this.receiver.on('subject.merged', async (event, organizationId) => {
      const data = MergedSchema.safeParse(event.data);
      if (!data.success) return 'ignored';
      const changed = await this.ecosystem.subjectMerged(
        organizationId,
        data.data.survivorId,
        data.data.mergedId,
      );
      return changed ? 'processed' : 'ignored';
    });

    this.receiver.on('sharing_policy.changed', async (event, organizationId) =>
      (await this.ecosystem.policyChanged(organizationId, event.organizationId))
        ? 'processed'
        : 'ignored',
    );

    this.receiver.on('desk.support_summary.changed', async (event, organizationId) => {
      const data = SupportSchema.safeParse(event.data);
      // Sólo Desk informa esta señal; cualquier otro origen (incluido Clinic) se descarta.
      if (!data.success || !isEcosystemSource(data.data.source) || data.data.source !== 'desk') {
        this.logger.warn({ type: event.type }, 'Señal de soporte descartada');
        return 'ignored';
      }
      const changed = await this.ecosystem.supportSignal(organizationId, event.organizationId, {
        ...data.data,
        updatedAt: new Date(data.data.updatedAt),
      });
      return changed ? 'processed' : 'ignored';
    });
  }
}
