import { Test, type TestingModule } from '@nestjs/testing';
import {
  CreateOpportunitySchema,
  WinOpportunitySchema,
  type CreateComment,
  type RichTextNode,
} from '@crm/contracts';
import type { PrismaClient } from '@crm/db';
import { addDays, localDate, newId } from '@crm/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { requestContext } from '../../src/core/context/request-context';
import { CoreModule } from '../../src/core/core.module';
import { TenantDb } from '../../src/core/db/tenant-db';
import { AccessAdminService } from '../../src/modules/access/access-admin.service';
import { AccessService } from '../../src/modules/access/access.service';
import { CommentsModule, CommentsService } from '../../src/modules/collaboration/comments';
import { NotesService } from '../../src/modules/collaboration/notes.service';
import { CustomersService } from '../../src/modules/customers/customers.service';
import { ensureLeadStatuses } from '../../src/modules/leads/lead-status-defaults';
import { CurrencyService } from '../../src/modules/settings/currency.service';
import { SettingsModule } from '../../src/modules/settings/settings.module';
import { SettingsService } from '../../src/modules/settings/settings.service';
import { OpportunitiesService } from '../../src/modules/sales/opportunities.service';
import { ensurePipeline } from '../../src/modules/sales/pipeline-defaults';
import { adminClient, seedOrganization, useTestEnv } from './helpers';

const doc = (...mentions: { id: string; label: string }[]): CreateComment['body'] => ({
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Hola ' },
        ...mentions.map((m) => ({ type: 'mention', attrs: m }) as RichTextNode),
      ],
    },
  ],
});

/**
 * Riesgo muy alto (E13):
 * - una mención no debe revelar un registro: avisa sólo si la persona mencionada lo ve;
 * - el cambio de moneda base reescribe todos los importes en moneda base de la organización.
 */
