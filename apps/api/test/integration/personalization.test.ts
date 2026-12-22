import { Test, type TestingModule } from '@nestjs/testing';
import {
  CreateLeadSchema,
  CreateOpportunitySchema,
  CreateSavedViewSchema,
  type CreateOpportunity,
} from '@crm/contracts';
import type { PrismaClient } from '@crm/db';
import { FixedClock, newId } from '@crm/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CLOCK } from '../../src/core/clock/clock';
import { requestContext } from '../../src/core/context/request-context';
import { CoreModule } from '../../src/core/core.module';
import { TenantDb } from '../../src/core/db/tenant-db';
import { AccessAdminService } from '../../src/modules/access/access-admin.service';
import { AccessModule } from '../../src/modules/access/access.module';
import { AccessService } from '../../src/modules/access/access.service';
import { CustomersService } from '../../src/modules/customers/customers.service';
import { CustomFieldsService } from '../../src/modules/customization/custom-fields.service';
import { RequirementsService } from '../../src/modules/customization/requirements.service';
import { SavedViewsService } from '../../src/modules/customization/views.service';
import { ensureLeadStatuses } from '../../src/modules/leads/lead-status-defaults';
import { LeadsModule } from '../../src/modules/leads/leads.module';
import { LeadsService } from '../../src/modules/leads/leads.service';
import { OpportunitiesService } from '../../src/modules/sales/opportunities.service';
import { ensurePipeline } from '../../src/modules/sales/pipeline-defaults';
import { SalesModule } from '../../src/modules/sales/sales.module';
import { adminClient, seedOrganization, useTestEnv } from './helpers';

const NOW = '2026-03-12T15:00:00.000Z';

/**
 * E8 (riesgo alto): los campos obligatorios bloquean la transición por todos los caminos y sin
 * dejar registros a medio cambiar; las vistas de equipo sólo las ven sus miembros.
 */
