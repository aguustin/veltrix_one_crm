import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  CancelServiceSchema,
  PageQuerySchema,
  type PageQuery,
  CreateServiceSchema,
  CreateServicesSchema,
  DirectRenewalSchema,
  NotRenewedSchema,
  RenewalQuerySchema,
  ServiceQuerySchema,
  SetHealthSchema,
  StartRenewalSchema,
  UpdateRenewalSettingsSchema,
  UpdateServiceSchema,
  type CancelService,
  type CreateService,
  type CreateServices,
  type DirectRenewal,
  type NotRenewed,
  type RenewalQuery,
  type ServiceQuery,
  type SetHealth,
  type StartRenewal,
  type UpdateRenewalSettings,
  type UpdateService,
} from '@crm/contracts';
import { z } from 'zod';
import { RequirePermission } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { HealthService } from './health.service';
import { RenewalsService } from './renewals.service';
import { ServicesService } from './services.service';

const Id = new ZodPipe(z.string().uuid());

/** Servicios contratados y renovaciones (M08, E9). Las rutas fijas van antes que las de `:id`. */
@Controller('services')
export class ServicesController {
  constructor(private readonly services: ServicesService) {}

  @Get()
  @RequirePermission('services.view')
  list(@Query(new ZodPipe(ServiceQuerySchema)) query: ServiceQuery) {
    return this.services.list(query);
  }

  /** F08: precarga desde una oportunidad ganada. */
  @Get('candidates')
  @RequirePermission('services.create')
  candidates(@Query('opportunityId', Id) opportunityId: string) {
    return this.services.candidates(opportunityId);
  }

  @Get('trash')
  @RequirePermission('services.delete')
  trash() {
    return this.services.trash();
  }

  @Delete('trash/:id')
  @HttpCode(204)
  @RequirePermission('services.delete')
  purge(@Param('id', Id) id: string) {
    return this.services.purgeOne(id);
  }

  @Post()
  @RequirePermission('services.create')
  create(@Body(new ZodPipe(CreateServiceSchema)) body: CreateService) {
    return this.services.create(body);
  }

  @Post('bulk')
  @RequirePermission('services.create')
  createMany(@Body(new ZodPipe(CreateServicesSchema)) body: CreateServices) {
    return this.services.createMany(body);
  }

  @Get(':id')
  @RequirePermission('services.view')
  get(@Param('id', Id) id: string) {
    return this.services.get(id);
  }

  @Get(':id/history')
  @RequirePermission('audit.view')
  history(@Param('id', Id) id: string, @Query(new ZodPipe(PageQuerySchema)) query: PageQuery) {
    return this.services.history(id, query.cursor, query.limit);
  }

  @Patch(':id')
  @RequirePermission('services.edit')
  update(@Param('id', Id) id: string, @Body(new ZodPipe(UpdateServiceSchema)) body: UpdateService) {
    return this.services.update(id, body);
  }

  @Post(':id/cancel')
  @RequirePermission('services.edit')
  cancel(@Param('id', Id) id: string, @Body(new ZodPipe(CancelServiceSchema)) body: CancelService) {
    return this.services.cancel(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('services.delete')
  remove(@Param('id', Id) id: string) {
    return this.services.remove(id);
  }

  @Post(':id/restore')
  @RequirePermission('services.delete')
  restore(@Param('id', Id) id: string) {
    return this.services.restore(id);
  }
}

@Controller('renewals')
export class RenewalsController {
  constructor(
    private readonly renewals: RenewalsService,
    private readonly services: ServicesService,
  ) {}

  @Get()
  @RequirePermission('services.view')
  list(@Query(new ZodPipe(RenewalQuerySchema)) query: RenewalQuery) {
    return this.renewals.list(query);
  }

  @Get('settings')
  @RequirePermission('services.view', 'settings.renewals.manage')
  settings() {
    return this.services.settings();
  }

  @Put('settings')
  @RequirePermission('settings.renewals.manage')
  updateSettings(@Body(new ZodPipe(UpdateRenewalSettingsSchema)) body: UpdateRenewalSettings) {
    return this.services.updateSettings(body);
  }

  @Post(':id/start')
  @RequirePermission('services.edit')
  start(@Param('id', Id) id: string, @Body(new ZodPipe(StartRenewalSchema)) body: StartRenewal) {
    return this.renewals.start(id, body);
  }

  @Post(':id/renew')
  @RequirePermission('services.edit')
  direct(@Param('id', Id) id: string, @Body(new ZodPipe(DirectRenewalSchema)) body: DirectRenewal) {
    return this.renewals.direct(id, body);
  }

  @Post(':id/not-renewed')
  @RequirePermission('services.edit')
  notRenewed(@Param('id', Id) id: string, @Body(new ZodPipe(NotRenewedSchema)) body: NotRenewed) {
    return this.renewals.notRenewed(id, body);
  }
}

/** Salud de un cliente (D04): con explicación; override manual con motivo. */
@Controller('customers/:id/health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get()
  @RequirePermission('customers.view')
  get(@Param('id', Id) id: string) {
    return this.health.get(id);
  }

  @Put()
  @RequirePermission('customers.edit')
  set(@Param('id', Id) id: string, @Body(new ZodPipe(SetHealthSchema)) body: SetHealth) {
    return this.health.set(id, body);
  }
}
