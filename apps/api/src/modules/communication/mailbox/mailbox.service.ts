import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  ErrorCode,
  MAILBOX_BACKFILL_DAYS,
  MAILBOX_FEATURE,
  type CompleteMailboxConnect,
  type MailboxConnection as MailboxDto,
  type MailboxProvider,
  type MyMailbox,
  type UpdateMailbox,
} from '@crm/contracts';
import type { MailboxConnection, Prisma } from '@crm/db';
import { newId, type Clock } from '@crm/shared';
import type { Redis } from 'ioredis';
import { CLOCK } from '../../../core/clock/clock';
import { ENV } from '../../../core/config/config.module';
import { requestContext } from '../../../core/context/request-context';
import type { Env } from '../../../core/config/env';
import { currentOrganizationId, onCommit, type Tx } from '../../../core/db/prisma.service';
import { TenantDb } from '../../../core/db/tenant-db';
import { AppError } from '../../../core/errors/app-error';
import { REDIS } from '../../../core/redis/redis.module';
import { AuditService } from '../../audit/audit.service';
import { SecretBox } from '../../integrations/secret-box';
import { Notifier } from '../../notifications/notifier';
import { EmailAccess } from '../email-access';
import {
  MAILBOX_ADAPTERS,
  MailboxAuthError,
  type MailboxAdapter,
  type MailboxAdapters,
  type MailboxTokens,
} from './provider';

const STATE_TTL_S = 600;
const stateKey = (state: string) => `crm:mailbox:state:${state}`;

interface PendingConnect {
  organizationId: string;
  memberId: string;
  provider: MailboxProvider;
  verifier: string;
}

/** Buzón activo de quien envía: el remitente y el id para el envío. */
export interface ActiveMailbox {
  id: string;
  provider: MailboxProvider;
  address: string;
  status: string;
}

/**
 * Conexión del buzón de Gmail u Outlook de cada persona (E15). OAuth con PKCE: el CRM pide la
 * autorización, el proveedor vuelve a la web y la web completa el canje. Los tokens se guardan
 * cifrados y nunca salen del servidor.
 */
@Injectable()
export class MailboxService {
  private readonly logger = new Logger(MailboxService.name);
  private readonly box: SecretBox;

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: EmailAccess,
    private readonly audit: AuditService,
    private readonly notifier: Notifier,
    @Inject(MAILBOX_ADAPTERS) private readonly adapters: MailboxAdapters,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {
    this.box = new SecretBox(env.INTEGRATIONS_ENCRYPTION_KEY);
  }

  private get redirectUri(): string {
    return `${this.env.WEB_BASE_URL.replace(/\/$/, '')}/settings/me/mailbox`;
  }

  adapter(provider: string): MailboxAdapter | null {
    return this.adapters[provider as MailboxProvider] ?? null;
  }

  /** Proveedores que se ofrecen: configurados e incluidos en el plan. */
  async providers(tx: Tx): Promise<MailboxProvider[]> {
    const org = await tx.organizationRef.findFirstOrThrow({ select: { entitlements: true } });
    const features = (org.entitlements as { features?: string[] } | null)?.features ?? [];
    if (!features.includes(MAILBOX_FEATURE)) return [];
    return (Object.keys(this.adapters) as MailboxProvider[]).sort();
  }

  /** El buzón desde el que sale lo que envía este miembro, si el plan lo incluye. */
  async activeFor(tx: Tx, memberId: string): Promise<ActiveMailbox | null> {
    const c = await tx.mailboxConnection.findFirst({
      where: { memberId },
      select: { id: true, provider: true, address: true, status: true },
    });
    if (!c || !this.adapter(c.provider)) return null;
    if ((await this.providers(tx)).length === 0) return null;
    return { ...c, provider: c.provider as MailboxProvider };
  }

