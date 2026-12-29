import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import {
  BulkLeadsSchema,
  ChangeLeadStatusSchema,
  CheckLeadDuplicatesSchema,
  ConvertLeadSchema,
  CreateLeadSchema,
  CreateLeadStatusSchema,
  DisqualifyLeadSchema,
  LeadGroupQuerySchema,
  LeadQuerySchema,
  PageQuerySchema,
  ReopenLeadSchema,
  ReorderLeadStatusesSchema,
  TransferLeadSchema,
  UpdateLeadSchema,
  UpdateLeadStatusSchema,
  type BulkLeads,
  type ChangeLeadStatus,
  type CheckLeadDuplicates,
  type ConvertLead,
  type CreateLead,
  type CreateLeadStatus,
  type DisqualifyLead,
  type LeadGroupQuery,
  type LeadQuery,
  type PageQuery,
  type ReopenLead,
  type TransferLead,
  type UpdateLead,
  type UpdateLeadStatus,
} from '@crm/contracts';
import { z } from 'zod';
import { RequirePermission, ReadOnlyAction } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { LeadConvertService } from './lead-convert.service';
import { LeadDuplicatesService } from './lead-duplicates.service';
import { LeadStatusesService } from './lead-statuses.service';
import { LeadsJobs } from './leads.jobs';
import { LeadsService } from './leads.service';

const Id = new ZodPipe(z.string().uuid());

/** Las rutas fijas van antes que las de `:id`. */
@Controller('leads')
export class LeadsController {
  constructor(
    private readonly leads: LeadsService,
    private readonly conversion: LeadConvertService,
    private readonly duplicates: LeadDuplicatesService,
    private readonly jobs: LeadsJobs,
  ) {}

  @Post('query')
  @ReadOnlyAction()
  @HttpCode(200)
  @RequirePermission('leads.view')
  query(@Body(new ZodPipe(LeadQuerySchema)) body: LeadQuery) {
    return this.leads.query(body);
  }

  /** Agrupación de la tabla (E8). */
  @Post('groups')
  @HttpCode(200)
  @RequirePermission('leads.view')
  groups(@Body(new ZodPipe(LeadGroupQuerySchema)) body: LeadGroupQuery) {
    return this.leads.groups(body);
  }

  @Post()
  @RequirePermission('leads.create')
  create(@Body(new ZodPipe(CreateLeadSchema)) body: CreateLead) {
    return this.leads.create(body);
  }

  /** Cada acción comprueba su permiso lead por lead. */
  @Post('bulk')
  @HttpCode(200)
  @RequirePermission('leads.edit', 'leads.assign', 'leads.delete')
  bulk(@Body(new ZodPipe(BulkLeadsSchema)) body: BulkLeads) {
    return this.leads.bulk(body);
  }

  @Get('trash')
  @RequirePermission('leads.delete')
  trash() {
    return this.jobs.trash();
  }

  @Delete('trash/:id')
  @HttpCode(204)
  @RequirePermission('leads.delete')
  purge(@Param('id', Id) id: string) {
    return this.jobs.purgeOne(id);
  }

  @Post('duplicates/check')
  @HttpCode(200)
  @RequirePermission('leads.view')
  checkDuplicates(@Body(new ZodPipe(CheckLeadDuplicatesSchema)) body: CheckLeadDuplicates) {
    return this.duplicates.check(body);
  }

  @Get(':id')
  @RequirePermission('leads.view')
  get(@Param('id', Id) id: string) {
    return this.leads.get(id);
  }

  @Patch(':id')
  @RequirePermission('leads.edit')
  update(@Param('id', Id) id: string, @Body(new ZodPipe(UpdateLeadSchema)) body: UpdateLead) {
    return this.leads.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('leads.delete')
  delete(@Param('id', Id) id: string) {
    return this.leads.delete(id);
  }

  @Post(':id/restore')
  @HttpCode(204)
  @RequirePermission('leads.delete')
  restore(@Param('id', Id) id: string) {
    return this.leads.restore(id);
  }

  @Post(':id/transfer')
  @HttpCode(204)
  @RequirePermission('leads.assign')
  transfer(@Param('id', Id) id: string, @Body(new ZodPipe(TransferLeadSchema)) body: TransferLead) {
    return this.leads.transfer(id, body);
  }

  @Post(':id/status')
  @HttpCode(200)
  @RequirePermission('leads.edit')
  status(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(ChangeLeadStatusSchema)) body: ChangeLeadStatus,
  ) {
    return this.leads.setStatus(id, body.statusId, body.version);
  }

  @Post(':id/disqualify')
  @HttpCode(200)
  @RequirePermission('leads.edit')
  disqualify(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(DisqualifyLeadSchema)) body: DisqualifyLead,
  ) {
    return this.leads.disqualify(id, body);
  }

  @Post(':id/reopen')
  @HttpCode(200)
  @RequirePermission('leads.edit')
  reopen(@Param('id', Id) id: string, @Body(new ZodPipe(ReopenLeadSchema)) body: ReopenLead) {
    return this.leads.reopen(id, body);
  }

  @Post(':id/convert')
  @HttpCode(200)
  @RequirePermission('leads.edit')
  convert(@Param('id', Id) id: string, @Body(new ZodPipe(ConvertLeadSchema)) body: ConvertLead) {
    return this.conversion.convert(id, body);
  }

  @Get(':id/duplicates')
  @RequirePermission('leads.view')
  leadDuplicates(@Param('id', Id) id: string) {
    return this.duplicates.forLead(id);
  }

  @Get(':id/history')
  @RequirePermission('audit.view')
  history(@Param('id', Id) id: string, @Query(new ZodPipe(PageQuerySchema)) query: PageQuery) {
    return this.leads.history(id, query.cursor, query.limit);
  }
}

/** Ciclo de vida de los leads (Configuración › Leads). */
@Controller('settings/lead-statuses')
export class LeadStatusesController {
  constructor(private readonly statuses: LeadStatusesService) {}

  @Get()
  @RequirePermission('settings.lists.manage')
  list() {
    return this.statuses.list();
  }

  @Post()
  @RequirePermission('settings.lists.manage')
  create(@Body(new ZodPipe(CreateLeadStatusSchema)) body: CreateLeadStatus) {
    return this.statuses.create(body);
  }

  @Post('reorder')
  @HttpCode(200)
  @RequirePermission('settings.lists.manage')
  reorder(@Body(new ZodPipe(ReorderLeadStatusesSchema)) body: { ids: string[] }) {
    return this.statuses.reorder(body.ids);
  }

  @Patch(':id')
  @RequirePermission('settings.lists.manage')
  update(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(UpdateLeadStatusSchema)) body: UpdateLeadStatus,
  ) {
    return this.statuses.update(id, body);
  }
}
