import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuditModule } from '../audit/audit.module';
import { CustomFieldsService } from './custom-fields.service';
import { CustomizationController } from './customization.controller';
import { LookupsService } from './lookups.service';
import { TagsService } from './tags.service';

/** Campos personalizados, etiquetas, vistas guardadas y datos de referencia. */
@Module({
  imports: [AuditModule, AccessModule],
  controllers: [CustomizationController],
  providers: [CustomFieldsService, TagsService, LookupsService],
  exports: [CustomFieldsService, TagsService, LookupsService],
})
export class CustomizationModule {}
