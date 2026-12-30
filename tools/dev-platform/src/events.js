import { createHmac, randomUUID } from 'node:crypto';

/**
 * Emisor de eventos de plataforma (C08, forma CONCEPTUAL): entrega al menos una vez, firmada con
 * HMAC (`x-veltrix-signature: t=<unix>,v1=<hex>`), con reintentos y sin garantía de orden.
 */
export class EventEmitter {
  constructor({ url, secret, log = console }) {
    this.url = url;
    this.secret = secret;
    this.log = log;
    /** Últimos eventos emitidos, para la consola de administración. */
    this.history = [];
  }

  async emit(type, { organizationId, userId, product = 'crm', data = {} }) {
    const event = {
      id: `evt_${randomUUID()}`,
      type,
      specVersion: '1',
      occurredAt: new Date().toISOString(),
      organizationId,
      product,
      ...(userId ? { userId } : {}),
      data,
    };
    const entry = { event, status: 'pending', attempts: 0 };
    this.history.unshift(entry);
    this.history.length = Math.min(this.history.length, 50);
    void this.deliver(entry);
    return event;
  }

  async deliver(entry, maxAttempts = 6) {
    const body = JSON.stringify(entry.event);
    while (entry.attempts < maxAttempts) {
      entry.attempts += 1;
      const t = Math.floor(Date.now() / 1000);
      const signature = createHmac('sha256', this.secret).update(`${t}.${body}`).digest('hex');
      try {
        const res = await fetch(this.url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-veltrix-signature': `t=${t},v1=${signature}`,
          },
          body,
          signal: AbortSignal.timeout(5000),
        });
        entry.status = `HTTP ${res.status}`;
        if (res.ok) return;
      } catch (err) {
        entry.status = `error: ${err.cause?.code ?? err.message}`;
      }
      await new Promise((r) => setTimeout(r, 500 * 2 ** entry.attempts));
    }
    this.log.warn(`[dev-platform] evento ${entry.event.type} no entregado: ${entry.status}`);
  }
}
