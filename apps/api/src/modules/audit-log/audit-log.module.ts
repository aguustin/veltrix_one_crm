import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { CustomizationModule } from '../customization/customization.module';
import { PlatformModule } from '../platform/platform.module';
import { AuditLogController } from './audit-log.controller';
import { AuditLogJobs } from './audit-log.jobs';
import { AuditLogService } from './audit-log.service';
import { DenialMonitor } from './denial-monitor';

/** Consulta de auditoría y eventos de seguridad (M17, E7). */
@Module({
  imports: [AccessModule, CustomizationModule, PlatformModule],
  controllers: [AuditLogController],
  providers: [AuditLogService, AuditLogJobs, DenialMonitor],
  exports: [AuditLogService],
})
export class AuditLogModule {}
