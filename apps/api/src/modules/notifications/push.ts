import { Inject, Injectable, Logger } from '@nestjs/common';
import * as webpush from 'web-push';
import { ENV } from '../../core/config/config.module';
import type { Env } from '../../core/config/env';

export interface PushTarget {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface PushMessage {
  title: string;
  body: string;
  /** Ruta de la interfaz que abre el aviso. */
  url: string;
  /** Reemplaza un aviso anterior del mismo hecho en el navegador. */
  tag: string;
}

/** Resultado por suscripción: `gone` = el navegador la dio de baja (404/410) y se elimina. */
export type PushResult = 'sent' | 'gone' | 'failed';

/**
 * Web Push con VAPID (E13). Sin claves configuradas el canal no está disponible. Si la plataforma
 * ofrece un canal de push común (DP08), se reemplaza esta clase.
 */
@Injectable()
export class PushSender {
  private readonly logger = new Logger(PushSender.name);
  readonly publicKey: string | null;

  constructor(@Inject(ENV) env: Env) {
    this.publicKey = env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY ? env.VAPID_PUBLIC_KEY : null;
    if (this.publicKey && env.VAPID_PRIVATE_KEY) {
      webpush.setVapidDetails(env.VAPID_SUBJECT, this.publicKey, env.VAPID_PRIVATE_KEY);
    }
  }

  get available(): boolean {
    return this.publicKey !== null;
  }

  async send(target: PushTarget, message: PushMessage): Promise<PushResult> {
    if (!this.available) return 'failed';
    try {
      await webpush.sendNotification(target, JSON.stringify(message), { TTL: 24 * 60 * 60 });
      return 'sent';
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) return 'gone';
      this.logger.warn({ status }, 'push rechazado');
      return 'failed';
    }
  }
}
