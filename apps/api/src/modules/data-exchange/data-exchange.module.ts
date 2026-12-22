import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { ActivitiesModule } from '../activities/activities.module';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { CatalogModule } from '../catalog/catalog.module';
import { CollaborationModule } from '../collaboration/collaboration.module';
import { CustomersModule } from '../customers/customers.module';
import { CustomizationModule } from '../customization/customization.module';
import { LeadsModule } from '../leads/leads.module';
import { ProposalsModule } from '../proposals/proposals.module';
import { SalesModule } from '../sales/sales.module';
import { AuditModule } from '../audit/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ExportsController } from './exports.controller';
import { ExportsJobs } from './exports.jobs';
import { ExportsService } from './exports.service';
import { ImportRecords } from './import-records';
import { ImportValidator } from './import-validator';
import { ImportsController } from './imports.controller';
import { ImportsJobs } from './imports.jobs';
import { ImportsService } from './imports.service';

/** Importaciones y exportaciones (M16, E7). */
@Module({
  imports: [
    AccessModule,
    ActivitiesModule,
    AuditLogModule,
    AuditModule,
    CatalogModule,
    CollaborationModule,
    CustomersModule,
    CustomizationModule,
    LeadsModule,
    NotificationsModule,
    ProposalsModule,
    SalesModule,
  ],
  controllers: [ExportsController, ImportsController],
  providers: [
    ExportsService,
    ExportsJobs,
    ImportRecords,
    ImportValidator,
    ImportsService,
    ImportsJobs,
  ],
})
export class DataExchangeModule {}
