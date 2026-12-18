import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuditModule } from '../audit/audit.module';
import { TimelineModule } from '../collaboration/timeline-recorder';
import { CustomersModule } from '../customers/customers.module';
import { CustomizationModule } from '../customization/customization.module';
import { SearchModule } from '../search/search.module';
import { SalesModule } from '../sales/sales.module';
import { SettingsModule } from '../settings/settings.module';
import { LeadAccess } from './lead-access';
import { LeadConvertService } from './lead-convert.service';
import { LeadDuplicatesService } from './lead-duplicates.service';
import { LeadReader } from './lead-reader';
import { LeadStatusesService } from './lead-statuses.service';
import { LeadsController, LeadStatusesController } from './leads.controller';
import { LeadsJobs } from './leads.jobs';
import { LeadsService } from './leads.service';

/** Leads: captura, calificación, descarte y conversión (M03). */
@Module({
  imports: [
    AuditModule,
    AccessModule,
    CustomizationModule,
    SearchModule,
    SettingsModule,
    TimelineModule,
    CustomersModule,
    SalesModule,
  ],
  controllers: [LeadsController, LeadStatusesController],
  providers: [
    LeadAccess,
    LeadReader,
    LeadStatusesService,
    LeadsService,
    LeadConvertService,
    LeadDuplicatesService,
    LeadsJobs,
  ],
  exports: [LeadAccess, LeadStatusesService, LeadsJobs, LeadsService],
})
export class LeadsModule {}
