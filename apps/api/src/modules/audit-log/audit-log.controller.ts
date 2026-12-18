import { Controller, Get, Query } from '@nestjs/common';
import { AuditQuerySchema, type AuditQuery } from '@crm/contracts';
import { RequirePermission } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { AuditLogService } from './audit-log.service';

@Controller('audit')
export class AuditLogController {
  constructor(private readonly audit: AuditLogService) {}

  @Get()
  @RequirePermission('audit.view')
  query(@Query(new ZodPipe(AuditQuerySchema)) query: AuditQuery) {
    return this.audit.query(query);
  }
}
