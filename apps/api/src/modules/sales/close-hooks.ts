import { Injectable } from '@nestjs/common';
import type { Opportunity, Prisma } from '@crm/db';
import type { Tx } from '../../core/db/prisma.service';
import type { AccessContext } from '../access/access.service';

export interface WonClose {
  closedOn: string;
  amount: Prisma.Decimal | null;
  currency: string | null;
  amountBase: Prisma.Decimal | null;
  fxRate: Prisma.Decimal | null;
}

/**
 * Lo que otros módulos hacen dentro de la transacción del cierre (E9: renovaciones). Se registran
 * al iniciar; así ventas no depende de ellos.
 */
export interface CloseListener {
  won?(tx: Tx, ctx: AccessContext, opportunity: Opportunity, close: WonClose): Promise<void>;
  lost?(
    tx: Tx,
    ctx: AccessContext,
    opportunity: Opportunity,
    close: { reasonId: string; comment: string | null },
  ): Promise<void>;
  /** Antes de reabrir: lanza un error para impedirlo. */
  reopening?(tx: Tx, ctx: AccessContext, opportunity: Opportunity): Promise<void>;
  trashed?(tx: Tx, opportunity: Opportunity): Promise<void>;
  restored?(tx: Tx, opportunity: Opportunity): Promise<void>;
}

@Injectable()
export class CloseHooks {
  private readonly listeners: CloseListener[] = [];

  register(listener: CloseListener): void {
    this.listeners.push(listener);
  }

  async run<K extends keyof CloseListener>(
    hook: K,
    ...args: Parameters<NonNullable<CloseListener[K]>>
  ): Promise<void> {
    for (const l of this.listeners) {
      const fn = l[hook] as ((...a: unknown[]) => Promise<void>) | undefined;
      if (fn) await fn.apply(l, args);
    }
  }
}
