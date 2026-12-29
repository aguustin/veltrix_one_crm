import type { Env } from '../../core/config/env';

/**
 * Proveedor de tasas automáticas (D09 P2, E13). El proveedor real es una dependencia pendiente: los
 * gratuitos sin clave (BCE/Frankfurter) no publican ARS. Cualquier proveedor que se elija se agrega
 * como otro adaptador de esta interfaz.
 */
export interface RateProvider {
  /** Nombre que se muestra en Configuración. null: no hay proveedor configurado. */
  readonly name: string | null;
  /**
   * Tasas del día: unidades de `base` por 1 unidad de cada moneda pedida. Las que el proveedor no
   * publica no vienen.
   */
  rates(base: string, currencies: string[], day: string): Promise<Map<string, string>>;
}

export const RATE_PROVIDER = Symbol('RATE_PROVIDER');

/** Sin proveedor: las tasas se cargan a mano. */
export class NullRateProvider implements RateProvider {
  readonly name = null;
  rates(): Promise<Map<string, string>> {
    return Promise.resolve(new Map());
  }
}

/** Unidades por 1 USD. Valores fijos y redondos: sólo sirven para desarrollar y probar. */
const PER_USD: Record<string, number> = {
  USD: 1,
  EUR: 0.9,
  GBP: 0.8,
  ARS: 1000,
  BRL: 5,
  CLP: 900,
  COP: 4000,
  MXN: 18,
  PEN: 3.75,
  UYU: 40,
  CAD: 1.35,
  AUD: 1.5,
};

/** Tasas fijas de desarrollo. No se admite en producción (ver env.ts). */
export class DevRateProvider implements RateProvider {
  readonly name = 'dev';
  rates(base: string, currencies: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const perBase = PER_USD[base];
    if (perBase === undefined) return Promise.resolve(out);
    for (const currency of currencies) {
      const per = PER_USD[currency];
      if (per === undefined || currency === base) continue;
      out.set(currency, (perBase / per).toFixed(10).replace(/\.?0+$/, ''));
    }
    return Promise.resolve(out);
  }
}

export const rateProviderFor = (env: Env): RateProvider =>
  env.RATE_PROVIDER === 'dev' ? new DevRateProvider() : new NullRateProvider();
