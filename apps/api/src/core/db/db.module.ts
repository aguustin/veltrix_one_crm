import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { SystemDb } from './system-db';
import { TenantDb } from './tenant-db';

@Global()
@Module({
  providers: [PrismaService, TenantDb, SystemDb],
  exports: [TenantDb, SystemDb],
})
export class DbModule {}
