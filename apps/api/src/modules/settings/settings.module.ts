import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PreferencesService } from './preferences.service';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

@Module({
  imports: [AuditModule],
  controllers: [SettingsController],
  providers: [PreferencesService, SettingsService],
  exports: [PreferencesService],
})
export class SettingsModule {}
