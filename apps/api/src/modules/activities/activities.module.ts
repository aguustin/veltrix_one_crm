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
  ActivityGroupQuerySchema,
  ActivityQuerySchema,
  ActivityStatusSchema,
  CalendarQuerySchema,
  CreateActivitySchema,
  CreateActivityTemplateSchema,
  DeleteActivityQuerySchema,
  PageQuerySchema,
  UpdateActivitySchema,
  UpdateActivityTemplateSchema,
  type ActivityGroupQuery,
  type ActivityQuery,
  type CalendarQuery,
  type CreateActivity,
  type CreateActivityTemplate,
  type PageQuery,
  type SeriesScope,
  type SetActivityStatus,
  type UpdateActivity,
  type UpdateActivityTemplate,
} from '@crm/contracts';
import { z } from 'zod';
import { RequirePermission, ReadOnlyAction } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { AccessModule } from '../access/access.module';
import { AuditModule } from '../audit/audit.module';
import { TimelineModule } from '../collaboration/timeline-recorder';
import { CustomersModule } from '../customers/customers.module';
import { CustomizationModule } from '../customization/customization.module';
import { LeadsModule } from '../leads/leads.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { SalesModule } from '../sales/sales.module';
import { SettingsModule } from '../settings/settings.module';
import { ActivitiesJobs } from './activities.jobs';
import { ActivitiesService } from './activities.service';
import { ActivityAccess } from './activity-access';
import { OpportunityCloseConsumer } from './opportunity-close';
import { ProposalSentConsumer } from './proposal-sent';
import { ActivityReader } from './activity-reader';
import { ActivitySeries } from './activity-series';
import { ActivityWriter } from './activity-writer';
import { AgendaService } from './agenda.service';
import { TemplatesService } from './templates.service';

const Id = new ZodPipe(z.string().uuid());

@Controller('activities')
export class ActivitiesController {
  constructor(
    private readonly activities: ActivitiesService,
    private readonly agenda: AgendaService,
  ) {}

  @Post('query')
  @ReadOnlyAction()
  @HttpCode(200)
  @RequirePermission('activities.view')
  query(@Body(new ZodPipe(ActivityQuerySchema)) body: ActivityQuery) {
    return this.agenda.query(body);
  }

  /** Agrupación de la tabla (E8). */
  @Post('groups')
  @HttpCode(200)
  @RequirePermission('activities.view')
  groups(@Body(new ZodPipe(ActivityGroupQuerySchema)) body: ActivityGroupQuery) {
    return this.agenda.groups(body);
  }

  @Get('my-day')
  @RequirePermission('activities.view')
  myDay() {
    return this.agenda.myDay();
  }

  @Get('counts')
  @RequirePermission('activities.view')
  counts() {
    return this.agenda.counts();
  }

  @Post('calendar')
  @HttpCode(200)
  @RequirePermission('activities.view')
  calendar(@Body(new ZodPipe(CalendarQuerySchema)) body: CalendarQuery) {
    return this.agenda.calendar(body);
  }

  @Get('calendar/members')
  @RequirePermission('activities.view')
  calendarMembers() {
    return this.agenda.calendarMembers();
  }

  @Post()
  @RequirePermission('activities.create')
  create(@Body(new ZodPipe(CreateActivitySchema)) body: CreateActivity) {
    return this.activities.create(body);
  }

  @Get(':id')
  @RequirePermission('activities.view')
  get(@Param('id', Id) id: string) {
    return this.activities.get(id);
  }

  @Patch(':id')
  @RequirePermission('activities.view')
  update(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(UpdateActivitySchema)) body: UpdateActivity,
  ) {
    return this.activities.update(id, body);
  }

  @Post(':id/status')
  @HttpCode(200)
  @RequirePermission('activities.view')
  setStatus(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(ActivityStatusSchema)) body: SetActivityStatus,
  ) {
    return this.activities.setStatus(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('activities.view')
  delete(
    @Param('id', Id) id: string,
    @Query(new ZodPipe(DeleteActivityQuerySchema)) query: { scope: SeriesScope },
  ) {
    return this.activities.delete(id, query.scope);
  }

  @Post(':id/restore')
  @HttpCode(204)
  @RequirePermission('activities.view')
  restore(@Param('id', Id) id: string) {
    return this.activities.restore(id);
  }

  @Get(':id/history')
  @RequirePermission('activities.view')
  history(@Param('id', Id) id: string, @Query(new ZodPipe(PageQuerySchema)) query: PageQuery) {
    return this.agenda.history(id, query.cursor, query.limit);
  }
}

@Controller('activity-templates')
export class ActivityTemplatesController {
  constructor(private readonly templates: TemplatesService) {}

  @Get()
  @RequirePermission('activities.view', 'settings.lists.manage')
  list() {
    return this.templates.list();
  }

  @Post()
  @RequirePermission('settings.lists.manage')
  create(@Body(new ZodPipe(CreateActivityTemplateSchema)) body: CreateActivityTemplate) {
    return this.templates.create(body);
  }

  @Patch(':id')
  @RequirePermission('settings.lists.manage')
  update(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(UpdateActivityTemplateSchema)) body: UpdateActivityTemplate,
  ) {
    return this.templates.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('settings.lists.manage')
  delete(@Param('id', Id) id: string) {
    return this.templates.delete(id);
  }
}

/** Tareas, llamadas, reuniones y correos: programación, registro, repetición y agenda. */
@Module({
  imports: [
    AccessModule,
    AuditModule,
    CustomersModule,
    CustomizationModule,
    LeadsModule,
    NotificationsModule,
    SalesModule,
    SettingsModule,
    TimelineModule,
  ],
  controllers: [ActivitiesController, ActivityTemplatesController],
  providers: [
    ActivityAccess,
    OpportunityCloseConsumer,
    ProposalSentConsumer,
    ActivityReader,
    ActivityWriter,
    ActivitySeries,
    ActivitiesService,
    AgendaService,
    TemplatesService,
    ActivitiesJobs,
  ],
  exports: [ActivitiesService, ActivityAccess, ActivityReader, ActivityWriter, AgendaService],
})
export class ActivitiesModule {}
