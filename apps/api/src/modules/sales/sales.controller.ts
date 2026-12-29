import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import {
  AddOpportunityContactSchema,
  ArchivePipelineSchema,
  BulkOpportunitiesSchema,
  ChangePipelineSchema,
  CreateOpportunitySchema,
  CreatePipelineSchema,
  CreateStageSchema,
  DeleteStageSchema,
  ForecastQuerySchema,
  ForecastAdjustSchema,
  ForecastCellQuerySchema,
  type ForecastAdjust,
  type ForecastCellQuery,
  LoseOpportunitySchema,
  MoveStageSchema,
  OpportunityBoardQuerySchema,
  OpportunityGroupQuerySchema,
  OpportunityQuerySchema,
  PageQuerySchema,
  PipelineSummaryQuerySchema,
  ReopenOpportunitySchema,
  ReorderSchema,
  TransferOpportunitySchema,
  UpdateOpportunityContactSchema,
  UpdateOpportunitySchema,
  UpdatePipelineSchema,
  UpdateStageSchema,
  WinOpportunitySchema,
  type AddOpportunityContact,
  type ArchivePipeline,
  type BulkOpportunities,
  type ChangePipeline,
  type CreateOpportunity,
  type CreatePipeline,
  type CreateStage,
  type DeleteStage,
  type ForecastQuery,
  type LoseOpportunity,
  type MoveStage,
  type OpportunityBoardQuery,
  type OpportunityGroupQuery,
  type OpportunityQuery,
  type PageQuery,
  type PipelineSummaryQuery,
  type ReopenOpportunity,
  type TransferOpportunity,
  type UpdateOpportunity,
  type UpdatePipeline,
  type UpdateStage,
  type WinOpportunity,
} from '@crm/contracts';
import { z } from 'zod';
import { RequirePermission, ReadOnlyAction } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { OpportunitiesService } from './opportunities.service';
import { PipelinesService } from './pipelines.service';
import { SalesAnalyticsService } from './sales-analytics.service';
import { SalesJobs } from './sales.jobs';

const Id = new ZodPipe(z.string().uuid());

/** Las rutas fijas van antes que las de `:id`. */
@Controller('opportunities')
export class OpportunitiesController {
  constructor(
    private readonly opportunities: OpportunitiesService,
    private readonly analytics: SalesAnalyticsService,
    private readonly jobs: SalesJobs,
  ) {}

  @Post('query')
  @ReadOnlyAction()
  @HttpCode(200)
  @RequirePermission('opportunities.view')
  query(@Body(new ZodPipe(OpportunityQuerySchema)) body: OpportunityQuery) {
    return this.opportunities.query(body);
  }

  /** Agrupación de la tabla (E8). */
  @Post('groups')
  @HttpCode(200)
  @RequirePermission('opportunities.view')
  groups(@Body(new ZodPipe(OpportunityGroupQuerySchema)) body: OpportunityGroupQuery) {
    return this.opportunities.groups(body);
  }

  @Post('board')
  @HttpCode(200)
  @RequirePermission('opportunities.view')
  board(@Body(new ZodPipe(OpportunityBoardQuerySchema)) body: OpportunityBoardQuery) {
    return this.opportunities.board(body);
  }

  @Post('pipeline-summary')
  @HttpCode(200)
  @RequirePermission('opportunities.view')
  pipelineSummary(@Body(new ZodPipe(PipelineSummaryQuerySchema)) body: PipelineSummaryQuery) {
    return this.analytics.pipeline(body);
  }

  @Get('forecast')
  @RequirePermission('opportunities.view')
  forecast(@Query(new ZodPipe(ForecastQuerySchema)) query: ForecastQuery) {
    return this.analytics.forecast(query);
  }

  @Post('forecast/adjustments')
  @RequirePermission('forecast.adjust')
  adjustForecast(@Body(new ZodPipe(ForecastAdjustSchema)) body: ForecastAdjust) {
    return this.analytics.adjust(body);
  }

