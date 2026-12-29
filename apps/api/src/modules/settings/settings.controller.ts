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
  BaseCurrencyPreviewQuerySchema,
  StartBaseCurrencyChangeSchema,
  UpdateCurrencyPolicySchema,
  UpdateSecurityAlertsSchema,
  type SecurityAlerts,
  type StartBaseCurrencyChange,
  type UpdateCurrencyPolicy,
  CreateListValueSchema,
  DeleteListValueSchema,
  EnableCurrencySchema,
  ListKeySchema,
  ReorderListSchema,
  UpdateListValueSchema,
  UpdateOrganizationSettingsSchema,
  UpsertRateSchema,
  type CreateListValue,
  type DeleteListValue,
  type EnableCurrency,
  type ListKey,
  type ReorderList,
  type UpdateListValue,
  type UpdateOrganizationSettings,
  type UpsertRate,
} from '@crm/contracts';
import { z } from 'zod';
import { RequirePermission } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { SettingsService } from './settings.service';

const Id = new ZodPipe(z.string().uuid());
const List = new ZodPipe(ListKeySchema);
const Code = new ZodPipe(z.string().regex(/^[A-Z]{3}$/));

@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get('organization')
  @RequirePermission('settings.organization.manage')
  organization() {
    return this.settings.getOrganization();
  }

  @Patch('organization')
  @RequirePermission('settings.organization.manage')
  updateOrganization(
    @Body(new ZodPipe(UpdateOrganizationSettingsSchema)) body: UpdateOrganizationSettings,
  ) {
    return this.settings.updateOrganization(body);
  }

  @Get('lists/:list')
  @RequirePermission('settings.lists.manage')
  list(@Param('list', List) list: ListKey) {
    return this.settings.listValues(list);
  }

  @Post('lists/:list')
  @RequirePermission('settings.lists.manage')
  createValue(
    @Param('list', List) list: ListKey,
    @Body(new ZodPipe(CreateListValueSchema)) body: CreateListValue,
  ) {
    return this.settings.createListValue(list, body);
  }

  @Put('lists/:list/order')
  @RequirePermission('settings.lists.manage')
  reorder(
    @Param('list', List) list: ListKey,
    @Body(new ZodPipe(ReorderListSchema)) body: ReorderList,
  ) {
    return this.settings.reorderList(list, body);
  }

  @Patch('lists/:list/:id')
  @RequirePermission('settings.lists.manage')
  updateValue(
    @Param('list', List) list: ListKey,
    @Param('id', Id) id: string,
    @Body(new ZodPipe(UpdateListValueSchema)) body: UpdateListValue,
  ) {
    return this.settings.updateListValue(list, id, body);
  }

  @Delete('lists/:list/:id')
  @HttpCode(204)
  @RequirePermission('settings.lists.manage')
  deleteValue(
    @Param('list', List) list: ListKey,
    @Param('id', Id) id: string,
    @Query(new ZodPipe(DeleteListValueSchema)) query: DeleteListValue,
  ) {
    return this.settings.deleteListValue(list, id, query);
  }

  @Get('currencies')
  @RequirePermission('settings.currencies.manage')
  currencies() {
    return this.settings.currencies();
  }

  @Post('currencies')
  @RequirePermission('settings.currencies.manage')
  enableCurrency(@Body(new ZodPipe(EnableCurrencySchema)) body: EnableCurrency) {
    return this.settings.enableCurrency(body.currency);
  }

  @Delete('currencies/:currency')
  @RequirePermission('settings.currencies.manage')
  disableCurrency(@Param('currency', Code) currency: string) {
    return this.settings.disableCurrency(currency);
  }

  @Get('currencies/:currency/rates')
  @RequirePermission('settings.currencies.manage')
  rates(@Param('currency', Code) currency: string) {
    return this.settings.rates(currency);
  }

  @Put('currencies/:currency/rates')
  @RequirePermission('settings.currencies.manage')
  upsertRate(
    @Param('currency', Code) currency: string,
    @Body(new ZodPipe(UpsertRateSchema)) body: UpsertRate,
  ) {
    return this.settings.upsertRate(currency, body);
  }

  @Delete('currencies/:currency/rates/:id')
  @HttpCode(204)
  @RequirePermission('settings.currencies.manage')
  deleteRate(@Param('currency', Code) currency: string, @Param('id', Id) id: string) {
    return this.settings.deleteRate(currency, id);
  }

  // ── E13: política de conversión, tasas automáticas y moneda base ──
  @Patch('currency-policy')
  @RequirePermission('settings.currencies.manage')
  updateCurrencyPolicy(@Body(new ZodPipe(UpdateCurrencyPolicySchema)) body: UpdateCurrencyPolicy) {
    return this.settings.updateCurrencyPolicy(body);
  }

  @Post('currency-policy/sync')
  @HttpCode(200)
  @RequirePermission('settings.currencies.manage')
  syncRates() {
    return this.settings.syncRates();
  }

  @Get('base-currency/preview')
  @RequirePermission('settings.currencies.manage')
  baseCurrencyPreview(@Query(new ZodPipe(BaseCurrencyPreviewQuerySchema)) query: { to: string }) {
    return this.settings.baseCurrencyPreview(query.to);
  }

  @Post('base-currency')
  @HttpCode(202)
  @RequirePermission('settings.currencies.manage')
  startBaseCurrencyChange(
    @Body(new ZodPipe(StartBaseCurrencyChangeSchema)) body: StartBaseCurrencyChange,
  ) {
    return this.settings.startBaseCurrencyChange(body.to);
  }

  // ── E13: alertas de actividad sospechosa ──
  @Get('security-alerts')
  @RequirePermission('settings.organization.manage')
  securityAlerts() {
    return this.settings.securityAlerts();
  }

  @Put('security-alerts')
  @RequirePermission('settings.organization.manage')
  updateSecurityAlerts(@Body(new ZodPipe(UpdateSecurityAlertsSchema)) body: SecurityAlerts) {
    return this.settings.updateSecurityAlerts(body);
  }
}
