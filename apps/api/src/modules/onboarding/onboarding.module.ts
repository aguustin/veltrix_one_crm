import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { ActivitiesModule } from '../activities/activities.module';
import { AuditModule } from '../audit/audit.module';
import { CustomersModule } from '../customers/customers.module';
import { LeadsModule } from '../leads/leads.module';
import { SalesModule } from '../sales/sales.module';
import { DemoDataService } from './demo.service';
import { OnboardingController } from './onboarding.controller';
import { OnboardingService } from './onboarding.service';
import { SectorTemplatesService } from './templates.service';

/** Onboarding, plantillas sectoriales y datos de demostración (E7, docs/ux-ui.md §7.20). */
@Module({
  imports: [AccessModule, ActivitiesModule, AuditModule, CustomersModule, LeadsModule, SalesModule],
  controllers: [OnboardingController],
  providers: [OnboardingService, SectorTemplatesService, DemoDataService],
})
export class OnboardingModule {}