  @Get('forecast/adjustments')
  @RequirePermission('opportunities.view')
  forecastAdjustments(@Query(new ZodPipe(ForecastCellQuerySchema)) query: ForecastCellQuery) {
    return this.analytics.adjustments(query).then((items) => ({ items }));
  }

  @Get('forecast/history')
  @RequirePermission('opportunities.view')
  forecastHistory(@Query(new ZodPipe(ForecastCellQuerySchema)) query: ForecastCellQuery) {
    return this.analytics.history(query);
  }

  @Post()
  @RequirePermission('opportunities.create')
  create(@Body(new ZodPipe(CreateOpportunitySchema)) body: CreateOpportunity) {
    return this.opportunities.create(body);
  }

  /** Cada acción comprueba su permiso oportunidad por oportunidad. */
  @Post('bulk')
  @HttpCode(200)
  @RequirePermission('opportunities.edit', 'opportunities.assign', 'opportunities.delete')
  bulk(@Body(new ZodPipe(BulkOpportunitiesSchema)) body: BulkOpportunities) {
    return this.opportunities.bulk(body);
  }

  @Get('trash')
  @RequirePermission('opportunities.delete')
  trash() {
    return this.jobs.trash();
  }

  @Delete('trash/:id')
  @HttpCode(204)
  @RequirePermission('opportunities.delete')
  purge(@Param('id', Id) id: string) {
    return this.jobs.purgeOne(id);
  }

  @Get(':id')
  @RequirePermission('opportunities.view')
  get(@Param('id', Id) id: string) {
    return this.opportunities.get(id);
  }

  @Patch(':id')
  @RequirePermission('opportunities.edit')
  update(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(UpdateOpportunitySchema)) body: UpdateOpportunity,
  ) {
    return this.opportunities.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('opportunities.delete')
  delete(@Param('id', Id) id: string) {
    return this.opportunities.delete(id);
  }

  @Post(':id/restore')
  @HttpCode(204)
  @RequirePermission('opportunities.delete')
  restore(@Param('id', Id) id: string) {
    return this.opportunities.restore(id);
  }

  @Post(':id/transfer')
  @HttpCode(204)
  @RequirePermission('opportunities.assign')
  transfer(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(TransferOpportunitySchema)) body: TransferOpportunity,
  ) {
    return this.opportunities.transfer(id, body);
  }

  @Post(':id/stage')
  @HttpCode(200)
  @RequirePermission('opportunities.edit')
  moveStage(@Param('id', Id) id: string, @Body(new ZodPipe(MoveStageSchema)) body: MoveStage) {
    return this.opportunities.moveStage(id, body);
  }

  @Post(':id/pipeline')
  @HttpCode(200)
  @RequirePermission('opportunities.edit')
  changePipeline(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(ChangePipelineSchema)) body: ChangePipeline,
  ) {
    return this.opportunities.changePipeline(id, body);
  }

  @Post(':id/win')
  @HttpCode(200)
  @RequirePermission('opportunities.edit')
  win(@Param('id', Id) id: string, @Body(new ZodPipe(WinOpportunitySchema)) body: WinOpportunity) {
    return this.opportunities.win(id, body);
  }

  @Post(':id/lose')
  @HttpCode(200)
  @RequirePermission('opportunities.edit')
  lose(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(LoseOpportunitySchema)) body: LoseOpportunity,
  ) {
    return this.opportunities.lose(id, body);
  }

  @Post(':id/reopen')
  @HttpCode(200)
  @RequirePermission('opportunities.reopen')
  reopen(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(ReopenOpportunitySchema)) body: ReopenOpportunity,
  ) {
    return this.opportunities.reopen(id, body);
  }

  @Post(':id/duplicate')
  @RequirePermission('opportunities.create')
  duplicate(@Param('id', Id) id: string) {
    return this.opportunities.duplicate(id);
  }

  @Post(':id/contacts')
  @HttpCode(200)
  @RequirePermission('opportunities.edit')
  addContact(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(AddOpportunityContactSchema)) body: AddOpportunityContact,
  ) {
    return this.opportunities.addContact(id, body);
  }

  @Patch(':id/contacts/:contactId')
  @RequirePermission('opportunities.edit')
  updateContact(
    @Param('id', Id) id: string,
    @Param('contactId', Id) contactId: string,
    @Body(new ZodPipe(UpdateOpportunityContactSchema)) body: { roleId: string | null },
  ) {
    return this.opportunities.updateContact(id, contactId, body.roleId);
  }

  @Delete(':id/contacts/:contactId')
  @RequirePermission('opportunities.edit')
  removeContact(@Param('id', Id) id: string, @Param('contactId', Id) contactId: string) {
    return this.opportunities.removeContact(id, contactId);
  }

  @Get(':id/stages')
  @RequirePermission('opportunities.view')
  stages(@Param('id', Id) id: string) {
    return this.opportunities.stages(id);
  }

  @Get(':id/history')
  @RequirePermission('audit.view')
  history(@Param('id', Id) id: string, @Query(new ZodPipe(PageQuerySchema)) query: PageQuery) {
    return this.opportunities.history(id, query.cursor, query.limit);
  }
}

