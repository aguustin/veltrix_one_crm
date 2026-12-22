import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ConfigureImportSchema,
  CreateImportSchema,
  FixImportRowSchema,
  ImportEntity,
  ImportRowQuerySchema,
  PageQuerySchema,
  RunImportSchema,
  SaveImportTemplateSchema,
  SelectSheetSchema,
  type ConfigureImport,
  type CreateImport,
  type ImportRowQuery,
  type PageQuery,
  type RunImport,
  type SaveImportTemplate,
} from '@crm/contracts';
import { z } from 'zod';
import { RequirePermission } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { ImportsService } from './imports.service';

const Locale = z.enum(['es', 'en']).default('es');
const FieldsQuery = z.object({ entity: ImportEntity, locale: Locale }).strict();
const TemplatesQuery = z.object({ entity: ImportEntity }).strict();
const ValuesQuery = z.object({ header: z.string().min(1).max(200) }).strict();
const ReportSchema = z.object({ locale: Locale }).strict();

/** Basta con poder importar algo; el servicio comprueba el permiso de cada entidad. */
const CanImport = () =>
  RequirePermission(
    'customers.import',
    'leads.import',
    'opportunities.import',
    'activities.import',
  );

@Controller('imports')
export class ImportsController {
  constructor(private readonly imports: ImportsService) {}

  @Get()
  @CanImport()
  list(@Query(new ZodPipe(PageQuerySchema)) query: PageQuery) {
    return this.imports.list(query.cursor, query.limit);
  }

  @Get('fields')
  @CanImport()
  fields(@Query(new ZodPipe(FieldsQuery)) query: z.infer<typeof FieldsQuery>) {
    return this.imports.fields(query.entity, query.locale);
  }

  @Get('templates')
  @CanImport()
  templates(@Query(new ZodPipe(TemplatesQuery)) query: z.infer<typeof TemplatesQuery>) {
    return this.imports.templates(query.entity);
  }

  @Put('templates')
  @CanImport()
  saveTemplate(@Body(new ZodPipe(SaveImportTemplateSchema)) body: SaveImportTemplate) {
    return this.imports.saveTemplate(body);
  }

  @Delete('templates/:id')
  @HttpCode(204)
  @CanImport()
  deleteTemplate(@Param('id', ParseUUIDPipe) id: string) {
    return this.imports.deleteTemplate(id);
  }

  @Post()
  @CanImport()
  create(@Body(new ZodPipe(CreateImportSchema)) body: CreateImport) {
    return this.imports.create(body);
  }

  @Get(':id')
  @CanImport()
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.imports.get(id);
  }

  @Post(':id/complete')
  @CanImport()
  complete(@Param('id', ParseUUIDPipe) id: string) {
    return this.imports.complete(id);
  }

  @Put(':id/sheet')
  @CanImport()
  sheet(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(SelectSheetSchema)) body: { sheet: number },
  ) {
    return this.imports.selectSheet(id, body.sheet);
  }

  @Put(':id/mapping')
  @CanImport()
  configure(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(ConfigureImportSchema)) body: ConfigureImport,
  ) {
    return this.imports.configure(id, body);
  }

  @Get(':id/values')
  @CanImport()
  values(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodPipe(ValuesQuery)) query: { header: string },
  ) {
    return this.imports.values(id, query.header);
  }

  @Get(':id/rows')
  @CanImport()
  rows(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodPipe(ImportRowQuerySchema)) query: ImportRowQuery,
  ) {
    return this.imports.rows(id, query);
  }

  @Patch(':id/rows/:rowId')
  @CanImport()
  fixRow(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('rowId', ParseUUIDPipe) rowId: string,
    @Body(new ZodPipe(FixImportRowSchema)) body: { values: Record<string, string> },
  ) {
    return this.imports.fixRow(id, rowId, body.values);
  }

  @Post(':id/run')
  @CanImport()
  run(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(RunImportSchema)) body: RunImport) {
    return this.imports.run(id, body);
  }

  @Post(':id/cancel')
  @CanImport()
  cancel(@Param('id', ParseUUIDPipe) id: string) {
    return this.imports.cancel(id);
  }

  @Post(':id/undo')
  @CanImport()
  undo(@Param('id', ParseUUIDPipe) id: string) {
    return this.imports.undo(id);
  }

  @Post(':id/error-report')
  @CanImport()
  errorReport(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(ReportSchema)) body: z.infer<typeof ReportSchema>,
  ) {
    return this.imports.errorReport(id, body.locale);
  }
}
