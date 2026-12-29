import { Module } from '@nestjs/common';
import { ENV } from '../../core/config/config.module';
import type { Env } from '../../core/config/env';
import { AuditModule } from '../audit/audit.module';
import { CurrencyService } from './currency.service';
import { PreferencesService } from './preferences.service';
import { RATE_PROVIDER, rateProviderFor } from './rate-provider';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

@Module({
  imports: [AuditModule],
  controllers: [SettingsController],
  providers: [
    PreferencesService,
    SettingsService,
    CurrencyService,
    { provide: RATE_PROVIDER, inject: [ENV], useFactory: (env: Env) => rateProviderFor(env) },
  ],
  exports: [PreferencesService],
})
export class SettingsModule {}
