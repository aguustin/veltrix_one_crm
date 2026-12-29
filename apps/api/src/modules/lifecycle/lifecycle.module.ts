import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuditModule } from '../audit/audit.module';
import { TimelineModule } from '../collaboration/timeline-recorder';
import { CustomersModule } from '../customers/customers.module';
import { CustomizationModule } from '../customization/customization.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { SalesModule } from '../sales/sales.module';
import { HealthService } from './health.service';
import { HealthController, RenewalsController, ServicesController } from './lifecycle.controller';
import { LifecycleJobs } from './lifecycle.jobs';
import { RenewalsService } from './renewals.service';
import { ServiceAccess } from './service-access';
import { ServiceReader } from './service-reader';
import { ServiceWriter } from './service-writer';
import { ServicesService } from './services.service';

/** Ciclo de vida y renovaciones (E9): servicios contratados, renovaciones y salud de clientes. */
@Module({
  imports: [
    AccessModule,
    AuditModule,
    CustomersModule,
    CustomizationModule,
    NotificationsModule,
    SalesModule,
    TimelineModule,
  ],
  controllers: [ServicesController, RenewalsController, HealthController],
  providers: [
    ServiceAccess,
    ServiceReader,
    ServiceWriter,
    HealthService,
    ServicesService,
    RenewalsService,
    LifecycleJobs,
  ],
  exports: [ServiceAccess, HealthService, ServicesService, RenewalsService],
})
export class LifecycleModule {}
