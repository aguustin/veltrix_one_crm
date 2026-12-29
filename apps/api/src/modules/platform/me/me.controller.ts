import { Body, Controller, Get, Patch } from '@nestjs/common';
import {
  UpdatePreferencesSchema,
  type MeResponse,
  type Preferences,
  type UpdatePreferences,
} from '@crm/contracts';
import { resolveLocale } from '@crm/i18n';
import { AnyMember } from '../../../core/auth/access.decorators';
import { requestContext } from '../../../core/context/request-context';
import { TenantDb } from '../../../core/db/tenant-db';
import { ZodPipe } from '../../../core/validation/zod.pipe';
import { PreferencesService } from '../../settings/preferences.service';

interface StoredEntitlements {
  plan?: string | null;
  features?: string[];
}

/** Usuario actual, su organización, preferencias y valores efectivos. */
@Controller('me')
@AnyMember()
export class MeController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly preferences: PreferencesService,
  ) {}

  @Get()
  me(): Promise<MeResponse> {
    const memberId = requestContext.require().memberId as string;
    return this.tenantDb.run(async (tx) => {
      const member = await tx.member.findFirstOrThrow({ where: { id: memberId } });
      const org = await tx.organizationRef.findFirstOrThrow({ include: { settings: true } });
      const prefs = await this.preferences.get(tx, memberId);
      const settings = org.settings;
      const ent = (org.entitlements ?? {}) as StoredEntitlements;

      return {
        member: {
          id: member.id,
          platformUserId: member.platformUserId,
          displayName: member.displayName,
          email: member.email,
          avatarUrl: member.avatarUrl,
          platformRoles: member.platformRoles,
          // Una cuenta técnica (E14) no tiene sesión de usuario.
          status: member.status as Exclude<typeof member.status, 'integration'>,
        },
        organization: {
          id: org.id,
          platformOrgId: org.platformOrgId,
          name: org.name,
          defaultLocale: settings?.defaultLocale ?? resolveLocale(),
          timezone: settings?.timezone ?? 'UTC',
          baseCurrency: settings?.baseCurrency ?? null,
          weekStart: settings?.weekStart ?? 1,
          fiscalYearStartMonth: settings?.fiscalYearStartMonth ?? 1,
          demoData: Boolean(settings?.demoDataAt),
        },
        preferences: prefs,
        effective: await this.preferences.effective(tx, memberId),
        entitlements: { plan: ent.plan ?? null, features: ent.features ?? [] },
      };
    });
  }

  @Patch('preferences')
  updatePreferences(
    @Body(new ZodPipe(UpdatePreferencesSchema)) body: UpdatePreferences,
  ): Promise<Preferences> {
    return this.preferences.update(requestContext.require().memberId as string, body);
  }
}
