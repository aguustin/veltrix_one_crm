import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { CustomersModule } from '../customers/customers.module';
import { PlatformModule } from '../platform/platform.module';
import { SalesModule } from '../sales/sales.module';
import {
  CustomerEcosystemController,
  FlowCatalogController,
  OpportunityHandoffsController,
} from './ecosystem.controller';
import { EcosystemEvents } from './ecosystem-events';
import { EcosystemService } from './ecosystem.service';

@Module({
  imports: [AuditModule, CustomersModule, PlatformModule, SalesModule],
  controllers: [CustomerEcosystemController, OpportunityHandoffsController, FlowCatalogController],
  providers: [EcosystemService, EcosystemEvents],
  exports: [EcosystemService],
})
export class EcosystemModule {}
