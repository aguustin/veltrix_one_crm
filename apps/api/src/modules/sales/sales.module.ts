import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuditModule } from '../audit/audit.module';
import { TimelineModule } from '../collaboration/timeline-recorder';
import { CustomersModule } from '../customers/customers.module';
import { CustomizationModule } from '../customization/customization.module';
import { SearchModule } from '../search/search.module';
import { SettingsModule } from '../settings/settings.module';
import { CloseHooks } from './close-hooks';
import { OpportunitiesService } from './opportunities.service';
import { OpportunityAccess } from './opportunity-access';
import { OpportunityReader } from './opportunity-reader';
import { PipelinesService } from './pipelines.service';
import { OpportunitiesController, PipelinesController } from './sales.controller';
import { SalesAnalyticsService } from './sales-analytics.service';
import { SalesJobs } from './sales.jobs';
import { StageMover } from './stage-mover';

/** Oportunidades, pipelines y pronóstico (E5). */
@Module({
  imports: [
    AccessModule,
    AuditModule,
    CustomizationModule,
    CustomersModule,
    SearchModule,
    SettingsModule,
    TimelineModule,
  ],
  controllers: [OpportunitiesController, PipelinesController],
  providers: [
    CloseHooks,
    OpportunityAccess,
    OpportunityReader,
    StageMover,
    PipelinesService,
    OpportunitiesService,
    SalesAnalyticsService,
    SalesJobs,
  ],
  exports: [CloseHooks, OpportunityAccess, OpportunitiesService, PipelinesService, SalesJobs],
})
export class SalesModule {}
