import { Body, Controller, Delete, Get, HttpCode, Post, Put } from '@nestjs/common';
import {
  CompleteMailboxConnectSchema,
  StartMailboxConnectSchema,
  UpdateMailboxSchema,
  type CompleteMailboxConnect,
  type StartMailboxConnect,
  type UpdateMailbox,
} from '@crm/contracts';
import { RequirePermission } from '../../../core/auth/access.decorators';
import { ZodPipe } from '../../../core/validation/zod.pipe';
import { MailboxService } from './mailbox.service';

/** Buzón de Gmail u Outlook de quien consulta (E15). */
@Controller('communication/me/mailbox')
export class MailboxController {
  constructor(private readonly mailbox: MailboxService) {}

  @Get()
  @RequirePermission('communication.send')
  mine() {
    return this.mailbox.my();
  }

  /** Devuelve la dirección del proveedor a la que va el navegador para autorizar. */
  @Post('connect')
  @HttpCode(200)
  @RequirePermission('communication.send')
  connect(@Body(new ZodPipe(StartMailboxConnectSchema)) body: StartMailboxConnect) {
    return this.mailbox.start(body.provider);
  }

  /** La web lo llama con el código y el `state` con los que volvió el proveedor. */
  @Post('complete')
  @HttpCode(200)
  @RequirePermission('communication.send')
  complete(@Body(new ZodPipe(CompleteMailboxConnectSchema)) body: CompleteMailboxConnect) {
    return this.mailbox.complete(body);
  }

  @Put()
  @RequirePermission('communication.send')
  update(@Body(new ZodPipe(UpdateMailboxSchema)) body: UpdateMailbox) {
    return this.mailbox.update(body);
  }

  @Delete()
  @HttpCode(204)
  @RequirePermission('communication.send')
  async disconnect() {
    await this.mailbox.disconnect();
  }
}
