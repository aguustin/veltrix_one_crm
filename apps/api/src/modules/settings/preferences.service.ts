import { Injectable } from '@nestjs/common';
import {
  DomainEventType,
  ErrorCode,
  FormatLocale,
  type Preferences,
  type UpdatePreferences,
} from '@crm/contracts';
import { isValidTimeZone, resolveLocale, type Locale } from '@crm/i18n';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { Outbox } from '../../core/outbox/outbox';
import { AuditService, diff } from '../audit/audit.service';

const DEFAULTS: Omit<Preferences, 'version'> = {
  theme: 'system',
  density: 'comfortable',
  locale: null,
  timezone: null,
  formatLocale: null,
};

/** Preferencias personales del CRM (tema, densidad, idioma, zona horaria). Último en escribir gana. */
@Injectable()
export class PreferencesService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
  ) {}

  async get(tx: Tx, memberId: string): Promise<Preferences> {
    const row = await tx.userPreference.findFirst({ where: { memberId } });
    if (!row) return { ...DEFAULTS, version: 0 };
    return {
      theme: row.theme,
      density: row.density,
      locale: row.locale === 'es' || row.locale === 'en' ? row.locale : null,
      timezone: row.timezone,
      formatLocale: FormatLocale.safeParse(row.formatLocale).data ?? null,
      version: row.version,
    };
  }

  /** Idioma y zona horaria con los que trabaja el usuario: los suyos o, si no, los de la organización. */
  async effective(
    tx: Tx,
    memberId: string,
  ): Promise<{ locale: Locale; timezone: string; formatLocale: string }> {
    const prefs = await this.get(tx, memberId);
    const member = await tx.member.findFirstOrThrow({
      where: { id: memberId },
      select: { locale: true, timezone: true },
    });
    const settings = await tx.orgSettings.findFirst({
      select: { defaultLocale: true, timezone: true },
    });
    const locale = resolveLocale(prefs.locale, member.locale, settings?.defaultLocale);
    return {
      locale,
      // E13: la configuración regional elegida o, si no, la genérica del idioma.
      formatLocale: prefs.formatLocale ?? locale,
      timezone:
        [prefs.timezone, member.timezone, settings?.timezone].find(
          (tz): tz is string => !!tz && isValidTimeZone(tz),
        ) ?? 'UTC',
    };
  }

  async update(memberId: string, input: UpdatePreferences): Promise<Preferences> {
    if (input.timezone && !isValidTimeZone(input.timezone)) {
      throw new AppError(ErrorCode.validationFailed, undefined, [
        { path: 'timezone', code: 'invalid_timezone' },
      ]);
    }
    return this.tenantDb.run(async (tx) => {
      const before = await this.get(tx, memberId);
      const changes = diff(before, input);
      if (Object.keys(changes).length === 0) return before;

      const saved = await tx.userPreference.upsert({
        where: { memberId },
        create: { memberId, organizationId: currentOrganizationId(), ...DEFAULTS, ...input },
        update: { ...input, version: { increment: 1 } },
      });
      await this.audit.record(tx, {
        category: 'data',
        action: 'member.preferences_updated',
        entityType: 'member',
        entityId: memberId,
        changes,
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.memberPreferencesUpdated,
        entityType: 'member',
        entityId: memberId,
        payload: { fields: Object.keys(changes) },
      });
      return { ...(await this.get(tx, memberId)), version: saved.version };
    });
  }
}
