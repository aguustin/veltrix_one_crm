import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuditModule } from '../audit/audit.module';
import { TimelineModule } from '../collaboration/timeline-recorder';
import { CustomizationModule } from '../customization/customization.module';
import { SearchModule } from '../search/search.module';
import { SettingsModule } from '../settings/settings.module';
import { CustomerReader } from './customer-reader';
import { CustomersController } from './customers.controller';
import { CustomersJobs } from './customers.jobs';
import { CustomersService } from './customers.service';
import { DuplicatesService } from './duplicates.service';
import { PlatformAdaptersModule } from '../platform/adapters/platform-adapters.module';
import { IdentityLinks } from './identity-links';
import { MergeService } from './merge.service';
import { PartyAccess } from './party-access';
import { PartyWriter } from './party-writer';
import { RelationsService } from './relations.service';

/** Empresas, personas, sus vínculos, duplicados y fusión. */
@Module({
  imports: [
    AuditModule,
    AccessModule,
    // E17: IdentityLinks usa la identidad global (global, pero las pruebas cargan módulos sueltos).
    PlatformAdaptersModule,
    CustomizationModule,
    SearchModule,
    SettingsModule,
    TimelineModule,
  ],
  controllers: [CustomersController],
  providers: [
    IdentityLinks,
    PartyAccess,
    PartyWriter,
    CustomerReader,
    CustomersService,
    RelationsService,
    DuplicatesService,
    MergeService,
    CustomersJobs,
  ],
  exports: [
    IdentityLinks,
    PartyAccess,
    PartyWriter,
    CustomersService,
    RelationsService,
    CustomersJobs,
  ],
})
export class CustomersModule {}
