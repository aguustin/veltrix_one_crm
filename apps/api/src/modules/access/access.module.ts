import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AccessAdminService } from './access-admin.service';
import { AccessController } from './access.controller';
import { AccessGuard } from './access.guard';
import { AccessService } from './access.service';

/** Autorización del CRM: roles, permisos, excepciones y equipos. */
@Module({
  imports: [AuditModule],
  controllers: [AccessController],
  providers: [AccessService, AccessAdminService, AccessGuard],
  exports: [AccessService, AccessAdminService, AccessGuard],
})
export class AccessModule {}
