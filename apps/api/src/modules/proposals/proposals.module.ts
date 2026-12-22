import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuditModule } from '../audit/audit.module';
import { CatalogModule } from '../catalog/catalog.module';
import { CollaborationModule } from '../collaboration/collaboration.module';
import { TimelineModule } from '../collaboration/timeline-recorder';
import { CustomersModule } from '../customers/customers.module';
import { CustomizationModule } from '../customization/customization.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { SalesModule } from '../sales/sales.module';
import { SearchModule } from '../search/search.module';
import { SettingsModule } from '../settings/settings.module';
import { Approvals } from './approvals';
import { BRANDING_SOURCE, PdfRenderer, TemplateBranding } from './pdf';
import { ProposalAccess } from './proposal-access';
import { ProposalReader } from './proposal-reader';
import { ProposalSettingsService } from './proposal-settings.service';
import { ProposalSettingsController, ProposalsController } from './proposals.controller';
import { ProposalsJobs } from './proposals.jobs';
import { ProposalsService } from './proposals.service';

/** Propuestas comerciales: editor, versiones, aprobación, PDF y decisión (E6). */
@Module({
  imports: [
    AccessModule,
    AuditModule,
    CatalogModule,
    CollaborationModule,
    CustomersModule,
    CustomizationModule,
    NotificationsModule,
    SalesModule,
    SearchModule,
    SettingsModule,
    TimelineModule,
  ],
  controllers: [ProposalsController, ProposalSettingsController],
  providers: [
    ProposalAccess,
    ProposalReader,
    Approvals,
    ProposalsService,
    ProposalSettingsService,
    PdfRenderer,
    { provide: BRANDING_SOURCE, useClass: TemplateBranding },
    ProposalsJobs,
  ],
  exports: [ProposalAccess, ProposalSettingsService, ProposalsJobs, ProposalsService],
})
export class ProposalsModule {}