describe('colaboración y multimoneda (E13)', () => {
  let admin: PrismaClient;
  let moduleRef: TestingModule;
  let access: AccessService;

  const as = <T>(organizationId: string, memberId: string, fn: () => Promise<T>): Promise<T> =>
    requestContext.run(
      { requestId: 't', organizationId, memberId, actorType: 'member', actorId: memberId },
      async () => {
        access.invalidate();
        await access.prepare();
        return fn();
      },
    );

  const seed = async (label: string) => {
    const { orgId, memberId: boss } = await seedOrganization(admin, label);
    await moduleRef.get(TenantDb).run(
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
    const seller = async (name: string) => {
      const id = newId();
      await admin.member.create({
        data: {
          id,
          organizationId: orgId,
          platformUserId: `usr_${name}_${id}`,
          displayName: name,
          email: `${name}@example.test`,
          status: 'active',
          roleId: roles.seller!,
          syncedAt: new Date(),
        },
      });
      return id;
    };
    return { orgId, boss, ana: await seller('Ana'), bruno: await seller('Bruno') };
  };

  beforeAll(async () => {
    useTestEnv();
    admin = adminClient();
    moduleRef = await Test.createTestingModule({
      imports: [CoreModule, CommentsModule, SettingsModule],
    }).compile();
    await moduleRef.init();
    access = moduleRef.get(AccessService);
  });

  afterAll(async () => {
    await moduleRef?.close();
    await admin?.$disconnect();
  });

  it('una mención avisa sólo a quien ve el registro', async () => {
    const { orgId, boss, ana, bruno } = await seed('mentions');
    const customers = moduleRef.get(CustomersService, { strict: false });
    const comments = moduleRef.get(CommentsService);
    const notes = moduleRef.get(NotesService, { strict: false });
    const mentioned = (memberId: string) =>
      admin.notification.count({
        where: { organizationId: orgId, recipientId: memberId, type: 'mention' },
      });

    // Ana (vendedora) ve sólo lo suyo; Bruno, otro vendedor, no ve el cliente de Ana.
    const party = await as(orgId, ana, () =>
      customers.create({ kind: 'company', name: 'Cliente de Ana SA' }),
    );
    const comment = await as(orgId, ana, () =>
      comments.create('customer', party.id, {
        body: doc({ id: boss, label: 'Jefa' }, { id: bruno, label: 'Bruno' }),
      }),
    );
    expect(await mentioned(boss)).toBe(1);
    expect(await mentioned(bruno)).toBe(0);
    expect(comment.unnotified.map((m) => m.id)).toEqual([bruno]);

    // Editar el texto no repite el aviso.
    await as(orgId, ana, () =>
      comments.update(comment.id, { body: doc({ id: boss, label: 'Jefa' }) }),
    );
    expect(await mentioned(boss)).toBe(1);

    // La persona mencionada que no ve el registro tampoco puede leer el comentario.
    await expect(
      as(orgId, bruno, () => comments.list('customer', party.id, { limit: 20 })),
    ).rejects.toMatchObject({ code: 'not_found' });

    // Una nota privada no avisa a nadie; una compartida sí.
    await as(orgId, ana, () =>
      notes.create(
        { kind: 'party', id: party.id },
        { body: doc({ id: boss, label: 'Jefa' }), visibility: 'private', isPinned: false },
      ),
    );
    expect(await mentioned(boss)).toBe(1);
    await as(orgId, ana, () =>
      notes.create(
        { kind: 'party', id: party.id },
        { body: doc({ id: boss, label: 'Jefa' }), visibility: 'shared', isPinned: false },
      ),
    );
    expect(await mentioned(boss)).toBe(2);

    // Cuando Bruno pasa a tener acceso, una mención nueva sí le avisa.
    await admin.party.update({ where: { id: party.id }, data: { ownerId: bruno } });
    await as(orgId, boss, () =>
      comments.create('customer', party.id, { body: doc({ id: bruno, label: 'Bruno' }) }),
    );
    expect(await mentioned(bruno)).toBe(1);
  });

  it('el cambio de moneda base reconvierte cada importe con la tasa de su fecha', async () => {
    const { orgId, boss } = await seed('base-currency');
    const settings = moduleRef.get(SettingsService);
    const currency = moduleRef.get(CurrencyService);
    const customers = moduleRef.get(CustomersService, { strict: false });
    const opportunities = moduleRef.get(OpportunitiesService, { strict: false });
    const today = localDate(new Date(), 'UTC');

    await as(orgId, boss, async () => {
      await settings.enableCurrency('USD');
      // 1 USD = 1000 ARS desde hace 10 días; 1 USD = 1200 ARS desde hoy.
      await settings.upsertRate('USD', { date: addDays(today, -10), rateToBase: '1000' });
      await settings.upsertRate('USD', { date: today, rateToBase: '1200' });
    });
    const party = await as(orgId, boss, () =>
      customers.create({ kind: 'company', name: 'Multimoneda SA' }),
    );
    const usd = await as(orgId, boss, () =>
      opportunities.create(
        CreateOpportunitySchema.parse({
          name: 'En dólares',
          partyId: party.id,
          amount: '100',
          currency: 'USD',
        }),
      ),
    );
    const ars = await as(orgId, boss, () =>
      opportunities.create(
        CreateOpportunitySchema.parse({
          name: 'En pesos',
          partyId: party.id,
          amount: '1200',
          currency: 'ARS',
        }),
      ),
    );
    // amount_base sólo se fija al cerrar (D09): se ganan con la tasa de hoy.
    for (const o of [usd, ars]) {
      await as(orgId, boss, () =>
        opportunities.win(o.id, WinOpportunitySchema.parse({ version: o.version })),
      );
    }
    const before = await admin.opportunity.findMany({
      where: { id: { in: [usd.id, ars.id] } },
      select: { id: true, amountBase: true },
    });
    expect(Number(before.find((o) => o.id === usd.id)?.amountBase)).toBe(120_000);
    expect(Number(before.find((o) => o.id === ars.id)?.amountBase)).toBe(1200);

    const preview = await as(orgId, boss, () => settings.baseCurrencyPreview('USD'));
    expect(preview.blockers).toEqual([]);
    const change = await as(orgId, boss, () => settings.startBaseCurrencyChange('USD'));
    await currency.run(orgId, change.id);
    // Si la cola lo tomó primero, se espera a que termine.
    for (let i = 0; i < 50; i++) {
      const row = await admin.baseCurrencyChange.findUniqueOrThrow({ where: { id: change.id } });
      if (row.status === 'done' || row.status === 'failed') break;
      await new Promise((r) => setTimeout(r, 200));
    }
    const done = await admin.baseCurrencyChange.findUniqueOrThrow({ where: { id: change.id } });
    expect(done).toMatchObject({ status: 'done', error: null });

    const after = await admin.opportunity.findMany({
      where: { id: { in: [usd.id, ars.id] } },
      select: { id: true, amountBase: true, fxRate: true },
    });
    const a = (id: string) => after.find((o) => o.id === id)!;
    // Cada importe se divide por la tasa del día de su cierre (hoy: 1200).
    expect(Number(a(usd.id).amountBase)).toBe(100);
    expect(Number(a(usd.id).fxRate)).toBe(1);
    expect(Number(a(ars.id).amountBase)).toBe(1);

    // El historial de etapas (inmutable para la aplicación) también queda en la nueva base.
    const history = await admin.opportunityStageHistory.findMany({
      where: { opportunityId: { in: [usd.id, ars.id] }, amountBaseAtChange: { not: null } },
      select: { opportunityId: true, amountBaseAtChange: true },
    });
    expect(history.length).toBeGreaterThan(0);
    for (const h of history) {
      expect(Number(h.amountBaseAtChange)).toBe(h.opportunityId === usd.id ? 100 : 1);
    }

    const org = await admin.orgSettings.findUniqueOrThrow({ where: { organizationId: orgId } });
    expect(org.baseCurrency).toBe('USD');
    expect(org.baseCurrencyChangedAt).not.toBeNull();
    const rates = await admin.exchangeRate.findMany({
      where: { organizationId: orgId },
      orderBy: { rateDate: 'asc' },
    });
    // La moneda anterior pasa a tener tasas (inversas) y la nueva deja de tenerlas.
    expect(rates.map((r) => r.currency)).toEqual(['ARS', 'ARS']);
    expect(rates.map((r) => Number(r.rateToBase))).toEqual(
      [0.001, 1 / 1200].map((n) => Number(n.toFixed(10))),
    );

    // No se puede volver a cambiar antes de 30 días.
    const again = await as(orgId, boss, () => settings.baseCurrencyPreview('ARS'));
    expect(again.blockers).toContain('recent_change');
    const audit = await admin.auditLog.count({
      where: { organizationId: orgId, action: 'settings.base_currency_changed' },
    });
    expect(audit).toBe(1);
  });
});
