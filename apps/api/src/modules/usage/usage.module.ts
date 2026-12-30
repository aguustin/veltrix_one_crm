import { Module } from '@nestjs/common';
import { UsageController } from './usage.controller';
import { UsageService } from './usage.service';

/** E19 (D43): medición del uso de la PWA para evaluar una aplicación nativa. */
@Module({ controllers: [UsageController], providers: [UsageService] })
export class UsageModule {}
