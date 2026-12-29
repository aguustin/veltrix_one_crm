import { timingSafeEqual } from 'node:crypto';
import {
  Body,
  Controller,
  Delete,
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
  ComposeContextQuerySchema,
  ComposeEmailSchema,
  CreateEmailTemplateSchema,
  EmailTemplateQuerySchema,
  EmailThreadQuerySchema,
  ErrorCode,
  RenderTemplateSchema,
  UpdateCommunicationSettingsSchema,
  UpdateEmailLinksSchema,
  UpdateEmailTemplateSchema,
  UpdateMyMailSettingsSchema,
  type ComposeContextQuery,
  type ComposeEmail,
  type CreateEmailTemplate,
  type EmailTemplateQuery,
  type EmailThreadQuery,
  type RenderTemplate,
  type RichTextNode,
  type UpdateEmailLinks,
  type UpdateEmailTemplate,
} from '@crm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission } from '../../core/auth/access.decorators';
import { Public } from '../../core/auth/public.decorator';
import { ENV } from '../../core/config/config.module';
import type { Env } from '../../core/config/env';
import { AppError } from '../../core/errors/app-error';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { EmailsService } from './emails.service';
import { InboundService } from './inbound.service';
import { TemplatesService } from './templates.service';
import { TrackingService } from './tracking.service';

const Id = new ZodPipe(z.string().uuid());

/** Comunicación (M12, E10). Las rutas fijas van antes que las de `:id`. */
@Controller('emails')
export class EmailsController {
  constructor(private readonly emails: EmailsService) {}

  @Get()
  @RequirePermission('communication.view')
  list(@Query(new ZodPipe(EmailThreadQuerySchema)) query: EmailThreadQuery) {
    return this.emails.list(query);
  }

  @Get('compose-context')
  @RequirePermission('communication.send')
  context(@Query(new ZodPipe(ComposeContextQuerySchema)) query: ComposeContextQuery) {
    return this.emails.context(query);
  }

  @Post()
  @RequirePermission('communication.send')
  compose(@Body(new ZodPipe(ComposeEmailSchema)) body: ComposeEmail) {
    return this.emails.compose(body);
  }

  @Get(':id')
  @RequirePermission('communication.view')
  get(@Param('id', Id) id: string) {
    return this.emails.get(id);
  }

  @Patch(':id/links')
  @RequirePermission('communication.send')
  links(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(UpdateEmailLinksSchema)) body: UpdateEmailLinks,
  ) {
    return this.emails.updateLinks(id, body);
  }

  /** Cancela un envío programado. Si era el único mensaje, el hilo desaparece (respuesta vacía). */
  @Delete(':id/messages/:messageId')
  @RequirePermission('communication.send')
  async cancel(@Param('id', Id) id: string, @Param('messageId', Id) messageId: string) {
    return { thread: await this.emails.cancel(id, messageId) };
  }

  @Get(':id/attachments/:fileId')
  @RequirePermission('communication.view')
  attachment(@Param('id', Id) id: string, @Param('fileId', Id) fileId: string) {
    return this.emails.attachment(id, fileId);
  }
}

@Controller('email-templates')
export class EmailTemplatesController {
  constructor(private readonly templates: TemplatesService) {}

  @Get()
  @RequirePermission('communication.view')
  list(@Query(new ZodPipe(EmailTemplateQuerySchema)) query: EmailTemplateQuery) {
    return this.templates.list(query);
  }

  @Post('render')
  @HttpCode(200)
  @RequirePermission('communication.view')
  render(@Body(new ZodPipe(RenderTemplateSchema)) body: RenderTemplate) {
    return this.templates.render(body);
  }

  @Post()
  @RequirePermission('communication.send')
  create(@Body(new ZodPipe(CreateEmailTemplateSchema)) body: CreateEmailTemplate) {
    return this.templates.create(body);
  }

  @Get(':id')
  @RequirePermission('communication.view')
  get(@Param('id', Id) id: string) {
    return this.templates.get(id);
  }

  @Patch(':id')
  @RequirePermission('communication.send')
  update(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(UpdateEmailTemplateSchema)) body: UpdateEmailTemplate,
  ) {
    return this.templates.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('communication.send')
  delete(@Param('id', Id) id: string) {
    return this.templates.delete(id);
  }
}

@Controller('communication')
export class CommunicationSettingsController {
  constructor(private readonly emails: EmailsService) {}

  @Get('settings')
  @RequirePermission('settings.communication.manage')
  settings() {
    return this.emails.settings();
  }

  @Put('settings')
  @RequirePermission('settings.communication.manage')
  update(
    @Body(new ZodPipe(UpdateCommunicationSettingsSchema))
    body: {
      trackingEnabled: boolean;
      version: number;
    },
  ) {
    return this.emails.updateSettings(body);
  }

  /** Firma y dirección BCC de quien consulta. */
  @Get('me')
  @RequirePermission('communication.view')
  mine() {
    return this.emails.mySettings();
  }

  @Put('me')
  @RequirePermission('communication.view')
  updateMine(
    @Body(new ZodPipe(UpdateMyMailSettingsSchema)) body: { signature: RichTextNode | null },
  ) {
    return this.emails.updateMySettings(body);
  }
}

const INBOUND_SECRET_HEADER = 'x-crm-inbound-secret';
const ENVELOPE_HEADER = 'x-crm-envelope-to';

/**
 * Entrada del correo recibido (D30). Contrato genérico mientras no haya proveedor (D28): el MIME
 * completo como `message/rfc822`, el secreto compartido y, si el proveedor lo informa, los
 * destinatarios del sobre separados por coma.
 */
@Public()
@Controller('integrations/mail')
export class InboundMailController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly inbound: InboundService,
  ) {}

  @Post('inbound')
  @HttpCode(202)
  async receive(@Req() req: FastifyRequest) {
    const secret = req.headers[INBOUND_SECRET_HEADER];
    const expected = Buffer.from(this.env.MAIL_INBOUND_SECRET);
    const given = Buffer.from(typeof secret === 'string' ? secret : '');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      throw new AppError(ErrorCode.invalidSignature);
    }
    if (!Buffer.isBuffer(req.body)) throw new AppError(ErrorCode.validationFailed);
    const envelope = req.headers[ENVELOPE_HEADER];
    const to = (typeof envelope === 'string' ? envelope : '')
      .split(',')
      .map((a) => a.trim())
      .filter(Boolean)
      .slice(0, 50);
    return { status: await this.inbound.receive(req.body, to) };
  }
}

/** Píxel y clics de seguimiento (D15). Llegan desde la web pública (`/t/...`), sin sesión. */
@Public()
@Controller('tracking')
export class TrackingController {
  constructor(private readonly tracking: TrackingService) {}

  @Get('open/:token')
  async open(@Param('token') token: string, @Res() reply: FastifyReply) {
    await this.tracking.open(token).catch(() => undefined);
    void reply
      .header('content-type', 'image/gif')
      .header('cache-control', 'no-store, private')
      .send(TrackingService.PIXEL);
  }

  @Get('click/:token')
  async click(
    @Param('token') token: string,
    @Query('u') url: string,
    @Query('s') signature: string,
    @Res() reply: FastifyReply,
  ) {
    const target = await this.tracking.click(token, url, signature).catch(() => null);
    if (!target) {
      void reply.status(404).send();
      return;
    }
    void reply.header('cache-control', 'no-store, private').redirect(target, 302);
  }
}