  my(): Promise<MyMailbox> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      this.assertCanUse(ctx);
      const row = await tx.mailboxConnection.findFirst({ where: { memberId: ctx.memberId } });
      return { providers: await this.providers(tx), connection: row ? toDto(row) : null };
    });
  }

  start(provider: MailboxProvider): Promise<{ url: string }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      this.assertCanUse(ctx);
      if (!(await this.providers(tx)).includes(provider)) {
        throw new AppError(ErrorCode.featureNotAvailable, MAILBOX_FEATURE);
      }
      const member = await tx.member.findFirstOrThrow({
        where: { id: ctx.memberId },
        select: { email: true },
      });
      const state = randomBytes(24).toString('base64url');
      const verifier = randomBytes(32).toString('base64url');
      const pending: PendingConnect = {
        organizationId: currentOrganizationId(),
        memberId: ctx.memberId,
        provider,
        verifier,
      };
      await this.redis.set(stateKey(state), JSON.stringify(pending), 'EX', STATE_TTL_S);
      const url = (this.adapter(provider) as MailboxAdapter).authorizeUrl({
        state,
        codeChallenge: createHash('sha256').update(verifier).digest('base64url'),
        redirectUri: this.redirectUri,
        loginHint: member.email,
      });
      return { url };
    });
  }

  /** Vuelta del proveedor: canjea el código y guarda (o reemplaza) el buzón. */
  async complete(input: CompleteMailboxConnect): Promise<MailboxDto> {
    const ctx = this.access.current();
    const raw = await this.redis.getdel(stateKey(input.state));
    const pending = raw ? (JSON.parse(raw) as PendingConnect) : null;
    // El pedido es de esta persona en esta organización, y se usa una sola vez.
    if (
      !pending ||
      pending.organizationId !== requestContext.require().organizationId ||
      pending.memberId !== ctx.memberId
    ) {
      throw new AppError(ErrorCode.mailboxConnectFailed, 'state');
    }
    const adapter = this.adapter(pending.provider);
    if (!adapter) throw new AppError(ErrorCode.featureNotAvailable, MAILBOX_FEATURE);
    let result: Awaited<ReturnType<MailboxAdapter['exchange']>>;
    try {
      result = await adapter.exchange({
        code: input.code,
        codeVerifier: pending.verifier,
        redirectUri: this.redirectUri,
      });
    } catch (error) {
      this.logger.warn({ err: error, provider: pending.provider }, 'No se pudo conectar el buzón');
      const detail =
        error instanceof Error && error.message.startsWith('missing_scopes')
          ? 'missing_scopes'
          : 'exchange';
      throw new AppError(ErrorCode.mailboxConnectFailed, detail);
    }

    return this.tenantDb.run(async (tx) => {
      this.assertCanUse(ctx);
      if (!(await this.providers(tx)).includes(pending.provider)) {
        throw new AppError(ErrorCode.featureNotAvailable, MAILBOX_FEATURE);
      }
      const now = this.clock.now();
      const before = await tx.mailboxConnection.findFirst({ where: { memberId: ctx.memberId } });
      // Reconectar la misma cuenta conserva la posición; otra cuenta empieza de nuevo.
      const same = before?.provider === pending.provider && before.address === result.address;
      const data = {
        provider: pending.provider,
        address: result.address,
        status: 'active',
        tokensCiphertext: this.box.seal(JSON.stringify(result.tokens)),
        scopes: result.scopes,
        lastError: null,
        ...(same
          ? {}
          : {
              syncCursor: null as unknown as Prisma.InputJsonValue,
              syncedFrom: new Date(now.getTime() - MAILBOX_BACKFILL_DAYS * 86_400_000),
              lastSyncedAt: null,
              connectedAt: now,
            }),
      };
      const row = before
        ? await tx.mailboxConnection.update({
            where: { id: before.id },
            data: { ...data, version: { increment: 1 } },
          })
        : await tx.mailboxConnection.create({
            data: {
              id: newId(),
              organizationId: currentOrganizationId(),
              memberId: ctx.memberId,
              exclusions: [],
              syncedFrom: new Date(now.getTime() - MAILBOX_BACKFILL_DAYS * 86_400_000),
              connectedAt: now,
              ...data,
            },
          });
      await this.audit.record(tx, {
        category: 'security',
        action: 'mailbox.connected',
        entityType: 'mailbox',
        entityId: row.id,
        changes: {
          provider: { from: before?.provider ?? null, to: row.provider },
          address: { from: before?.address ?? null, to: row.address },
        },
      });
      if (before && !same) this.revokeLater(before);
      return toDto(row);
    });
  }

  update(input: UpdateMailbox): Promise<MailboxDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      this.assertCanUse(ctx);
      const row = await tx.mailboxConnection.findFirst({ where: { memberId: ctx.memberId } });
      if (!row) throw new AppError(ErrorCode.notFound);
      if (row.version !== input.version) throw new AppError(ErrorCode.versionConflict);
      const updated = await tx.mailboxConnection.update({
        where: { id: row.id },
        data: { exclusions: [...new Set(input.exclusions)], version: { increment: 1 } },
      });
      return toDto(updated);
    });
  }

  /** Lo ya registrado queda en el CRM: pertenece a los registros, no al buzón. */
  disconnect(): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const row = await tx.mailboxConnection.findFirst({ where: { memberId: ctx.memberId } });
      if (!row) return;
      await this.remove(tx, row, 'member');
    });
  }

  /** Borra la conexión y revoca los tokens después de confirmar. */
  async remove(tx: Tx, row: MailboxConnection, reason: 'member' | 'deactivated'): Promise<void> {
    await tx.mailboxConnection.delete({ where: { id: row.id } });
    await this.audit.record(tx, {
      category: 'security',
      action: 'mailbox.disconnected',
      entityType: 'mailbox',
      entityId: row.id,
      changes: { address: { from: row.address, to: null }, reason: { from: null, to: reason } },
    });
    this.revokeLater(row);
  }

  private revokeLater(row: MailboxConnection): void {
    const adapter = this.adapter(row.provider);
    const sealed = row.tokensCiphertext;
    onCommit(() => {
      if (!adapter) return;
      void Promise.resolve()
        .then(() => adapter.revoke(JSON.parse(this.box.open(sealed)) as MailboxTokens))
        .catch(() => undefined);
    });
  }

  /**
   * Tokens vigentes. Si el proveedor los rechaza, el buzón queda para reconectar y se avisa una vez.
   * Corre fuera de una transacción larga: renovar es un pedido HTTP.
   */
  async tokens(organizationId: string, row: MailboxConnection): Promise<MailboxTokens> {
    const adapter = this.adapter(row.provider);
    if (!adapter) throw new MailboxAuthError('provider');
    if (row.status !== 'active') throw new MailboxAuthError(row.status);
    const tokens = JSON.parse(this.box.open(row.tokensCiphertext)) as MailboxTokens;
    if (tokens.expiresAt > Date.now() + 60_000) return tokens;
    try {
      const fresh = await adapter.refresh(tokens);
      await this.tenantDb.run(
        (tx) =>
          tx.mailboxConnection.updateMany({
            where: { id: row.id, tokensCiphertext: row.tokensCiphertext },
            data: { tokensCiphertext: this.box.seal(JSON.stringify(fresh)) },
          }),
        { organizationId },
      );
      return fresh;
    } catch (error) {
      if (error instanceof MailboxAuthError) await this.needsReconnect(organizationId, row.id);
      throw error;
    }
  }

  async needsReconnect(organizationId: string, id: string): Promise<void> {
    await this.tenantDb.run(
      async (tx) => {
        const res = await tx.mailboxConnection.updateMany({
          where: { id, status: 'active' },
          data: { status: 'reauth_required', lastError: 'reauth_required' },
        });
        if (res.count === 0) return;
        const row = await tx.mailboxConnection.findFirstOrThrow({ where: { id } });
        await this.notifier.notify(tx, {
          type: 'mailbox_disconnected',
          titleKey: 'mailbox_disconnected',
          recipientId: row.memberId,
          params: { address: row.address },
          dedupeKey: `mailbox_disconnected:${id}:${row.version}`,
        });
      },
      { organizationId },
    );
  }

  private assertCanUse(ctx: ReturnType<EmailAccess['current']>): void {
    if (!this.access.has(ctx, 'communication.send')) throw new AppError(ErrorCode.forbidden);
  }
}

function toDto(row: MailboxConnection): MailboxDto {
  return {
    provider: row.provider as MailboxProvider,
    address: row.address,
    status: row.status as MailboxDto['status'],
    connectedAt: row.connectedAt.toISOString(),
    syncedFrom: row.syncedFrom.toISOString(),
    lastSyncedAt: row.lastSyncedAt?.toISOString() ?? null,
    lastError: row.lastError,
    exclusions: row.exclusions,
    version: row.version,
  };
}
