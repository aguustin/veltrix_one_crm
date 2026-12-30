import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { IdempotencyInterceptor } from './core/idempotency/idempotency.interceptor';
import { LoggerModule } from 'nestjs-pino';
import { ENV } from './core/config/config.module';
import type { Env } from './core/config/env';
import { CoreModule } from './core/core.module';
import { HealthController } from './core/health/health.controller';
import { loggerParams } from './core/logging/logging';
import { OpenApiController } from './core/openapi/openapi.controller';
import { AccessGuard } from './modules/access/access.guard';
import { AccessModule } from './modules/access/access.module';
import { ActivitiesModule } from './modules/activities/activities.module';
import { DataExchangeModule } from './modules/data-exchange/data-exchange.module';
import { ReportingModule } from './modules/reporting/reporting.module';
import { OnboardingModule } from './modules/onboarding/onboarding.module';
import { AuditLogModule } from './modules/audit-log/audit-log.module';
import { AuditModule } from './modules/audit/audit.module';
import { CatalogModule } from './modules/catalog/catalog.module';
import { CollaborationModule } from './modules/collaboration/collaboration.module';
import { CommentsModule } from './modules/collaboration/comments';
import { DocumentsModule } from './modules/collaboration/documents';
import { CustomersModule } from './modules/customers/customers.module';
import { CustomizationModule } from './modules/customization/customization.module';
import { IntegrationsModule } from './modules/integrations/integrations.module';
import { LeadsModule } from './modules/leads/leads.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { AuthGuard } from './modules/platform/auth/auth.guard';
import { PlatformModule } from './modules/platform/platform.module';
import { AutomationModule } from './modules/automation/automation.module';
import { CommunicationModule } from './modules/communication/communication.module';
import { EcosystemModule } from './modules/ecosystem/ecosystem.module';
import { IntelligenceModule } from './modules/intelligence/intelligence.module';
import { UsageModule } from './modules/usage/usage.module';
import { LifecycleModule } from './modules/lifecycle/lifecycle.module';
import { ProposalsModule } from './modules/proposals/proposals.module';
import { SearchModule } from './modules/search/search.module';
import { SalesModule } from './modules/sales/sales.module';
import { SettingsModule } from './modules/settings/settings.module';

/** Módulos de dominio comunes a ambos entrypoints. */
export const DOMAIN_MODULES = [
  AuditModule,
  AccessModule,
  PlatformModule,
  SettingsModule,
  CustomizationModule,
  SearchModule,
  CustomersModule,
  SalesModule,
  LeadsModule,
  NotificationsModule,
  ActivitiesModule,
  CollaborationModule,
  CommentsModule,
  DocumentsModule,
  CatalogModule,
  ProposalsModule,
  LifecycleModule,
  CommunicationModule,
  EcosystemModule,
  IntelligenceModule,
  UsageModule,
  AutomationModule,
  AuditLogModule,
  DataExchangeModule,
  ReportingModule,
  OnboardingModule,
  IntegrationsModule,
];

@Module({
  imports: [
    CoreModule,
    LoggerModule.forRootAsync({ inject: [ENV], useFactory: (env: Env) => loggerParams(env) }),
    ...DOMAIN_MODULES,
  ],
  controllers: [HealthController, OpenApiController],
  // El orden importa: primero autenticación (organización y miembro), después autorización.
  providers: [
    { provide: APP_GUARD, useExisting: AuthGuard },
    { provide: APP_GUARD, useExisting: AccessGuard },
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
  ],
})
export class HttpModule {}
