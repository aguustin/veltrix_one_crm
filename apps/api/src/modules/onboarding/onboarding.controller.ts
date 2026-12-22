import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApplyTemplateSchema, TourKey, type ApplyTemplate } from '@crm/contracts';
import { RequirePermission } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { DemoDataService } from './demo.service';
import { OnboardingService } from './onboarding.service';
import { SectorTemplatesService } from './templates.service';

/** Onboarding (M21): asistente del administrador, plantillas, demostración y checklist. */
@Controller('onboarding')
export class OnboardingController {
  constructor(
    private readonly onboarding: OnboardingService,
    private readonly templates: SectorTemplatesService,
    private readonly demo: DemoDataService,
  ) {}

  /** Cualquier usuario con rol: su checklist y los recorridos que ya vio. */
  @Get()
  state() {
    return this.onboarding.state();
  }

  @Post('complete')
  @HttpCode(200)
  @RequirePermission('settings.organization.manage')
  complete() {
    return this.onboarding.complete();
  }

  @Post('checklist/dismiss')
  @HttpCode(200)
  dismiss() {
    return this.onboarding.dismissChecklist();
  }

  @Post('tours/:tour')
  @HttpCode(204)
  tour(@Param('tour', new ZodPipe(TourKey)) tour: string) {
    return this.onboarding.tourSeen(tour);
  }

  @Get('templates')
  @RequirePermission('settings.organization.manage')
  catalog() {
    return this.templates.catalog();
  }

  @Post('template')
  @HttpCode(200)
  @RequirePermission('settings.organization.manage')
  apply(@Body(new ZodPipe(ApplyTemplateSchema)) body: ApplyTemplate) {
    return this.templates.apply(body.template);
  }

  @Post('demo')
  @HttpCode(200)
  @RequirePermission('settings.organization.manage')
  loadDemo() {
    return this.demo.load();
  }

  @Delete('demo')
  @RequirePermission('settings.organization.manage')
  removeDemo() {
    return this.demo.remove();
  }
}
