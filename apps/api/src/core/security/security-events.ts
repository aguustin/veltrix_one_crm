import { Injectable } from '@nestjs/common';

type Listener = (type: string, data: Record<string, unknown>) => Promise<void>;

/**
 * Punto de aviso de eventos de seguridad del CRM. El dominio avisa y la integración con la
 * plataforma (C07) se registra: ningún módulo de dominio depende de ella.
 */
@Injectable()
export class SecurityEvents {
  private readonly listeners: Listener[] = [];

  register(listener: Listener): void {
    this.listeners.push(listener);
  }

  async report(type: string, data: Record<string, unknown> = {}): Promise<void> {
    await Promise.all(this.listeners.map((l) => l(type, data)));
  }
}
