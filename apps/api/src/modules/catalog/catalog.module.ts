import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuditModule } from '../audit/audit.module';
import { CustomersModule } from '../customers/customers.module';
import { CustomizationModule } from '../customization/customization.module';
import { SettingsModule } from '../settings/settings.module';
import { CatalogController } from './catalog.controller';
import { CatalogService } from './catalog.service';
import { PriceListsService } from './price-lists.service';
import { Pricing } from './pricing';

/** Catálogo comercial y resolución de precio (E6). */
@Module({
  imports: [AccessModule, AuditModule, CustomersModule, CustomizationModule, SettingsModule],
  controllers: [CatalogController],
  providers: [CatalogService, PriceListsService, Pricing],
  exports: [CatalogService, Pricing],
})
export class CatalogModule {}