describe('personalization', () => {
  const clock = new FixedClock(NOW);
  let admin: PrismaClient;
  let moduleRef: TestingModule;
  let tenantDb: TenantDb;
  let access: AccessService;
  let opportunities: OpportunitiesService;
  let leads: LeadsService;
  let customers: CustomersService;
  let requirements: RequirementsService;
  let fields: CustomFieldsService;
  let views: SavedViewsService;
  let orgId: string;
  let boss: string;
  let ana: string;
  let bruno: string;

  const as = <T>(memberId: string, fn: () => Promise<T>): Promise<T> =>
    requestContext.run(
      { requestId: 't', organizationId: orgId, memberId, actorType: 'member', actorId: memberId },
      async () => {
        access.invalidate();
        await access.prepare();
        return fn();
      },
    );
  const create = (memberId: string, input: Omit<CreateOpportunity, 'contacts'>) =>
    as(memberId, () => opportunities.create(CreateOpportunitySchema.parse(input)));

  beforeAll(async () => {
    useTestEnv();
    admin = adminClient();
    moduleRef = await Test.createTestingModule({
      imports: [CoreModule, AccessModule, SalesModule, LeadsModule],
    })
      .overrideProvider(CLOCK)
      .useValue(clock)
      .compile();
    await moduleRef.init();
    tenantDb = moduleRef.get(TenantDb);
    access = moduleRef.get(AccessService);
    opportunities = moduleRef.get(OpportunitiesService);
    leads = moduleRef.get(LeadsService);
    customers = moduleRef.get(CustomersService);
    requirements = moduleRef.get(RequirementsService, { strict: false });
    fields = moduleRef.get(CustomFieldsService, { strict: false });
    views = moduleRef.get(SavedViewsService, { strict: false });
  });

  beforeEach(async () => {
    const seeded = await seedOrganization(admin, 'e8');
    orgId = seeded.orgId;
    boss = seeded.memberId;
    await tenantDb.run(
      async (tx) => {
        await moduleRef.get(AccessAdminService).ensureTemplates(tx);
        await ensureLeadStatuses(tx);
        await ensurePipeline(tx);
      },
      { organizationId: orgId },
    );
    await admin.orgSettings.update({
      where: { organizationId: orgId },
      data: { baseCurrency: 'ARS' },
    });
    const roles = Object.fromEntries(
      (await admin.role.findMany({ where: { organizationId: orgId } })).map((r) => [r.key, r.id]),
    );
    await admin.member.update({ where: { id: boss }, data: { roleId: roles.crm_admin! } });
    const member = async (name: string, role: string) => {
      const id = newId();
      await admin.member.create({
        data: {
          id,
          organizationId: orgId,
          platformUserId: `usr_${name}_${id}`,
          displayName: name,
          email: `${name}@example.test`,
          status: 'active',
          roleId: roles[role]!,
          syncedAt: new Date(),
        },
      });
      return id;
    };
    ana = await member('Ana', 'supervisor');
    bruno = await member('Bruno', 'seller');
  });

  afterAll(async () => {
    await moduleRef?.close();
    await admin?.$disconnect();
  });

  it('exige los campos de la etapa, el tipo y el estado por todos los caminos', async () => {
    const stages = await admin.pipelineStage.findMany({
      where: { organizationId: orgId, category: 'open' },
      orderBy: { sort: 'asc' },
    });
    const [first, second] = stages as [(typeof stages)[0], (typeof stages)[0]];
    await as(boss, () =>
      fields.create('opportunity', { label: { es: 'Código' }, fieldType: 'text', key: 'code' }),
    );
    await as(boss, () =>
      requirements.set({
        entity: 'opportunity',
        condition: 'stage',
        value: second.id,
        fields: ['amount', 'cf:code'],
      }),
    );
    const party = await as(boss, () => customers.create({ kind: 'company', name: 'Norte SA' }));

    // Alta directamente en la etapa (API e importación usan el mismo camino).
    await expect(
      create(boss, { name: 'Sin datos', partyId: party.id, stageId: second.id }),
    ).rejects.toMatchObject({
      code: 'validation_failed',
      fieldErrors: expect.arrayContaining([
        { path: 'amount', code: 'required' },
        { path: 'customFields.code', code: 'required' },
      ]),
    });

    // Cambio de etapa (tablero y ficha): falla sin tocar el registro.
    const bare = await create(boss, { name: 'Bare', partyId: party.id });
    await expect(
      as(boss, () =>
        opportunities.moveStage(bare.id, { stageId: second.id, version: bare.version }),
      ),
    ).rejects.toMatchObject({ code: 'validation_failed' });
    const unchanged = await admin.opportunity.findUniqueOrThrow({ where: { id: bare.id } });
    expect(unchanged.stageId).toBe(first.id);
    expect(unchanged.version).toBe(bare.version);

    // Acción masiva: el completo pasa; el incompleto se informa y queda como estaba.
    const full = await create(boss, {
      name: 'Full',
      partyId: party.id,
      amount: '100',
      currency: 'ARS',
      customFields: { code: 'A-1' },
    });
    const result = await as(boss, () =>
      opportunities.bulk({
        ids: [bare.id, full.id],
        action: { type: 'stage', stageId: second.id },
      }),
    );
    expect(result.done).toEqual([full.id]);
    expect(result.failed).toEqual([{ id: bare.id, code: 'required_fields' }]);
    expect((await admin.opportunity.findUniqueOrThrow({ where: { id: bare.id } })).stageId).toBe(
      first.id,
    );
    const historyOfBare = await admin.opportunityStageHistory.count({
      where: { opportunityId: bare.id },
    });
    expect(historyOfBare).toBe(1);

    // Mientras sigue en la etapa, no se vacía lo exigido; lo demás se edita normalmente.
    const moved = await as(boss, () => opportunities.get(full.id));
    await expect(
      as(boss, () => opportunities.update(full.id, { amount: null, version: moved.version })),
    ).rejects.toMatchObject({ code: 'validation_failed' });
    await expect(
      as(boss, () =>
        opportunities.update(full.id, { customFields: { code: null }, version: moved.version }),
      ),
    ).rejects.toMatchObject({ code: 'validation_failed' });
    const renamed = await as(boss, () =>
      opportunities.update(full.id, { name: 'Full 2', version: moved.version }),
    );
    expect(renamed.name).toBe('Full 2');

    // Tipo de negocio: entrar en "renovación" exige sus campos.
    await as(boss, () =>
      requirements.set({
        entity: 'opportunity',
        condition: 'deal_type',
        value: 'renewal',
        fields: ['expectedCloseDate'],
      }),
    );
    await expect(
      as(boss, () =>
        opportunities.update(full.id, { dealType: 'renewal', version: renamed.version }),
      ),
    ).rejects.toMatchObject({
      fieldErrors: [{ path: 'expectedCloseDate', code: 'required' }],
    });
    const renewal = await as(boss, () =>
      opportunities.update(full.id, {
        dealType: 'renewal',
        expectedCloseDate: '2026-06-30',
        version: renamed.version,
      }),
    );
    expect(renewal.dealType).toBe('renewal');

    // Estado de lead: cambiar a "calificado" exige correo.
    const qualified = await admin.leadStatus.findFirstOrThrow({
      where: { organizationId: orgId, category: 'qualified' },
    });
    await as(boss, () =>
      requirements.set({
        entity: 'lead',
        condition: 'lead_status',
        value: qualified.id,
        fields: ['email'],
      }),
    );
    const lead = await as(boss, () => leads.create(CreateLeadSchema.parse({ firstName: 'Lía' })));
    await expect(
      as(boss, () => leads.setStatus(lead.id, qualified.id, lead.version)),
    ).rejects.toMatchObject({ fieldErrors: [{ path: 'email', code: 'required' }] });
    const withEmail = await as(boss, () =>
      leads.update(lead.id, {
        contactPoints: [
          { type: 'email', label: 'work', value: 'lia@example.test', isPrimary: true },
        ],
        version: lead.version,
      }),
    );
    const done = await as(boss, () => leads.setStatus(lead.id, qualified.id, withEmail.version));
    expect(done.statusId).toBe(qualified.id);

    // Una regla sobre un campo sensible no se acepta: quien no lo ve no podría completarlo.
    await as(boss, () =>
      fields.create('opportunity', {
        label: { es: 'Margen' },
        fieldType: 'number',
        key: 'margin',
        isSensitive: true,
      }),
    );
    await expect(
      as(boss, () =>
        requirements.set({
          entity: 'opportunity',
          condition: 'stage',
          value: first.id,
          fields: ['cf:margin'],
        }),
      ),
    ).rejects.toMatchObject({ fieldErrors: [{ path: 'fields.0', code: 'sensitive_not_allowed' }] });
  });

  it('las vistas de equipo sólo las ven sus miembros y las publica su supervisor', async () => {
    const team = newId();
    await admin.team.create({ data: { id: team, organizationId: orgId, name: 'Norte' } });
    await admin.teamMembership.create({
      data: { organizationId: orgId, teamId: team, memberId: ana, teamRole: 'supervisor' },
    });
    const config = { filters: [], sort: [] };
    const draft = (name: string, extra: object) =>
      CreateSavedViewSchema.parse({ entityType: 'opportunities', name, config, ...extra });

    // Un vendedor fuera del equipo no puede publicar para él ni para la organización.
    await expect(
      as(bruno, () => views.create(draft('Robada', { visibility: 'team', teamId: team }))),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      as(bruno, () => views.create(draft('Global', { visibility: 'org' }))),
    ).rejects.toMatchObject({ code: 'forbidden' });

    // La supervisora publica para su equipo; ella la ve, el de afuera no.
    const shared = await as(ana, () =>
      views.create(draft('Del equipo', { visibility: 'team', teamId: team })),
    );
    expect((await as(ana, () => views.list('opportunities'))).items.map((v) => v.id)).toContain(
      shared.id,
    );
    expect((await as(bruno, () => views.list('opportunities'))).items).toHaveLength(0);
    await expect(as(bruno, () => views.pin(shared.id, true))).rejects.toMatchObject({
      code: 'not_found',
    });
    await expect(
      as(bruno, () => views.update(shared.id, { name: 'Mía', version: shared.version })),
    ).rejects.toMatchObject({ code: 'not_found' });

    // Al entrar al equipo como miembro la ve, pero no la puede cambiar.
    await admin.teamMembership.create({
      data: { organizationId: orgId, teamId: team, memberId: bruno, teamRole: 'member' },
    });
    const seen = (await as(bruno, () => views.list('opportunities'))).items;
    expect(seen.map((v) => [v.id, v.canEdit])).toEqual([[shared.id, false]]);
    await expect(
      as(bruno, () => views.update(shared.id, { name: 'Mía', version: shared.version })),
    ).rejects.toMatchObject({ code: 'forbidden' });

    // Las privadas siguen siendo de su dueño.
    const own = await as(bruno, () => views.create(draft('Mía', {})));
    expect((await as(ana, () => views.list('opportunities'))).items.map((v) => v.id)).not.toContain(
      own.id,
    );

    // Por defecto por rol: sólo una vista de organización.
    const sellerRole = (await admin.member.findUniqueOrThrow({ where: { id: bruno } })).roleId!;
    await expect(
      as(boss, () =>
        views.setRoleDefault({
          roleId: sellerRole,
          entityType: 'opportunities',
          viewId: shared.id,
        }),
      ),
    ).rejects.toMatchObject({ fieldErrors: [{ path: 'viewId', code: 'not_shared' }] });
    const global = await as(boss, () => views.create(draft('Global', { visibility: 'org' })));
    await as(boss, () =>
      views.setRoleDefault({ roleId: sellerRole, entityType: 'opportunities', viewId: global.id }),
    );
    expect((await as(bruno, () => views.list('opportunities'))).defaultViewId).toBe(global.id);
    // Dejar de compartirla quita la vista por defecto.
    await as(boss, () =>
      views.update(global.id, { visibility: 'private', version: global.version }),
    );
    expect((await as(bruno, () => views.list('opportunities'))).defaultViewId).toBeNull();
  });
});
