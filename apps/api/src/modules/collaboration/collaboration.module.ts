import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Module,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  CreateFileSchema,
  CreateNoteSchema,
  TimelineQuerySchema,
  UpdateNoteSchema,
  type CreateFile,
  type CreateNote,
  type TimelineQuery,
  type UpdateNote,
} from '@crm/contracts';
import { z } from 'zod';
import { RequirePermission } from '../../core/auth/access.decorators';
import { ENV } from '../../core/config/config.module';
import type { Env } from '../../core/config/env';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { AccessModule } from '../access/access.module';
import { ActivitiesModule } from '../activities/activities.module';
import { AuditModule } from '../audit/audit.module';
import { CustomersModule } from '../customers/customers.module';
import { CustomizationModule } from '../customization/customization.module';
import { LeadsModule } from '../leads/leads.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { SalesModule } from '../sales/sales.module';
import { FilesService } from './files.service';
import { NotesService } from './notes.service';
import { RecordAccessResolver } from './record-access';
import { leadRef, opportunityRef, partyRef } from './record-key';
import { ClamAvScanner, FILE_SCANNER, NoopScanner, OBJECT_STORAGE, S3Storage } from './storage';
import { TimelineModule } from './timeline-recorder';
import { TimelineService } from './timeline.service';

const Id = new ZodPipe(z.string().uuid());
/** Notas y archivos por id: el acceso lo decide el cliente, lead u oportunidad vinculado. */
const VIEW = ['customers.view', 'leads.view', 'opportunities.view'] as const;

/** El acceso efectivo lo decide el registro vinculado; el decorador sólo descarta a quien no ve ninguno. */
@Controller()
export class CollaborationController {
  constructor(
    private readonly timeline: TimelineService,
    private readonly notes: NotesService,
    private readonly files: FilesService,
  ) {}

  @Get('customers/:id/timeline')
  @RequirePermission('customers.view')
  list(@Param('id', Id) id: string, @Query(new ZodPipe(TimelineQuerySchema)) query: TimelineQuery) {
    return this.timeline.list(partyRef(id), query);
  }

  @Get('leads/:id/timeline')
  @RequirePermission('leads.view')
  leadTimeline(
    @Param('id', Id) id: string,
    @Query(new ZodPipe(TimelineQuerySchema)) query: TimelineQuery,
  ) {
    return this.timeline.list(leadRef(id), query);
  }

  @Get('opportunities/:id/timeline')
  @RequirePermission('opportunities.view')
  opportunityTimeline(
    @Param('id', Id) id: string,
    @Query(new ZodPipe(TimelineQuerySchema)) query: TimelineQuery,
  ) {
    return this.timeline.list(opportunityRef(id), query);
  }

  @Get('customers/:id/notes/pinned')
  @RequirePermission('customers.view')
  pinned(@Param('id', Id) id: string) {
    return this.notes.pinned(partyRef(id));
  }

  @Get('leads/:id/notes/pinned')
  @RequirePermission('leads.view')
  leadPinned(@Param('id', Id) id: string) {
    return this.notes.pinned(leadRef(id));
  }

  @Get('opportunities/:id/notes/pinned')
  @RequirePermission('opportunities.view')
  opportunityPinned(@Param('id', Id) id: string) {
    return this.notes.pinned(opportunityRef(id));
  }

  @Post('customers/:id/notes')
  @RequirePermission('customers.edit')
  createNote(@Param('id', Id) id: string, @Body(new ZodPipe(CreateNoteSchema)) body: CreateNote) {
    return this.notes.create(partyRef(id), body);
  }

  @Post('leads/:id/notes')
  @RequirePermission('leads.edit')
  createLeadNote(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(CreateNoteSchema)) body: CreateNote,
  ) {
    return this.notes.create(leadRef(id), body);
  }

  @Post('opportunities/:id/notes')
  @RequirePermission('opportunities.edit')
  createOpportunityNote(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(CreateNoteSchema)) body: CreateNote,
  ) {
    return this.notes.create(opportunityRef(id), body);
  }

  @Patch('notes/:id')
  @RequirePermission(...VIEW)
  updateNote(@Param('id', Id) id: string, @Body(new ZodPipe(UpdateNoteSchema)) body: UpdateNote) {
    return this.notes.update(id, body);
  }

  @Delete('notes/:id')
  @HttpCode(204)
  @RequirePermission(...VIEW)
  deleteNote(@Param('id', Id) id: string) {
    return this.notes.delete(id);
  }

  @Post('notes/:id/restore')
  @HttpCode(204)
  @RequirePermission(...VIEW)
  restoreNote(@Param('id', Id) id: string) {
    return this.notes.restore(id);
  }

  @Get('customers/:id/files')
  @RequirePermission('customers.view')
  listFiles(@Param('id', Id) id: string) {
    return this.files.list(partyRef(id));
  }

  @Get('leads/:id/files')
  @RequirePermission('leads.view')
  listLeadFiles(@Param('id', Id) id: string) {
    return this.files.list(leadRef(id));
  }

  @Get('opportunities/:id/files')
  @RequirePermission('opportunities.view')
  listOpportunityFiles(@Param('id', Id) id: string) {
    return this.files.list(opportunityRef(id));
  }

  @Post('customers/:id/files')
  @RequirePermission('customers.edit')
  createFile(@Param('id', Id) id: string, @Body(new ZodPipe(CreateFileSchema)) body: CreateFile) {
    return this.files.create(partyRef(id), body);
  }

  @Post('leads/:id/files')
  @RequirePermission('leads.edit')
  createLeadFile(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(CreateFileSchema)) body: CreateFile,
  ) {
    return this.files.create(leadRef(id), body);
  }

  @Post('opportunities/:id/files')
  @RequirePermission('opportunities.edit')
  createOpportunityFile(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(CreateFileSchema)) body: CreateFile,
  ) {
    return this.files.create(opportunityRef(id), body);
  }

  @Post('files/:id/complete')
  @RequirePermission('customers.edit', 'leads.edit', 'opportunities.edit')
  completeFile(@Param('id', Id) id: string) {
    return this.files.complete(id);
  }

  @Get('files/:id/download')
  @RequirePermission(...VIEW)
  download(@Param('id', Id) id: string) {
    return this.files.download(id);
  }

  @Delete('files/:id')
  @HttpCode(204)
  @RequirePermission(...VIEW)
  deleteFile(@Param('id', Id) id: string) {
    return this.files.delete(id);
  }

  @Post('files/:id/restore')
  @HttpCode(204)
  @RequirePermission(...VIEW)
  restoreFile(@Param('id', Id) id: string) {
    return this.files.restore(id);
  }
}

/** Línea de tiempo, notas y documentos. */
@Module({
  imports: [
    AccessModule,
    ActivitiesModule,
    AuditModule,
    CustomizationModule,
    CustomersModule,
    LeadsModule,
    NotificationsModule,
    SalesModule,
    TimelineModule,
  ],
  controllers: [CollaborationController],
  providers: [
    RecordAccessResolver,
    NotesService,
    FilesService,
    TimelineService,
    { provide: OBJECT_STORAGE, inject: [ENV], useFactory: (env: Env) => new S3Storage(env) },
    {
      provide: FILE_SCANNER,
      inject: [ENV],
      useFactory: (env: Env) =>
        env.FILE_SCANNER === 'clamav'
          ? new ClamAvScanner(env.CLAMAV_HOST, env.CLAMAV_PORT)
          : new NoopScanner(),
    },
  ],
  exports: [FilesService, RecordAccessResolver, OBJECT_STORAGE, FILE_SCANNER],
})
export class CollaborationModule {}
