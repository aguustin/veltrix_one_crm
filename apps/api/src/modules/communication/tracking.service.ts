import { Inject, Injectable } from '@nestjs/common';
import { newId, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { requestContext } from '../../core/context/request-context';
import { SystemDb } from '../../core/db/system-db';
import { TenantDb } from '../../core/db/tenant-db';
import { EmailReader } from './email-reader';

/** Aperturas seguidas de una misma lectura (el cliente de correo pide la imagen varias veces). */
const OPEN_DEDUPE_MS = 60_000;

/**
 * Seguimiento de aperturas y clics (D15). Es una señal de precisión limitada: los bloqueadores y
 * los proxies de privacidad la alteran. Sólo cuenta si la organización y el mensaje lo tienen.
 */
@Injectable()
export class TrackingService {
  /** GIF transparente de 1×1. */
  static readonly PIXEL = Buffer.from(
    'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
    'base64',
  );

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly systemDb: SystemDb,
    private readonly reader: EmailReader,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async open(token: string): Promise<void> {
    const messageId = this.reader.tokens.readTrackingToken(token);
    if (messageId) await this.record(messageId, 'open', null);
  }

  /** Destino del clic, si la firma corresponde a ese mensaje y ese enlace. */
  async click(token: string, url: string, signature: string): Promise<string | null> {
    const messageId = this.reader.tokens.readTrackingToken(token);
    if (!messageId || typeof url !== 'string' || !/^https?:\/\//i.test(url)) return null;
    if (
      typeof signature !== 'string' ||
      !this.reader.tokens.checkClick(messageId, url, signature)
    ) {
      return null;
    }
    await this.record(messageId, 'click', url).catch(() => undefined);
    return url;
  }

  private async record(messageId: string, type: 'open' | 'click', url: string | null) {
    const organizationId = await this.systemDb.resolveMailOrganization({ messageId });
    if (!organizationId) return;
    await requestContext.run(
      { requestId: `tracking:${newId()}`, actorType: 'system', organizationId },
      () =>
        this.tenantDb.run(
          async (tx) => {
            const settings = await tx.orgSettings.findFirstOrThrow({
              select: { emailTrackingEnabled: true },
            });
            const m = await tx.emailMessage.findFirst({ where: { id: messageId } });
            if (!settings.emailTrackingEnabled || !m?.trackingEnabled || m.status !== 'sent')
              return;
            const now = this.clock.now();
            if (type === 'open') {
              const recent = await tx.emailTrackingEvent.count({
                where: {
                  messageId,
                  type: 'open',
                  occurredAt: { gt: new Date(now.getTime() - OPEN_DEDUPE_MS) },
                },
              });
              if (recent > 0) return;
            }
            await tx.emailTrackingEvent.create({
              data: {
                id: newId(),
                organizationId,
                messageId,
                type,
                url: url?.slice(0, 2000) ?? null,
                occurredAt: now,
              },
            });
            await tx.emailMessage.update({
              where: { id: messageId },
              data:
                type === 'open'
                  ? { openCount: { increment: 1 }, firstOpenedAt: m.firstOpenedAt ?? now }
                  : { clickCount: { increment: 1 } },
            });
          },
          { organizationId },
        ),
    );
  }
}
