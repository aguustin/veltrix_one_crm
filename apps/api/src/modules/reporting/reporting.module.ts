import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { ActivitiesModule } from '../activities/activities.module';
import { AuditModule } from '../audit/audit.module';
import { CustomersModule } from '../customers/customers.module';
import { CustomizationModule } from '../customization/customization.module';
import { LeadsModule } from '../leads/leads.module';
import { ProposalsModule } from '../proposals/proposals.module';
import { SalesModule } from '../sales/sales.module';
import { SettingsModule } from '../settings/settings.module';
import { GoalsController } from './goals.controller';
import { GoalsService } from './goals.service';
import { PerformanceSnapshots } from './performance-snapshots';
import { ReportContexts } from './report-contexts';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';
import { SavedReportsService } from './saved-reports.service';
import { PipelineSnapshots } from './snapshots';

/**
 * Indicadores de docs/indicadores.md para Inicio y Reportes, snapshots diarios y caché (E7);
 * objetivos, constructor acotado, biblioteca y tableros por rol (E12).
 */
@Module({
  imports: [
    AccessModule,
    ActivitiesModule,
    AuditModule,
    CustomersModule,
    CustomizationModule,
    LeadsModule,
    ProposalsModule,
    SalesModule,
    SettingsModule,
  ],
  controllers: [ReportsController, GoalsController],
  providers: [
    ReportsService,
    PipelineSnapshots,
    PerformanceSnapshots,
    ReportContexts,
    GoalsService,
    SavedReportsService,
  ],
  exports: [PipelineSnapshots],
})
export class ReportingModule {}
