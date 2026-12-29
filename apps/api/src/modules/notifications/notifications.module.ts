import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Module,
  Param,
  Post,
  Put,
  Query,
  Sse,
  type MessageEvent,
} from '@nestjs/common';
import {
  MarkNotificationSchema,
  NotificationQuerySchema,
  PushSubscribeSchema,
  PushUnsubscribeSchema,
  SnoozeNotificationSchema,
  UpdateNotificationPreferencesSchema,
  UpdateNotificationScheduleSchema,
  type NotificationQuery,
  type PushSubscribe,
  type PushUnsubscribe,
  type SnoozeNotification,
  type UpdateNotificationPreferences,
  type UpdateNotificationSchedule,
} from '@crm/contracts';
import { map, merge, takeUntil, timer, type Observable } from 'rxjs';
import { z } from 'zod';
import { AnyMember, RequirePermission } from '../../core/auth/access.decorators';
import { requestContext } from '../../core/context/request-context';
import { Realtime } from '../../core/realtime/realtime';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { AccessModule } from '../access/access.module';
import { AuditModule } from '../audit/audit.module';
import { CustomersModule } from '../customers/customers.module';
import { CustomizationModule } from '../customization/customization.module';
import { LeadsModule } from '../leads/leads.module';
import { SalesModule } from '../sales/sales.module';
import { SettingsModule } from '../settings/settings.module';
import { NotificationsJobs } from './notifications.jobs';
import { NotificationsService } from './notifications.service';
import { Notifier } from './notifier';
import { MentionService } from './mentions';
import { PushSender } from './push';

const Id = new ZodPipe(z.string().uuid());
const Preferences = new ZodPipe(UpdateNotificationPreferencesSchema);

const HEARTBEAT_MS = 25_000;
/** El navegador se reconecta solo: así se vuelve a comprobar la sesión y el acceso. */
const STREAM_MAX_MS = 10 * 60 * 1000;

@Controller()
export class NotificationsController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly realtime: Realtime,
  ) {}

  @Sse('stream')
  @AnyMember()
  stream(): Observable<MessageEvent> {
    const { organizationId, memberId } = requestContext.require();
    return merge(
      timer(0, HEARTBEAT_MS).pipe(map(() => ({ type: 'ping', data: 'ok' }))),
      this.realtime
        .of(organizationId as string, memberId as string)
        .pipe(map((signal) => ({ type: signal, data: 'changed' }))),
    ).pipe(takeUntil(timer(STREAM_MAX_MS)));
  }

  @Get('notifications')
  @AnyMember()
  list(@Query(new ZodPipe(NotificationQuerySchema)) query: NotificationQuery) {
    return this.notifications.list(query);
  }

  @Get('notifications/unread')
  @AnyMember()
  unread() {
    return this.notifications.unread();
  }

  @Post('notifications/read-all')
  @HttpCode(204)
  @AnyMember()
  markAll() {
    return this.notifications.markAll();
  }

  @Put('notifications/:id/read')
  @HttpCode(204)
  @AnyMember()
  mark(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(MarkNotificationSchema)) body: { read: boolean },
  ) {
    return this.notifications.mark(id, body.read);
  }

  @Put('notifications/:id/snooze')
  @HttpCode(204)
  @AnyMember()
  snooze(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(SnoozeNotificationSchema)) body: SnoozeNotification,
  ) {
    return this.notifications.snooze(id, body);
  }

  @Put('me/notification-schedule')
  @AnyMember()
  updateSchedule(
    @Body(new ZodPipe(UpdateNotificationScheduleSchema)) body: UpdateNotificationSchedule,
  ) {
    return this.notifications.updateSchedule(body);
  }

  @Get('me/push')
  @AnyMember()
  pushConfig() {
    return this.notifications.pushConfig();
  }

  @Post('me/push-subscriptions')
  @HttpCode(204)
  @AnyMember()
  subscribe(@Body(new ZodPipe(PushSubscribeSchema)) body: PushSubscribe) {
    return this.notifications.subscribe(body, requestContext.get()?.userAgent ?? null);
  }

  @Delete('me/push-subscriptions')
  @HttpCode(204)
  @AnyMember()
  unsubscribe(@Body(new ZodPipe(PushUnsubscribeSchema)) body: PushUnsubscribe) {
    return this.notifications.unsubscribe(body.endpoint);
  }

  @Get('me/notification-preferences')
  @AnyMember()
  mine() {
    return this.notifications.mine();
  }

  @Put('me/notification-preferences')
  @AnyMember()
  updateMine(@Body(Preferences) body: UpdateNotificationPreferences) {
    return this.notifications.updateMine(body);
  }

  @Get('settings/notifications')
  @RequirePermission('settings.organization.manage')
  defaults() {
    return this.notifications.defaults();
  }

  @Put('settings/notifications')
  @RequirePermission('settings.organization.manage')
  updateDefaults(@Body(Preferences) body: UpdateNotificationPreferences) {
    return this.notifications.updateDefaults(body);
  }
}

/** Bandeja, preferencias, señales en tiempo real y correos de aviso. */
@Module({
  imports: [
    AccessModule,
    AuditModule,
    CustomersModule,
    CustomizationModule,
    LeadsModule,
    SalesModule,
    SettingsModule,
  ],
  controllers: [NotificationsController],
  providers: [Notifier, NotificationsService, NotificationsJobs, PushSender, MentionService],
  exports: [Notifier, MentionService],
})
export class NotificationsModule {}