/** Pipelines y etapas (Configuración › Pipelines). */
@Controller('settings/pipelines')
export class PipelinesController {
  constructor(private readonly pipelines: PipelinesService) {}

  @Get()
  @RequirePermission('settings.pipelines.manage')
  list() {
    return this.pipelines.list();
  }

  @Post()
  @RequirePermission('settings.pipelines.manage')
  create(@Body(new ZodPipe(CreatePipelineSchema)) body: CreatePipeline) {
    return this.pipelines.create(body);
  }

  @Post('reorder')
  @HttpCode(200)
  @RequirePermission('settings.pipelines.manage')
  reorder(@Body(new ZodPipe(ReorderSchema)) body: { ids: string[] }) {
    return this.pipelines.reorder(body.ids);
  }

  @Patch('stages/:stageId')
  @RequirePermission('settings.pipelines.manage')
  updateStage(
    @Param('stageId', Id) stageId: string,
    @Body(new ZodPipe(UpdateStageSchema)) body: UpdateStage,
  ) {
    return this.pipelines.updateStage(stageId, body);
  }

  @Post('stages/:stageId/delete')
  @HttpCode(200)
  @RequirePermission('settings.pipelines.manage')
  deleteStage(
    @Param('stageId', Id) stageId: string,
    @Body(new ZodPipe(DeleteStageSchema)) body: DeleteStage,
  ) {
    return this.pipelines.deleteStage(stageId, body);
  }

  @Patch(':id')
  @RequirePermission('settings.pipelines.manage')
  update(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(UpdatePipelineSchema)) body: UpdatePipeline,
  ) {
    return this.pipelines.update(id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @RequirePermission('settings.pipelines.manage')
  archive(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(ArchivePipelineSchema)) body: ArchivePipeline,
  ) {
    return this.pipelines.archive(id, body);
  }

  @Post(':id/unarchive')
  @HttpCode(200)
  @RequirePermission('settings.pipelines.manage')
  unarchive(@Param('id', Id) id: string) {
    return this.pipelines.unarchive(id);
  }

  @Post(':id/stages')
  @RequirePermission('settings.pipelines.manage')
  createStage(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(CreateStageSchema)) body: CreateStage,
  ) {
    return this.pipelines.createStage(id, body);
  }

  @Post(':id/stages/reorder')
  @HttpCode(200)
  @RequirePermission('settings.pipelines.manage')
  reorderStages(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(ReorderSchema)) body: { ids: string[] },
  ) {
    return this.pipelines.reorderStages(id, body.ids);
  }
}
