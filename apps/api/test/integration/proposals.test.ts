import { Test, type TestingModule } from '@nestjs/testing';
import {
  AcceptProposalSchema,
  CreateOpportunitySchema,
  SaveProposalSchema,
  SendProposalSchema,
  type ProposalDto,
  type SaveProposal,
} from '@crm/contracts';
import type { PrismaClient } from '@crm/db';
import { FixedClock, newId } from '@crm/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CLOCK } from '../../src/core/clock/clock';
import { requestContext } from '../../src/core/context/request-context';
import { CoreModule } from '../../src/core/core.module';
import { TenantDb } from '../../src/core/db/tenant-db';
import { AccessAdminService } from '../../src/modules/access/access-admin.service';
import { AccessService } from '../../src/modules/access/access.service';
import { ActivitiesModule } from '../../src/modules/activities/activities.module';
import { CustomersService } from '../../src/modules/customers/customers.service';
import { ensureLeadStatuses } from '../../src/modules/leads/lead-status-defaults';
import { ensureProposalTemplates } from '../../src/modules/proposals/proposal-settings.service';
import { ProposalSettingsService } from '../../src/modules/proposals/proposal-settings.service';
import { ProposalsJobs } from '../../src/modules/proposals/proposals.jobs';
import { ProposalsModule } from '../../src/modules/proposals/proposals.module';
import { ProposalsService } from '../../src/modules/proposals/proposals.service';
import { OpportunitiesService } from '../../src/modules/sales/opportunities.service';
import { ensurePipeline } from '../../src/modules/sales/pipeline-defaults';
import { SalesJobs } from '../../src/modules/sales/sales.jobs';
import { adminClient, seedOrganization, useTestEnv } from './helpers';

const NOW = '2026-12-18T15:00:00.000Z';

/**
 * Propuestas (riesgo muy alto y criterios de E6): F04 completo con aprobación y aceptación que
 * marca ganada, inmutabilidad de lo enviado (API y base de datos), aislamiento y purga.
 */
