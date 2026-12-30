import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { ApiClientAuth } from '../integrations/api-client-auth';
import { SettingsModule } from '../settings/settings.module';
import { PlatformAdaptersModule } from './adapters/platform-adapters.module';
import { PlatformEventProcessor } from './events/platform-event.processor';
import { PlatformEventReceiver } from './events/platform-event-receiver';
import { PlatformEventsController } from './events/platform-events.controller';
import { MeController } from './me/me.controller';
import { MemberMaintenance } from './members/member-maintenance';
import { MemberSyncService } from './members/member-sync.service';
import { OrganizationSyncService } from './tenancy/organization-sync.service';
import { TenantResolver } from './tenancy/tenant-resolver';
import { AuthGuard } from './auth/auth.guard';
import { SecurityEventReporter } from './security/security-event-reporter';

/** Integración con la plataforma Veltrix. Único módulo que conoce adaptadores concretos. */
@Module({
  imports: [PlatformAdaptersModule, AccessModule, SettingsModule],
  controllers: [MeController, PlatformEventsController],
  providers: [
    OrganizationSyncService,
    TenantResolver,
    MemberSyncService,
    PlatformEventReceiver,
    PlatformEventProcessor,
    MemberMaintenance,
    AuthGuard,
    SecurityEventReporter,
    ApiClientAuth,
  ],
  exports: [
    PlatformEventReceiver,
    AuthGuard,
    ApiClientAuth,
    OrganizationSyncService,
    MemberSyncService,
    PlatformEventReceiver,
  ],
})
export class PlatformModule {}
