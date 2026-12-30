import { Body, Controller, Get, HttpCode, Post, Put, Query } from '@nestjs/common';
import {
  DismissSuggestionSchema,
  IntelligenceSettingsSchema,
  NextActionQuerySchema,
  type DismissSuggestion,
  type IntelligenceSettings,
  type SuggestionEntity,
} from '@crm/contracts';
import { AnyMember, RequirePermission } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { IntelligenceService } from './intelligence.service';

/** E18 (D36): próxima acción sugerida. El acceso al registro lo comprueba el servicio. */
@Controller('suggestions')
export class SuggestionsController {
  constructor(private readonly intelligence: IntelligenceService) {}

  @Get('next-actions')
  @AnyMember()
  nextActions(
    @Query(new ZodPipe(NextActionQuerySchema)) query: { entity: SuggestionEntity; id: string },
  ) {
    return this.intelligence.nextActions(query.entity, query.id);
  }

  @Post('dismissals')
  @HttpCode(204)
  @AnyMember()
  dismiss(@Body(new ZodPipe(DismissSuggestionSchema)) body: DismissSuggestion) {
    return this.intelligence.dismiss(body);
  }
}

/** E18: umbrales de riesgo y prioridad de la organización. */
@Controller('settings/intelligence')
export class IntelligenceSettingsController {
  constructor(private readonly intelligence: IntelligenceService) {}

  @Get()
  @RequirePermission('automations.view')
  get() {
    return this.intelligence.settings();
  }

  @Put()
  @RequirePermission('automations.manage')
  update(@Body(new ZodPipe(IntelligenceSettingsSchema)) body: IntelligenceSettings) {
    return this.intelligence.updateSettings(body);
  }
}
