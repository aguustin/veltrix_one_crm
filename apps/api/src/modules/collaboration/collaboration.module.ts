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
import { ActivitiesModule } from '../activities/activities.module';
import { AuditModule } from '../audit/audit.module';
import { CustomersModule } from '../customers/customers.module';
import { CustomizationModule } from '../customization/customization.module';
import { FilesService } from './files.service';
import { NotesService } from './notes.service';
import { ClamAvScanner, FILE_SCANNER, NoopScanner, OBJECT_STORAGE, S3Storage } from './storage';
import { TimelineModule } from './timeline-recorder';
import { TimelineService } from './timeline.service';

const Id = new ZodPipe(z.string().uuid());

/** El acceso efectivo lo decide el registro vinculado; el decorador sólo descarta a quien no ve clientes. */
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
    return this.timeline.list(id, query);
  }

  @Get('customers/:id/notes/pinned')
  @RequirePermission('customers.view')
  pinned(@Param('id', Id) id: string) {
    return this.notes.pinned(id);
  }

  @Post('customers/:id/notes')
  @RequirePermission('customers.edit')
  createNote(@Param('id', Id) id: string, @Body(new ZodPipe(CreateNoteSchema)) body: CreateNote) {
    return this.notes.create(id, body);
  }

  @Patch('notes/:id')
  @RequirePermission('customers.view')
  updateNote(@Param('id', Id) id: string, @Body(new ZodPipe(UpdateNoteSchema)) body: UpdateNote) {
    return this.notes.update(id, body);
  }

  @Delete('notes/:id')
  @HttpCode(204)
  @RequirePermission('customers.view')
  deleteNote(@Param('id', Id) id: string) {
    return this.notes.delete(id);
  }

  @Post('notes/:id/restore')
  @HttpCode(204)
  @RequirePermission('customers.view')
  restoreNote(@Param('id', Id) id: string) {
    return this.notes.restore(id);
  }

  @Get('customers/:id/files')
  @RequirePermission('customers.view')
  listFiles(@Param('id', Id) id: string) {
    return this.files.list(id);
  }

  @Post('customers/:id/files')
  @RequirePermission('customers.edit')
  createFile(@Param('id', Id) id: string, @Body(new ZodPipe(CreateFileSchema)) body: CreateFile) {
    return this.files.create(id, body);
  }

  @Post('files/:id/complete')
  @RequirePermission('customers.edit')
  completeFile(@Param('id', Id) id: string) {
    return this.files.complete(id);
  }

  @Get('files/:id/download')
  @RequirePermission('customers.view')
  download(@Param('id', Id) id: string) {
    return this.files.download(id);
  }

  @Delete('files/:id')
  @HttpCode(204)
  @RequirePermission('customers.view')
  deleteFile(@Param('id', Id) id: string) {
    return this.files.delete(id);
  }

  @Post('files/:id/restore')
  @HttpCode(204)
  @RequirePermission('customers.view')
  restoreFile(@Param('id', Id) id: string) {
    return this.files.restore(id);
  }
}

/** Línea de tiempo, notas y documentos. */
@Module({
  imports: [ActivitiesModule, AuditModule, CustomizationModule, CustomersModule, TimelineModule],
  controllers: [CollaborationController],
  providers: [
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
  exports: [FilesService],
})
export class CollaborationModule {}
