import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { ActivitiesModule } from '../activities/activities.module';
import { AuditModule } from '../audit/audit.module';
import { CustomersModule } from '../customers/customers.module';
import { LeadsModule } from '../leads/leads.module';
import { ProposalsModule } from '../proposals/proposals.module';
import { SalesModule } from '../sales/sales.module';
import { SettingsModule } from '../settings/settings.module';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';
import { PipelineSnapshots } from './snapshots';

/** Indicadores de docs/indicadores.md para Inicio y Reportes, snapshots diarios y caché (E7). */
@Module({
  imports: [
    AccessModule,
    ActivitiesModule,
    AuditModule,
    CustomersModule,
    LeadsModule,
    ProposalsModule,
    SalesModule,
    SettingsModule,
  ],
  controllers: [ReportsController],
  providers: [ReportsService, PipelineSnapshots],
  exports: [PipelineSnapshots],
})
export class ReportingModule {}
