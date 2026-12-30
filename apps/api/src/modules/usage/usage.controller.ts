import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { RecordUsageSchema, type RecordUsage } from '@crm/contracts';
import { AnyMember } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { UsageService } from './usage.service';

/** E19: contadores de uso de la PWA, agregados (sin personas ni registros). */
@Controller('usage')
export class UsageController {
  constructor(private readonly usage: UsageService) {}

  @Post('events')
  @HttpCode(204)
  @AnyMember()
  record(@Body(new ZodPipe(RecordUsageSchema)) body: RecordUsage) {
    return this.usage.record(body);
  }
}
