import { Body, Controller, Get, Param, Post, Put, Res } from '@nestjs/common';
import {
  HomeLayoutSchema,
  ReportExportSchema,
  ReportFiltersSchema,
  ReportSection,
  type HomeLayout,
  type ReportExport,
  type ReportFilters,
} from '@crm/contracts';
import type { FastifyReply } from 'fastify';
import { RequirePermission } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { ReportsService } from './reports.service';

/** Inicio y Reportes (M01, M10). El alcance de cada cifra lo decide el servicio (`R-ACC`). */
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  /** Inicio: cualquier usuario con rol; sin `reports.view` sólo ve su agenda. */
  @Post('home')
  home(@Body(new ZodPipe(ReportFiltersSchema)) filters: ReportFilters) {
    return this.reports.home(filters);
  }

  @Put('home/layout')
  layout(@Body(new ZodPipe(HomeLayoutSchema)) layout: HomeLayout) {
    return this.reports.saveLayout(layout);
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
