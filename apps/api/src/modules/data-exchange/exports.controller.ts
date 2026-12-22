import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { CreateExportSchema, ExportEntity, type CreateExport } from '@crm/contracts';
import { z } from 'zod';
import { RequirePermission } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { ExportsService } from './exports.service';

const ColumnsQuery = z
  .object({ entity: ExportEntity, locale: z.enum(['es', 'en']).default('es') })
  .strict();

/** Basta con poder exportar algo; el servicio comprueba el permiso de la entidad pedida. */
const CanExport = () =>
  RequirePermission(
    'customers.export',
    'leads.export',
    'opportunities.export',
    'proposals.export',
    'activities.export',
    'catalog.export',
    'audit.view',
  );

@Controller('exports')
export class ExportsController {
  constructor(private readonly exports: ExportsService) {}

  @Get()
  @CanExport()
  mine() {
    return this.exports.mine();
  }

  @Get('columns')
  @CanExport()
  columns(@Query(new ZodPipe(ColumnsQuery)) query: z.infer<typeof ColumnsQuery>) {
    return this.exports.columns(query.entity, query.locale);
  }

  @Post()
  @CanExport()
  create(@Body(new ZodPipe(CreateExportSchema)) body: CreateExport) {
    return this.exports.create(body);
  }

  @Get(':id')
  @CanExport()
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.exports.get(id);
  }
}
