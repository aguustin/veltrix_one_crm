import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuditModule } from '../audit/audit.module';
import { CustomFieldsService } from './custom-fields.service';
import { CustomizationController } from './customization.controller';
import { FormLayoutsService } from './form-layouts.service';
import { LookupsService } from './lookups.service';
import { RequirementsService } from './requirements.service';
import { TagsService } from './tags.service';
import { SavedViewsService } from './views.service';

/**
 * Campos personalizados, etiquetas, vistas guardadas, campos obligatorios por etapa o estado,
 * formularios configurables y datos de referencia.
 */
@Module({
  imports: [AuditModule, AccessModule],
  controllers: [CustomizationController],
  providers: [
    CustomFieldsService,
    TagsService,
    LookupsService,
    SavedViewsService,
    RequirementsService,
    FormLayoutsService,
  ],
  exports: [CustomFieldsService, TagsService, LookupsService, RequirementsService],
})
export class CustomizationModule {}
