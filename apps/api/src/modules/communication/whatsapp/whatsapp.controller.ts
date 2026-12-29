import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  CreateWhatsAppNumberSchema,
  ErrorCode,
  SendWhatsAppSchema,
  StartWhatsAppSchema,
  UpdateWhatsAppConsentSchema,
  UpdateWhatsAppLinksSchema,
  UpdateWhatsAppNumberSchema,
  WhatsAppConversationQuerySchema,
  type CreateWhatsAppNumber,
  type SendWhatsApp,
  type StartWhatsApp,
  type UpdateWhatsAppConsent,
  type UpdateWhatsAppLinks,
  type UpdateWhatsAppNumber,
  type WhatsAppConversationQuery,
} from '@crm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission } from '../../../core/auth/access.decorators';
import { Public } from '../../../core/auth/public.decorator';
import { ENV } from '../../../core/config/config.module';
import type { Env } from '../../../core/config/env';
import { AppError } from '../../../core/errors/app-error';
import { ZodPipe } from '../../../core/validation/zod.pipe';
import { verifyMetaSignature } from './cloud-api';
import { WhatsAppInbound } from './whatsapp-inbound';
import { WhatsAppService } from './whatsapp.service';

const Id = new ZodPipe(z.string().uuid());

/** WhatsApp (E16, D35). Las rutas fijas van antes que las de `:id`. */
@Controller('whatsapp')
export class WhatsAppController {
  constructor(private readonly whatsapp: WhatsAppService) {}

  @Get('conversations')
  @RequirePermission('communication.view')
  list(@Query(new ZodPipe(WhatsAppConversationQuerySchema)) query: WhatsAppConversationQuery) {
    return this.whatsapp.list(query);
  }

  @Post('conversations')
  @RequirePermission('communication.send')
  start(@Body(new ZodPipe(StartWhatsAppSchema)) body: StartWhatsApp) {
    return this.whatsapp.start(body);
  }

  @Get('sender')
  @RequirePermission('communication.view')
  sender() {
    return this.whatsapp.sender();
  }

  @Get('numbers/:id/templates')
  @RequirePermission('communication.send')
  templates(@Param('id', Id) id: string) {
    return this.whatsapp.templates(id);
  }

  @Get('conversations/:id')
  @RequirePermission('communication.view')
  get(@Param('id', Id) id: string) {
    return this.whatsapp.get(id);
  }

  @Post('conversations/:id/messages')
  @RequirePermission('communication.send')
  send(@Param('id', Id) id: string, @Body(new ZodPipe(SendWhatsAppSchema)) body: SendWhatsApp) {
    return this.whatsapp.send(id, body);
  }

  @Patch('conversations/:id/links')
  @RequirePermission('communication.send')
  links(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(UpdateWhatsAppLinksSchema)) body: UpdateWhatsAppLinks,
  ) {
    return this.whatsapp.updateLinks(id, body);
  }

  @Put('conversations/:id/consent')
  @RequirePermission('communication.send')
  consent(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(UpdateWhatsAppConsentSchema)) body: UpdateWhatsAppConsent,
  ) {
    return this.whatsapp.updateConsent(id, body);
  }

  @Get('conversations/:id/files/:fileId')
  @RequirePermission('communication.view')
  file(@Param('id', Id) id: string, @Param('fileId', Id) fileId: string) {
    return this.whatsapp.file(id, fileId);
  }
}

/** Configuración → Comunicación: números de WhatsApp de la organización. */
@Controller('settings/whatsapp')
export class WhatsAppSettingsController {
  constructor(private readonly whatsapp: WhatsAppService) {}

  @Get()
  @RequirePermission('settings.communication.manage')
  settings() {
    return this.whatsapp.settings();
  }

  @Post('numbers')
  @RequirePermission('settings.communication.manage')
  create(@Body(new ZodPipe(CreateWhatsAppNumberSchema)) body: CreateWhatsAppNumber) {
    return this.whatsapp.createNumber(body);
  }

  @Patch('numbers/:id')
  @RequirePermission('settings.communication.manage')
  update(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(UpdateWhatsAppNumberSchema)) body: UpdateWhatsAppNumber,
  ) {
    return this.whatsapp.updateNumber(id, body);
  }

  @Post('numbers/:id/sync')
  @RequirePermission('settings.communication.manage')
  sync(@Param('id', Id) id: string) {
    return this.whatsapp.syncTemplates(id);
  }
}

/**
 * Webhook de Meta (D35). GET: verificación de la URL con el token configurado. POST: mensajes y
 * estados, firmados con el secreto de la app (X-Hub-Signature-256 sobre el cuerpo crudo).
 */
@Public()
@Controller('integrations/whatsapp')
export class WhatsAppWebhookController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly inbound: WhatsAppInbound,
  ) {}

  @Get('webhook')
  verify(@Query() query: Record<string, string | undefined>, @Res() reply: FastifyReply) {
    if (
      query['hub.mode'] === 'subscribe' &&
      query['hub.verify_token'] === this.env.WHATSAPP_VERIFY_TOKEN &&
      query['hub.challenge']
    ) {
      void reply.header('content-type', 'text/plain').send(query['hub.challenge']);
      return;
    }
    void reply.status(403).send();
  }

  @Post('webhook')
  @HttpCode(200)
  async receive(@Req() req: FastifyRequest & { rawBody?: Buffer }) {
    const signature = req.headers['x-hub-signature-256'];
    const raw = req.rawBody;
    if (
      !raw ||
      !verifyMetaSignature(
        raw,
        typeof signature === 'string' ? signature : undefined,
        this.env.WHATSAPP_APP_SECRET,
      )
    ) {
      throw new AppError(ErrorCode.invalidSignature);
    }
    await this.inbound.accept(raw);
    return { ok: true };
  }
}
