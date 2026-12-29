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
  CreateApiClientSchema,
  CreateWebhookSchema,
  UpdateApiClientSchema,
  UpdateWebhookSchema,
  WebhookDeliveryQuerySchema,
  type CreateApiClient,
  type CreateWebhook,
  type UpdateApiClient,
  type UpdateWebhook,
} from '@crm/contracts';
import { z } from 'zod';
import { RequirePermission } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { AccessModule } from '../access/access.module';
import { AuditModule } from '../audit/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PlatformModule } from '../platform/platform.module';
import { ApiClientsService } from './api-clients.service';
import { WebhookDispatcher } from './webhook-dispatcher';
import { WebhooksService } from './webhooks.service';

const Id = new ZodPipe(z.string().uuid());

/** Configuración → Integraciones (E14): clientes de API y webhooks. */
@Controller('settings/integrations')
@RequirePermission('settings.integrations.manage')
export class IntegrationsController {
  constructor(
    private readonly clients: ApiClientsService,
    private readonly webhooks: WebhooksService,
  ) {}

  @Get()
  status() {
    return this.clients.status();
  }

  @Get('clients')
  listClients() {
    return this.clients.list();
  }

  @Post('clients')
  createClient(@Body(new ZodPipe(CreateApiClientSchema)) body: CreateApiClient) {
    return this.clients.create(body);
  }

  @Patch('clients/:id')
  updateClient(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(UpdateApiClientSchema)) body: UpdateApiClient,
  ) {
    return this.clients.update(id, body);
  }

  @Post('clients/:id/revoke')
  @HttpCode(200)
  revokeClient(@Param('id', Id) id: string) {
    return this.clients.revoke(id);
  }

  @Get('webhooks')
  listWebhooks() {
    return this.webhooks.list();
  }

  @Post('webhooks')
  createWebhook(@Body(new ZodPipe(CreateWebhookSchema)) body: CreateWebhook) {
    return this.webhooks.create(body);
  }

  @Patch('webhooks/:id')
  updateWebhook(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(UpdateWebhookSchema)) body: UpdateWebhook,
  ) {
    return this.webhooks.update(id, body);
  }

  @Delete('webhooks/:id')
  @HttpCode(204)
  deleteWebhook(@Param('id', Id) id: string) {
    return this.webhooks.remove(id);
  }

  @Post('webhooks/:id/rotate-secret')
  @HttpCode(200)
  rotateSecret(@Param('id', Id) id: string) {
    return this.webhooks.rotateSecret(id);
  }

  @Post('webhooks/:id/ping')
  @HttpCode(202)
  ping(@Param('id', Id) id: string) {
    return this.webhooks.ping(id);
  }

  @Get('webhooks/:id/deliveries')
  deliveries(
    @Param('id', Id) id: string,
    @Query(new ZodPipe(WebhookDeliveryQuerySchema))
    query: z.infer<typeof WebhookDeliveryQuerySchema>,
  ) {
    return this.webhooks.deliveries(id, query);
  }

  @Post('webhooks/:id/deliveries/:deliveryId/redeliver')
  @HttpCode(202)
  redeliver(@Param('id', Id) id: string, @Param('deliveryId', Id) deliveryId: string) {
    return this.webhooks.redeliver(id, deliveryId);
  }
}

@Module({
  imports: [AccessModule, AuditModule, NotificationsModule, PlatformModule],
  controllers: [IntegrationsController],
  providers: [ApiClientsService, WebhooksService, WebhookDispatcher],
  exports: [WebhookDispatcher],
})
export class IntegrationsModule {}
