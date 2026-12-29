import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { ActivitiesModule } from '../activities/activities.module';
import { AuditModule } from '../audit/audit.module';
import { CommunicationModule } from '../communication/communication.module';
import { CustomersModule } from '../customers/customers.module';
import { CustomizationModule } from '../customization/customization.module';
import { LeadsModule } from '../leads/leads.module';
import { LifecycleModule } from '../lifecycle/lifecycle.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { SalesModule } from '../sales/sales.module';
import { AutomationActions } from './automation-actions';
import { AutomationEngine } from './automation-engine';
import { AutomationRecords } from './automation-records';
import {
  AssignmentPoolsController,
  AutomationRulesController,
  AutomationRunsController,
  SequencesController,
} from './automation.controller';
import { PoolsService } from './pools.service';
import { RulesService } from './rules.service';
import { RunsService } from './runs.service';
import { SequenceEnrollments } from './sequence-enrollments';
import { SequencesService } from './sequences.service';

/** Automatizaciones comerciales (E11): reglas, secuencias, reparto de leads e historial. */
@Module({
  imports: [
    AccessModule,
    ActivitiesModule,
    AuditModule,
    CommunicationModule,
    CustomersModule,
    CustomizationModule,
    LeadsModule,
    LifecycleModule,
    NotificationsModule,
    SalesModule,
  ],
  controllers: [
    AutomationRulesController,
    AutomationRunsController,
    SequencesController,
    AssignmentPoolsController,
  ],
  providers: [
    AutomationRecords,
    AutomationActions,
    AutomationEngine,
    PoolsService,
    RulesService,
    RunsService,
    SequenceEnrollments,
    SequencesService,
  ],
  exports: [RulesService, SequencesService],
})
export class AutomationModule {}
