import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Res } from '@nestjs/common';
import {
  HomeLayoutSchema,
  RunBuilderSchema,
  SaveSavedReportSchema,
  type RunBuilder,
  type SaveSavedReport,
  ReportExportSchema,
  ReportFiltersSchema,
  ReportSection,
  type HomeLayout,
  type ReportExport,
  type ReportFilters,
} from '@crm/contracts';
import type { FastifyReply } from 'fastify';
import { RequirePermission } from '../../core/auth/access.decorators';
import { z } from 'zod';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { ReportsService } from './reports.service';
import { SavedReportsService } from './saved-reports.service';

const Id = new ZodPipe(z.string().uuid());
const RoleLayoutBody = new ZodPipe(z.object({ layout: HomeLayoutSchema.nullable() }).strict());

/** Inicio y Reportes (M01, M10). El alcance de cada cifra lo decide el servicio (`R-ACC`). */
@Controller('reports')
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly saved: SavedReportsService,
  ) {}

  /** Inicio: cualquier usuario con rol; sin `reports.view` sólo ve su agenda. */
  @Post('home')
  home(@Body(new ZodPipe(ReportFiltersSchema)) filters: ReportFilters) {
    return this.reports.home(filters);
  }

  @Put('home/layout')
  layout(@Body(new ZodPipe(HomeLayoutSchema)) layout: HomeLayout) {
    return this.reports.saveLayout(layout);
  }

  @Delete('home/layout')
  @HttpCode(204)
  resetLayout() {
    return this.reports.resetLayout();
  }

  /** Tablero por defecto de un rol (E12). */
  @Get('home/roles/:roleId/layout')
  @RequirePermission('settings.views.manage')
  roleLayout(@Param('roleId', Id) roleId: string) {
    return this.reports.roleLayout(roleId);
  }

  @Put('home/roles/:roleId/layout')
  @RequirePermission('settings.views.manage')
  saveRoleLayout(
    @Param('roleId', Id) roleId: string,
    @Body(RoleLayoutBody) body: { layout: HomeLayout | null },
  ) {
    return this.reports.saveRoleLayout(roleId, body.layout);
  }

  /** Constructor acotado: ejecuta una definición sin guardarla. */
  @Post('builder')
  @HttpCode(200)
  @RequirePermission('reports.view')
  builder(@Body(new ZodPipe(RunBuilderSchema)) body: RunBuilder) {
    const parsed = RunBuilderSchema.parse(body);
    return this.reports.builder(parsed.definition, parsed.filters);
  }

  @Get('saved')
  @RequirePermission('reports.view')
  async listSaved() {
    return { items: await this.saved.list() };
  }

  @Get('saved/:id')
  @RequirePermission('reports.view')
  getSaved(@Param('id', Id) id: string) {
    return this.saved.get(id);
  }

  @Post('saved')
  @RequirePermission('reports.view')
  createSaved(@Body(new ZodPipe(SaveSavedReportSchema)) body: SaveSavedReport) {
    return this.saved.save(null, SaveSavedReportSchema.parse(body));
  }

  @Put('saved/:id')
  @RequirePermission('reports.view')
  updateSaved(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(SaveSavedReportSchema)) body: SaveSavedReport,
  ) {
    return this.saved.save(id, SaveSavedReportSchema.parse(body));
  }

  @Delete('saved/:id')
  @HttpCode(204)
  @RequirePermission('reports.view')
  deleteSaved(@Param('id', Id) id: string) {
    return this.saved.delete(id);
  }

  @Post('export')
  @RequirePermission('reports.view')
  async export(
    @Body(new ZodPipe(ReportExportSchema)) input: ReportExport,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const file = await this.reports.export(input);
    reply
      .header('content-type', file.type)
      .header(
        'content-disposition',
        `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
      )
      .header('cache-control', 'no-store');
    return file.body;
  }

  @Get('sections')
  @RequirePermission('reports.view')
  sections() {
    return { items: ReportSection.options };
  }

  @Post(':section')
  @RequirePermission('reports.view')
  section(
    @Param('section', new ZodPipe(ReportSection)) section: ReportSection,
    @Body(new ZodPipe(ReportFiltersSchema)) filters: ReportFilters,
  ) {
    return this.reports.section(section, filters);
  }
}
