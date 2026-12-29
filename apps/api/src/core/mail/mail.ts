import { Global, Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { ENV } from '../config/config.module';
import type { Env } from '../config/env';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Identifica el envío: un reintento del mismo mensaje se reconoce como repetido. */
  id: string;
}

/**
 * Correo del sistema (D28). La implementación es SMTP estándar; si la plataforma ofrece el suyo
 * (DP08), sólo cambia este proveedor.
 */
export interface MailProvider {
  send(message: MailMessage): Promise<unknown>;
}
export const MAIL = Symbol('MAIL');

export interface MailAddress {
  address: string;
  name?: string | null;
}

/** Correo comercial (E10): lo que escribe un usuario a sus contactos. */
export interface CommercialMessage {
  from: MailAddress;
  replyTo: string;
  /** Dirección de rebote (Return-Path): permite asociar el rebote al mensaje. */
  envelopeFrom: string;
  to: MailAddress[];
  cc: MailAddress[];
  bcc: MailAddress[];
  subject: string;
  text: string;
  html: string;
  /** `Message-ID` sin `<>`: lo genera el CRM para reconocer las respuestas. */
  messageId: string;
  inReplyTo?: string | null;
  references?: string[];
  attachments: { filename: string; contentType: string; content: Buffer }[];
}

export interface CommercialMailProvider {
  /** Devuelve el id que asignó el servidor, si informa uno. */
  send(message: CommercialMessage): Promise<{ providerMessageId: string | null }>;
}
export const COMMERCIAL_MAIL = Symbol('COMMERCIAL_MAIL');

/**
 * Remitente de los correos comerciales (D29). Hoy, la dirección del CRM con el nombre del usuario.
 * El dominio verificado de cada organización (SPF/DKIM) depende del proveedor que se elija (D28):
 * cuando exista, cambia esta implementación y no quien la usa.
 */
export interface SenderIdentity {
  resolve(input: { organizationName: string; memberName: string }): MailAddress;
}
export const SENDER_IDENTITY = Symbol('SENDER_IDENTITY');

@Injectable()
class CrmSender implements SenderIdentity {
  constructor(@Inject(ENV) private readonly env: Env) {}

  resolve({ organizationName, memberName }: { organizationName: string; memberName: string }) {
    const name = organizationName ? `${memberName} · ${organizationName}` : memberName;
    return { address: this.env.MAIL_COMMERCIAL_FROM, name: name.slice(0, 200) };
  }
}

@Injectable()
class SmtpMail implements MailProvider, CommercialMailProvider, OnApplicationShutdown {
  private transport?: Transporter;

  constructor(@Inject(ENV) private readonly env: Env) {}

  private get transporter(): Transporter {
    this.transport ??= createTransport({
      url: this.env.SMTP_URL,
      pool: true,
      connectionTimeout: 10_000,
      socketTimeout: 20_000,
    });
    return this.transport;
  }

  async send(message: MailMessage | CommercialMessage): Promise<{ providerMessageId: null }> {
    if ('envelopeFrom' in message) {
      const fmt = (a: MailAddress) => (a.name ? { name: a.name, address: a.address } : a.address);
      await this.transporter.sendMail({
        from: fmt(message.from),
        replyTo: message.replyTo,
        envelope: {
          from: message.envelopeFrom,
          to: [...message.to, ...message.cc, ...message.bcc].map((a) => a.address),
        },
        to: message.to.map(fmt),
        cc: message.cc.map(fmt),
        bcc: message.bcc.map(fmt),
        subject: message.subject,
        text: message.text,
        html: message.html,
        messageId: `<${message.messageId}>`,
        ...(message.inReplyTo ? { inReplyTo: `<${message.inReplyTo}>` } : {}),
        ...(message.references?.length
          ? { references: message.references.map((r) => `<${r}>`) }
          : {}),
        attachments: message.attachments,
      });
      return { providerMessageId: null };
    }
    const { id, ...rest } = message;
    await this.transporter.sendMail({
      ...rest,
      from: this.env.MAIL_FROM,
      messageId: `<${id}@crm.veltrix>`,
      headers: { 'Auto-Submitted': 'auto-generated' },
    });
    return { providerMessageId: null };
  }

  onApplicationShutdown(): void {
    this.transport?.close();
  }
}

@Global()
@Module({
  providers: [
    SmtpMail,
    { provide: MAIL, useExisting: SmtpMail },
    { provide: COMMERCIAL_MAIL, useExisting: SmtpMail },
    { provide: SENDER_IDENTITY, useClass: CrmSender },
  ],
  exports: [MAIL, COMMERCIAL_MAIL, SENDER_IDENTITY],
})
export class MailModule {}
