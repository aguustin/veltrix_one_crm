import { Inject, Injectable } from '@nestjs/common';
import type { ReportFilters } from '@crm/contracts';
import type { Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import type { Tx } from '../../core/db/prisma.service';
import { AccessService, type AccessContext } from '../access/access.service';
import { ActivityAccess } from '../activities/activity-access';
import { PartyAccess } from '../customers/party-access';
import { LeadAccess } from '../leads/lead-access';
import { ProposalAccess } from '../proposals/proposal-access';
import { OpportunityAccess } from '../sales/opportunity-access';
import { PreferencesService } from '../settings/preferences.service';
import { buildContext, type ReportContext } from './report-context';

/**
 * Contextos de cálculo para objetivos, el constructor y los snapshots. Con `ctx`, sobre lo que esa
 * persona ve (`R-ACC`); con null, sobre toda la organización (sistema).
 */
@Injectable()
export class ReportContexts {
  constructor(
    private readonly access: AccessService,
    private readonly opportunities: OpportunityAccess,
    private readonly leads: LeadAccess,
    private readonly activities: ActivityAccess,
    private readonly parties: PartyAccess,
    private readonly proposals: ProposalAccess,
    private readonly preferences: PreferencesService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async factory(
    tx: Tx,
    ctx: AccessContext | null,
    now: Date = this.clock.now(),
  ): Promise<(filters: ReportFilters) => Promise<ReportContext>> {
    const timezone = ctx
      ? (await this.preferences.effective(tx, ctx.memberId)).timezone
      : (await tx.orgSettings.findFirstOrThrow({ select: { timezone: true } })).timezone;
    const accessors = ctx
      ? {
          access: this.access,
          opportunities: this.opportunities,
          leads: this.leads,
          activities: this.activities,
          parties: this.parties,
          proposals: this.proposals,
        }
      : null;
    return (filters) => buildContext(tx, ctx, filters, accessors, now, timezone);
  }
}
