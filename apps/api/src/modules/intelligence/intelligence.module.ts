import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuditModule } from '../audit/audit.module';
import { LeadsModule } from '../leads/leads.module';
import { SalesModule } from '../sales/sales.module';
import { IntelligenceSettingsController, SuggestionsController } from './intelligence.controller';
import { IntelligenceService } from './intelligence.service';

/** E18 (D36): automatizaciones inteligentes. */
@Module({
  imports: [AccessModule, AuditModule, LeadsModule, SalesModule],
  controllers: [SuggestionsController, IntelligenceSettingsController],
  providers: [IntelligenceService],
  exports: [IntelligenceService],
})
export class IntelligenceModule {}