describe('propuestas', () => {
  const clock = new FixedClock(NOW);
  let admin: PrismaClient;
  let moduleRef: TestingModule;
  let tenantDb: TenantDb;
  let access: AccessService;
  let proposals: ProposalsService;
  let settings: ProposalSettingsService;
  let opportunities: OpportunitiesService;
  let customers: CustomersService;
  let orgId: string;
  let boss: string;
  let ana: string;
  let bruno: string;

  const as = <T>(memberId: string, fn: () => Promise<T>, organizationId = orgId): Promise<T> =>
    requestContext.run(
      { requestId: 't', organizationId, memberId, actorType: 'member', actorId: memberId },
      async () => {
        await access.prepare();
        return fn();
      },
    );

  const seed = async (label: string) => {
    const { orgId: id, memberId: owner } = await seedOrganization(admin, label);
    await tenantDb.run(
      async (tx) => {
        await moduleRef.get(AccessAdminService).ensureTemplates(tx);
        await ensureLeadStatuses(tx);
        await ensurePipeline(tx);
        await ensureProposalTemplates(tx);
      },
      { organizationId: id },
    );
    await admin.orgSettings.update({
      where: { organizationId: id },
      data: { baseCurrency: 'USD' },
    });
    const rows = await admin.role.findMany({ where: { organizationId: id } });
    const roles = Object.fromEntries(rows.map((r) => [r.key, r.id]));
    await admin.member.update({ where: { id: owner }, data: { roleId: roles.crm_admin! } });
    const member = async (name: string) => {
      const memberId = newId();
      await admin.member.create({
        data: {
          id: memberId,
          organizationId: id,
          platformUserId: `usr_${name}_${memberId}`,
          displayName: name,
          email: `${name}@example.test`,
          status: 'active',
          roleId: roles.seller!,
          syncedAt: new Date(),
        },
      });
      return memberId;
    };
    return { id, owner, ana: await member('Ana'), bruno: await member('Bruno') };
  };

  /** Oportunidad de Ana con una propuesta en USD y una línea libre. */
  const draft = async (memberId = ana, discount: SaveProposal['globalDiscount'] = null) => {
    const party = await as(memberId, () => customers.create({ kind: 'company', name: 'Acme' }));
    const o = await as(memberId, () =>
      opportunities.create(
        CreateOpportunitySchema.parse({
          name: 'Licencias',
          partyId: party.id,
          amount: '1000',
          currency: 'USD',
        }),
      ),
    );
    const p = await as(memberId, () => proposals.create({ opportunityId: o.id, currency: 'USD' }));
    const saved = await as(memberId, () =>
      proposals.save(
        p.id,
        SaveProposalSchema.parse({
          title: 'Licencias 2027',
          contactPersonId: null,
          priceListId: null,
          validUntil: '2027-01-17',
          templateId: null,
          locale: 'es',
          intro: null,
          terms: 'Precios sin impuestos',
          notesToCustomer: null,
          globalDiscount: discount,
          sections: [],
          lines: [
            {
              key: 'a',
              sectionKey: null,
              lineType: 'custom',
              productId: null,
              name: 'Implementación',
              description: null,
              quantity: '2',
              unitLabel: 'h',
              unitPrice: '500',
              discount: { type: 'percent', value: '10' },
              discountRuleId: null,
            },
          ],
          version: p.version,
        }),
      ),
    );
    return { opportunity: o, proposal: saved };
  };

  const send = (memberId: string, p: ProposalDto) =>
    as(memberId, () =>
      proposals.send(p.id, SendProposalSchema.parse({ followUpDays: null, version: p.version })),
    );

  beforeAll(async () => {
    useTestEnv();
    admin = adminClient();
    moduleRef = await Test.createTestingModule({
      imports: [CoreModule, ProposalsModule, ActivitiesModule],
    })
      .overrideProvider(CLOCK)
      .useValue(clock)
      .compile();
    await moduleRef.init();
    tenantDb = moduleRef.get(TenantDb);
    access = moduleRef.get(AccessService);
    proposals = moduleRef.get(ProposalsService);
    settings = moduleRef.get(ProposalSettingsService);
    opportunities = moduleRef.get(OpportunitiesService);
    customers = moduleRef.get(CustomersService);
  });

  beforeEach(async () => {
    clock.set(NOW);
    access.invalidate();
    ({ id: orgId, owner: boss, ana, bruno } = await seed('prop'));
  });

  afterAll(async () => {
    await moduleRef?.close();
    await admin?.$disconnect();
  });

  it('F04: aprobación, envío y aceptación que marca ganada la oportunidad', async () => {
    await as(boss, () =>
      settings.createRule({
        name: 'Conceptos libres',
        conditions: { hasCustomLines: true },
        approverType: 'member',
        approverRef: boss,
      }),
    );
    const { opportunity, proposal } = await draft();
    // 2 × 500 con 10 % de descuento en la línea = 900.
    expect(proposal.number).toBe('PRO-2026-0001');
    expect(Number(proposal.current.total)).toBe(900);
    expect(proposal.current.approvalRequired.map((r) => r.name)).toEqual(['Conceptos libres']);

    // Sin aprobar no se envía.
    await expect(send(ana, proposal)).rejects.toMatchObject({ code: 'conflict' });
    const submitted = await as(ana, () =>
      proposals.submit(proposal.id, { comment: null, version: proposal.version }),
    );
    expect(submitted.status).toBe('pending_approval');
    // Ana no puede aprobar su propia propuesta.
    await expect(
      as(ana, () => proposals.approve(proposal.id, { comment: null, version: submitted.version })),
    ).rejects.toBeTruthy();
    const approved = await as(boss, () =>
      proposals.approve(proposal.id, { comment: 'OK', version: submitted.version }),
    );
    expect(approved.current.status).toBe('approved');
    const notice = await admin.notification.findFirst({
      where: { organizationId: orgId, recipientId: boss, proposalId: proposal.id },
    });
    expect(notice?.titleKey).toBe('proposal_approval_requested');

    const sent = await send(ana, approved);
    expect(sent.status).toBe('sent');
    expect(sent.current.lockedAt).not.toBeNull();

    const accepted = await as(ana, () =>
      proposals.accept(
        proposal.id,
        AcceptProposalSchema.parse({ markWon: true, personName: 'Juana', version: sent.version }),
      ),
    );
    expect(accepted.status).toBe('accepted');
    const o = await admin.opportunity.findUniqueOrThrow({ where: { id: opportunity.id } });
    expect(o.status).toBe('won');
    expect(Number(o.amount)).toBe(900);
    // Una sola aceptada por oportunidad.
    const second = await as(ana, () =>
      proposals.create({ opportunityId: opportunity.id, currency: 'USD' }),
    ).catch((e: unknown) => e);
    expect(second).toMatchObject({ code: 'conflict' });
  });

  it('una versión enviada no se modifica: ni por la API ni por SQL', async () => {
    const { proposal } = await draft();
    const sent = await send(ana, proposal);
    const versionId = sent.current.id;

    // API: guardar sobre la versión enviada devuelve conflicto "locked".
    await expect(
      as(ana, () =>
        proposals.save(sent.id, {
          ...SaveProposalSchema.parse({
            title: 'Otra',
            contactPersonId: null,
            priceListId: null,
            validUntil: '2027-01-17',
            templateId: null,
            locale: 'es',
            intro: null,
            terms: null,
            notesToCustomer: null,
            globalDiscount: null,
            sections: [],
            lines: [],
            version: sent.version,
          }),
        }),
      ),
    ).rejects.toMatchObject({ code: 'conflict' });

    // Base de datos: ni el rol de aplicación ni el dueño pueden cambiar la versión o su contenido.
    const attempts = [
      `UPDATE proposal_version SET total = 1 WHERE id = '${versionId}'`,
      `UPDATE proposal_version SET locked_at = NULL WHERE id = '${versionId}'`,
      `UPDATE proposal_line SET unit_price = 1 WHERE version_id = '${versionId}'`,
      `DELETE FROM proposal_line WHERE version_id = '${versionId}'`,
      `INSERT INTO proposal_section (organization_id, id, version_id, title, sort)
         VALUES ('${orgId}', '${newId()}', '${versionId}', 'X', 9)`,
      `DELETE FROM proposal_version WHERE id = '${versionId}'`,
    ];
    for (const sql of attempts) {
      await expect(
        tenantDb.run((tx) => tx.$executeRawUnsafe(sql), { organizationId: orgId }),
        sql,
      ).rejects.toThrow(/locked/);
      await expect(admin.$executeRawUnsafe(sql), sql).rejects.toThrow(/locked/);
    }
    // Lo único permitido: que una versión nueva la reemplace.
    const next = await as(ana, () => proposals.newVersion(sent.id, sent.version));
    expect(next.versionNumber).toBe(2);
    const resent = await send(ana, next);
    const old = await admin.proposalVersion.findUniqueOrThrow({ where: { id: versionId } });
    expect(old.status).toBe('superseded');
    expect(old.total.toFixed(2)).toBe(sent.current.total);
    expect(resent.versions.map((v) => v.status).sort()).toEqual(['sent', 'superseded']);
  });

  it('aislamiento: otro vendedor y otra organización no ven ni tocan la propuesta', async () => {
    const { proposal } = await draft();
    await expect(as(bruno, () => proposals.get(proposal.id))).rejects.toMatchObject({
      code: 'not_found',
    });
    await expect(
      as(bruno, () => proposals.submit(proposal.id, { comment: null, version: proposal.version })),
    ).rejects.toMatchObject({ code: 'not_found' });
    const page = await as(bruno, () =>
      proposals.query({ tab: 'all', sort: 'updatedAt', dir: 'desc', limit: 50 }),
    );
    expect(page.items).toHaveLength(0);
    // Con alcance de toda la organización, el listado la muestra.
    const all = await as(boss, () =>
      proposals.query({ tab: 'all', sort: 'updatedAt', dir: 'desc', limit: 50 }),
    );
    expect(all.items.map((r) => r.id)).toEqual([proposal.id]);

    const other = await seed('prop-b');
    await expect(as(other.owner, () => proposals.get(proposal.id), other.id)).rejects.toMatchObject(
      { code: 'not_found' },
    );
    const leaked = await tenantDb.run(
      (tx) => tx.proposalLine.count({ where: { versionId: proposal.current.id } }),
      { organizationId: other.id },
    );
    expect(leaked).toBe(0);
  });

  it('purgar la oportunidad elimina sus propuestas, aun enviadas, sin dejar restos', async () => {
    const { opportunity, proposal } = await draft();
    await send(ana, proposal);
    await as(boss, () => opportunities.delete(opportunity.id));
    await as(boss, () => moduleRef.get(SalesJobs).purgeOne(opportunity.id));
    expect(await admin.proposal.count({ where: { id: proposal.id } })).toBe(0);
    expect(await admin.proposalVersion.count({ where: { proposalId: proposal.id } })).toBe(0);
    expect(await admin.proposalLine.count({ where: { versionId: proposal.current.id } })).toBe(0);

    // La papelera propia: una propuesta nunca enviada se elimina y se purga.
    const second = await draft(ana);
    await as(boss, () => proposals.delete(second.proposal.id));
    await as(boss, () => moduleRef.get(ProposalsJobs).purgeOne(second.proposal.id));
    expect(await admin.proposal.count({ where: { id: second.proposal.id } })).toBe(0);
  });
});
