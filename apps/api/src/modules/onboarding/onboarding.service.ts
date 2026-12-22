import { Inject, Injectable } from '@nestjs/common';
import {
  ADMIN_ROLE_KEY,
  type ChecklistTask,
  type OnboardingState,
  type SectorTemplate,
} from '@crm/contracts';
import { type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AccessService, type AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';

const MAX_TOURS = 50;

/** Estado del asistente, checklist de inicio y recorridos vistos (docs/ux-ui.md §7.20). */
@Injectable()
export class OnboardingService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  state(): Promise<OnboardingState> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const settings = await tx.orgSettings.findUniqueOrThrow({
        where: { organizationId: currentOrganizationId() },
      });
      const progress = await tx.onboardingProgress.findUnique({
        where: { memberId: ctx.memberId },
      });
      const profile = this.profile(ctx);
      return {
        completedAt: settings.onboardingCompletedAt?.toISOString() ?? null,
        sectorTemplate: settings.sectorTemplateKey as SectorTemplate | null,
        demoDataAt: settings.demoDataAt?.toISOString() ?? null,
        canManage: this.access.has(ctx, 'settings.organization.manage'),
        checklist: {
          profile,
          dismissed: Boolean(progress?.checklistDismissedAt),
          tasks: profile ? await this.tasks(tx, ctx, profile) : [],
        },
        toursSeen: progress?.toursSeen ?? [],
      };
    });
  }

  /** Termina (o salta) el asistente: no vuelve a abrirse solo. */
  complete(): Promise<OnboardingState> {
    return this.tenantDb
      .run(async (tx) => {
        const organizationId = currentOrganizationId();
        const settings = await tx.orgSettings.findUniqueOrThrow({ where: { organizationId } });
        if (settings.onboardingCompletedAt) return;
        await tx.orgSettings.update({
          where: { organizationId },
          data: { onboardingCompletedAt: this.clock.now() },
        });
        await this.audit.record(tx, {
          category: 'administration',
          action: 'onboarding.completed',
          entityType: 'settings',
          entityId: organizationId,
        });
      })
      .then(() => this.state());
  }

  dismissChecklist(): Promise<OnboardingState> {
    return this.progress({ checklistDismissedAt: this.clock.now() }).then(() => this.state());
  }

  async tourSeen(tour: string): Promise<void> {
    const ctx = this.access.current();
    await this.tenantDb.run(async (tx) => {
      const current = await tx.onboardingProgress.findUnique({ where: { memberId: ctx.memberId } });
      const seen = current?.toursSeen ?? [];
      if (seen.includes(tour) || seen.length >= MAX_TOURS) return;
      await this.upsert(tx, ctx.memberId, { toursSeen: [...seen, tour] });
    });
  }

  private progress(data: { checklistDismissedAt?: Date }): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run((tx) => this.upsert(tx, ctx.memberId, data));
  }

  private async upsert(
    tx: Tx,
    memberId: string,
    data: { checklistDismissedAt?: Date; toursSeen?: string[] },
  ): Promise<void> {
    const updatedAt = this.clock.now();
    await tx.onboardingProgress.upsert({
      where: { memberId },
      create: { memberId, organizationId: currentOrganizationId(), updatedAt, ...data },
      update: { ...data, updatedAt },
    });
  }

  /** Administrador del CRM: configuración. Quien carga datos comerciales: primeros registros. */
  private profile(ctx: AccessContext): 'admin' | 'seller' | null {
    if (ctx.role?.key === ADMIN_ROLE_KEY) return 'admin';
    const creates =
      this.access.has(ctx, 'customers.create') ||
      this.access.has(ctx, 'leads.create') ||
      this.access.has(ctx, 'opportunities.create');
    return creates ? 'seller' : null;
  }

  private async tasks(
    tx: Tx,
    ctx: AccessContext,
    profile: 'admin' | 'seller',
  ): Promise<OnboardingState['checklist']['tasks']> {
    const task = (key: ChecklistTask, done: boolean, href: string) => ({ key, done, href });
    if (profile === 'admin') {
      const settings = await tx.orgSettings.findUniqueOrThrow({
        where: { organizationId: currentOrganizationId() },
      });
      const [teams, pending, data] = await Promise.all([
        tx.team.count(),
        tx.member.count({ where: { status: 'active', roleId: null } }),
        tx.party
          .count({ where: { isDemo: false, deletedAt: null } })
          .then(async (n) =>
            n > 0 ? n : tx.lead.count({ where: { isDemo: false, deletedAt: null } }),
          ),
      ]);
      return [
        task('organization', Boolean(settings.baseCurrency), '/settings/organization'),
        task('template', Boolean(settings.sectorTemplateKey), '/onboarding?step=template'),
        task('teams', teams > 0, '/settings/teams'),
        task('roles', pending === 0, '/settings/users'),
        task('data', data > 0, '/settings/imports/new'),
      ];
    }
    const own = { ownerId: ctx.memberId, deletedAt: null, isDemo: false };
    const [preferences, customers, leads, opportunities, activities] = await Promise.all([
      tx.userPreference.count({ where: { memberId: ctx.memberId } }),
      tx.party.count({ where: own }),
      tx.lead.count({ where: own }),
      tx.opportunity.count({ where: own }),
      tx.activity.count({ where: { ownerId: ctx.memberId, deletedAt: null } }),
    ]);
    const list: OnboardingState['checklist']['tasks'] = [
      task('preferences', preferences > 0, '/settings/me'),
    ];
    if (this.access.has(ctx, 'customers.create')) {
      list.push(task('customer', customers > 0, '/customers'));
    }
    if (this.access.has(ctx, 'leads.create')) list.push(task('lead', leads > 0, '/leads'));
    if (this.access.has(ctx, 'opportunities.create')) {
      list.push(task('opportunity', opportunities > 0, '/opportunities'));
    }
    list.push(task('activity', activities > 0, '/activities'));
    return list;
  }
}
