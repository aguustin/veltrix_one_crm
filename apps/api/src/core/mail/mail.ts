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
  send(message: MailMessage): Promise<void>;
}
export const MAIL = Symbol('MAIL');

@Injectable()
class SmtpMail implements MailProvider, OnApplicationShutdown {
  private transport?: Transporter;

  constructor(@Inject(ENV) private readonly env: Env) {}

  async send({ id, ...message }: MailMessage): Promise<void> {
    this.transport ??= createTransport({
      url: this.env.SMTP_URL,
      pool: true,
      connectionTimeout: 10_000,
      socketTimeout: 20_000,
    });
    await this.transport.sendMail({
      ...message,
      from: this.env.MAIL_FROM,
      messageId: `<${id}@crm.veltrix>`,
      headers: { 'Auto-Submitted': 'auto-generated' },
    });
  }

  onApplicationShutdown(): void {
    this.transport?.close();
  }
}

@Global()
@Module({ providers: [{ provide: MAIL, useClass: SmtpMail }], exports: [MAIL] })
export class MailModule {}
