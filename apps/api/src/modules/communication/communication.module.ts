import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { ActivitiesModule } from '../activities/activities.module';
import { AuditModule } from '../audit/audit.module';
import { CollaborationModule } from '../collaboration/collaboration.module';
import { CustomersModule } from '../customers/customers.module';
import { CustomizationModule } from '../customization/customization.module';
import { LeadsModule } from '../leads/leads.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ProposalsModule } from '../proposals/proposals.module';
import { SalesModule } from '../sales/sales.module';
import { SettingsModule } from '../settings/settings.module';
import {
  CommunicationSettingsController,
  EmailsController,
  EmailTemplatesController,
  InboundMailController,
  TrackingController,
} from './communication.controller';
import { EmailAccess } from './email-access';
import { EmailJobs } from './email-jobs';
import { EmailQueue } from './email-queue';
import { EmailReader } from './email-reader';
import { EmailRecords } from './email-records';
import { EmailsService } from './emails.service';
import { InboundService } from './inbound.service';
import { mailboxAdaptersProvider } from './mailbox/adapters';
import { MailboxController } from './mailbox/mailbox.controller';
import { MailboxSender } from './mailbox/mailbox-sender';
import { MailboxSync } from './mailbox/mailbox-sync';
import { MailboxService } from './mailbox/mailbox.service';
import { TemplatesService } from './templates.service';
import { TrackingService } from './tracking.service';
import {
  WhatsAppController,
  WhatsAppSettingsController,
  WhatsAppWebhookController,
} from './whatsapp/whatsapp.controller';
import { WhatsAppInbound } from './whatsapp/whatsapp-inbound';
import { WhatsAppService } from './whatsapp/whatsapp.service';

/**
 * Centro de comunicación (E10): correos registrados, plantillas, recepción y seguimiento.
 * E15: buzones de Gmail y Outlook (sincronización y envío desde la cuenta).
 * E16: WhatsApp Business (Cloud API de Meta).
 */
@Module({
  imports: [
    AccessModule,
    ActivitiesModule,
    AuditModule,
    CollaborationModule,
    CustomersModule,
    CustomizationModule,
    LeadsModule,
    NotificationsModule,
    ProposalsModule,
    SalesModule,
    SettingsModule,
  ],
  controllers: [
    EmailsController,
    EmailTemplatesController,
    CommunicationSettingsController,
    InboundMailController,
    TrackingController,
    MailboxController,
    WhatsAppController,
    WhatsAppSettingsController,
    WhatsAppWebhookController,
  ],
  providers: [
    EmailAccess,
    EmailReader,
    EmailRecords,
    EmailQueue,
    EmailsService,
    TemplatesService,
    EmailJobs,
    InboundService,
    TrackingService,
    mailboxAdaptersProvider,
    MailboxService,
    MailboxSender,
    MailboxSync,
    WhatsAppService,
    WhatsAppInbound,
  ],
  exports: [EmailAccess, EmailsService, TemplatesService],
})
export class CommunicationModule {}
