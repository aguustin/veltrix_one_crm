import { createHmac } from 'node:crypto';
import { Test, type TestingModule } from '@nestjs/testing';
import { CreateCustomerSchema, ErrorCode } from '@crm/contracts';
import type { PrismaClient } from '@crm/db';
import { newId } from '@crm/shared';
import type { Job } from 'bullmq';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { requestContext } from '../../src/core/context/request-context';
import { CoreModule } from '../../src/core/core.module';
import { TenantDb } from '../../src/core/db/tenant-db';
import { AppError } from '../../src/core/errors/app-error';
import { AccessAdminService } from '../../src/modules/access/access-admin.service';
import { AccessService } from '../../src/modules/access/access.service';
import { CommunicationModule } from '../../src/modules/communication/communication.module';
import { WhatsAppWebhookController } from '../../src/modules/communication/whatsapp/whatsapp.controller';
import { WhatsAppInbound } from '../../src/modules/communication/whatsapp/whatsapp-inbound';
import { WhatsAppService } from '../../src/modules/communication/whatsapp/whatsapp.service';
import { CustomersService } from '../../src/modules/customers/customers.service';
import { ensureLeadStatuses } from '../../src/modules/leads/lead-status-defaults';
import { ensurePipeline } from '../../src/modules/sales/pipeline-defaults';
import { adminClient, seedOrganization, useTestEnv } from './helpers';

const codeOf = async (p: Promise<unknown>): Promise<string | undefined> => {
  try {
    await p;
    return undefined;
  } catch (e) {
    return e instanceof AppError ? e.code : String(e);
  }
};

const PHONE = '5491155551234';

/**
 * Riesgo muy alto (E16, D35): mensajes de terceros que llegan por un webhook público.
 * - Sólo se acepta lo firmado con el secreto de la app; cada número lleva a su organización.
 * - Un teléfono desconocido queda "Sin vincular": sin responsable, sólo con alcance de organización.
 * - La coincidencia de teléfono es exacta.
 * - Fuera de las 24 h sólo plantilla y con consentimiento; "BAJA" lo impide.
 * - Los estados no retroceden.
 */
describe('WhatsApp (E16)', () => {
  const sent: { to: string; kind: string }[] = [];
  const fake = {
    number: () => Promise.resolve({ id: 'x', display_phone_number: '+54 11 5555-0100' }),
    sendText: (_t: string, _p: string, to: string) => {
      sent.push({ to, kind: 'text' });
      return Promise.resolve({ providerMessageId: `wamid.out.${newId()}` });
    },
    sendTemplate: (_t: string, _p: string, to: string) => {
      sent.push({ to, kind: 'template' });
      return Promise.resolve({ providerMessageId: `wamid.out.${newId()}` });
    },
    templates: () => Promise.resolve([]),
    media: () => Promise.resolve(null),
  };

  let admin: PrismaClient;
  let moduleRef: TestingModule;
  let access: AccessService;

  type Org = { id: string; ana: string; gerente: string; numberId: string; pn: string };
  let a: Org;
  let b: Org;

  const as = <T>(org: Org, memberId: string, fn: () => Promise<T>): Promise<T> =>
    requestContext.run(
      { requestId: 't', organizationId: org.id, memberId, actorType: 'member', actorId: memberId },
      async () => {
        access.invalidate();
        await access.prepare();
        return fn();
      },
    );
  const wa = () => moduleRef.get(WhatsAppService);
  const inbound = () =>
    moduleRef.get(WhatsAppInbound) as unknown as {
      inbound(job: Job): Promise<unknown>;
      send(job: Job): Promise<unknown>;
    };
  const webhook = (pn: string, value: Record<string, unknown>) =>
    inbound().inbound({
      id: `t-${newId()}`,
      data: {
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              { field: 'messages', value: { metadata: { phone_number_id: pn }, ...value } },
            ],
          },
        ],
      },
    } as unknown as Job);
  const message = (pn: string, from: string, text: string, at = new Date()) =>
    webhook(pn, {
      contacts: [{ wa_id: from, profile: { name: 'Pedro WA' } }],
      messages: [
        {
          from,
          id: `wamid.in.${newId()}`,
          timestamp: String(Math.floor(at.getTime() / 1000)),
          type: 'text',
          text: { body: text },
        },
      ],
    });
  const status = (pn: string, id: string, s: string) =>
    webhook(pn, {
      statuses: [{ id, status: s, timestamp: String(Math.floor(Date.now() / 1000)) }],
    });
  const deliver = (org: Org, messageId: string) =>
    inbound().send({
      id: `t-${messageId}`,
      data: { organizationId: org.id, messageId },
      attemptsMade: 0,
      opts: { attempts: 3 },
    } as unknown as Job);
  const conversations = (org: Org) =>
    admin.whatsAppConversation.findMany({ where: { organizationId: org.id } });

  const seed = async (label: string): Promise<Org> => {
    const { orgId: id } = await seedOrganization(admin, label);
    await admin.organizationRef.update({
      where: { id },
      data: { entitlements: { features: ['crm.communication', 'crm.integrations.whatsapp'] } },
    });
    await moduleRef.get(TenantDb).run(
      async (tx) => {
        await moduleRef.get(AccessAdminService).ensureTemplates(tx);
        await ensureLeadStatuses(tx);
        await ensurePipeline(tx);
      },
      { organizationId: id },
    );
    const roles = Object.fromEntries(
      (await admin.role.findMany({ where: { organizationId: id } })).map((r) => [r.key, r.id]),
    );
    const member = async (name: string, role: string) => {
      const m = newId();
      await admin.member.create({
        data: {
          id: m,
          organizationId: id,
          platformUserId: `usr_${name}_${m}`,
          displayName: name,
          email: `${name}-${m.slice(-6)}@empresa.test`,
          status: 'active',
          roleId: roles[role]!,
          syncedAt: new Date(),
        },
      });
      return m;
    };
    const ana = await member('Ana', 'seller');
    const gerente = await member('Gerente', 'management');
    const numberId = newId();
    const pn = `pn_${label}_${numberId.slice(-6)}`;
    await admin.whatsAppNumber.create({
      data: {
        id: numberId,
        organizationId: id,
        phoneNumberId: pn,
        wabaId: 'waba',
        displayPhone: '+54 11 5555-0100',
        name: 'Ventas',
        tokenCiphertext: wa().box.seal('dev-token'),
        createdBy: gerente,
      },
    });
    await admin.whatsAppTemplate.create({
      data: {
        id: newId(),
        organizationId: id,
        numberId,
        name: 'seguimiento',
        language: 'es',
        category: 'MARKETING',
        status: 'APPROVED',
        bodyText: 'Hola {{1}}',
        paramCount: 1,
        syncedAt: new Date(),
      },
    });
    return { id, ana, gerente, numberId, pn };
  };

  beforeAll(async () => {
    useTestEnv();
    admin = adminClient();
    moduleRef = await Test.createTestingModule({
      imports: [CoreModule, CommunicationModule],
    }).compile();
    await moduleRef.init();
    access = moduleRef.get(AccessService);
    (wa() as unknown as { api: typeof fake }).api = fake;
  });

  beforeEach(async () => {
    sent.length = 0;
    a = await seed('wa_a');
    b = await seed('wa_b');
  });

  afterAll(async () => {
    await moduleRef?.close();
    await admin?.$disconnect();
  });

  it('el webhook exige la firma de Meta sobre el cuerpo crudo', async () => {
    const controller = moduleRef.get(WhatsAppWebhookController);
    const accept = vi.spyOn(moduleRef.get(WhatsAppInbound), 'accept').mockResolvedValue();
    const raw = Buffer.from(JSON.stringify({ object: 'whatsapp_business_account', entry: [] }));
    const sign = (secret: string) =>
      `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
    const call = (signature?: string) =>
      controller.receive({
        rawBody: raw,
        headers: signature ? { 'x-hub-signature-256': signature } : {},
      } as never);

    expect(await codeOf(call())).toBe(ErrorCode.invalidSignature);
    expect(await codeOf(call(sign('otro-secreto-cualquiera')))).toBe(ErrorCode.invalidSignature);
    expect(accept).not.toHaveBeenCalled();
    await call(sign('dev-whatsapp-app-secret'));
    expect(accept).toHaveBeenCalledTimes(1);
    accept.mockRestore();
  });

  it('cada número lleva a su organización; vincula por teléfono exacto y no duplica', async () => {
    const customer = await as(a, a.ana, () =>
      moduleRef.get(CustomersService).create(
        CreateCustomerSchema.parse({
          kind: 'person',
          firstName: 'Pedro',
          contactPoints: [{ type: 'mobile', value: '+54 9 11 5555 1234', isPrimary: true }],
        }),
      ),
    );

    // Mismo teléfono a los números de A y de B: cada uno en su organización.
    await message(a.pn, PHONE, 'Hola A');
    await message(b.pn, PHONE, 'Hola B');
    await message('pn_desconocido', PHONE, 'Nadie');
    const [inA] = await conversations(a);
    const [inB] = await conversations(b);
    expect((await conversations(a)).length).toBe(1);
    expect((await conversations(b)).length).toBe(1);
    expect(inA).toMatchObject({ contactPhone: `+${PHONE}`, ownerId: a.ana, linkCount: 1 });
    // En B no hay cliente con ese teléfono: lo de A no se usa.
    expect(inB).toMatchObject({ ownerId: null, linkCount: 0 });
    const links = await admin.whatsAppConversationLink.findMany({
      where: { conversationId: inA!.id },
    });
    expect(links.map((l) => l.partyId)).toEqual([customer.id]);
    expect(
      await admin.notification.count({
        where: { organizationId: a.id, recipientId: a.ana, type: 'whatsapp_received' },
      }),
    ).toBe(1);

    // Un mensaje repetido por Meta no se registra dos veces.
    const repeated = {
      contacts: [],
      messages: [{ from: PHONE, id: 'wamid.dup', type: 'text', text: { body: 'x' } }],
    };
    await webhook(a.pn, repeated);
    await webhook(a.pn, repeated);
    expect(
      await admin.whatsAppMessage.count({
        where: { organizationId: a.id, providerMessageId: 'wamid.dup' },
      }),
    ).toBe(1);

    // Sin el 9 del celular argentino es otro número: no se vincula por parecido.
    await message(a.pn, '541155551234', 'Parecido');
    const similar = (await conversations(a)).find((c) => c.contactPhone === '+541155551234');
    expect(similar).toMatchObject({ ownerId: null, linkCount: 0 });
  });

  it('"Sin vincular" sólo lo ve quien tiene alcance de organización', async () => {
    await message(a.pn, '5491166667777', 'Quiero info');
    const [c] = await conversations(a);
    expect(c!.ownerId).toBeNull();

    const anaList = await as(a, a.ana, () => wa().list({ filter: 'all', limit: 30 }));
    expect(anaList.items).toHaveLength(0);
    expect(await codeOf(as(a, a.ana, () => wa().get(c!.id)))).toBe(ErrorCode.notFound);

    const managerList = await as(a, a.gerente, () => wa().list({ filter: 'unlinked', limit: 30 }));
    expect(managerList.items.map((r) => r.id)).toEqual([c!.id]);
    // Ninguna organización ve las conversaciones de otra.
    expect(
      (await as(b, b.gerente, () => wa().list({ filter: 'all', limit: 30 }))).items,
    ).toHaveLength(0);
  });

  it('fuera de 24 h sólo plantilla con consentimiento; la baja lo impide; los estados no retroceden', async () => {
    const started = await as(a, a.ana, () =>
      wa().start({ numberId: a.numberId, phone: `+${PHONE}` }),
    );
    expect(started.windowEndsAt).toBeNull();
    const send = (body: Parameters<WhatsAppService['send']>[1]) =>
      as(a, a.ana, () => wa().send(started.id, body));
    const template = await admin.whatsAppTemplate.findFirstOrThrow({
      where: { organizationId: a.id },
    });

    expect(await codeOf(send({ type: 'text', text: 'Hola' }))).toBe(ErrorCode.whatsappWindowClosed);
    expect(
      await codeOf(send({ type: 'template', templateId: template.id, params: ['Pedro'] })),
    ).toBe(ErrorCode.whatsappConsentRequired);

    const granted = await as(a, a.ana, () =>
      wa().updateConsent(started.id, { status: 'granted', source: 'form', version: null }),
    );
    expect(granted.consent).toMatchObject({ status: 'granted', source: 'form' });
    expect(await codeOf(send({ type: 'template', templateId: template.id, params: [] }))).toBe(
      ErrorCode.validationFailed,
    );
    await send({ type: 'template', templateId: template.id, params: ['Pedro'] });
    const queued = await admin.whatsAppMessage.findFirstOrThrow({
      where: { organizationId: a.id, direction: 'outbound' },
    });
    expect(queued).toMatchObject({ status: 'queued', body: 'Hola Pedro' });
    await deliver(a, queued.id);
    expect(sent).toEqual([{ to: `+${PHONE}`, kind: 'template' }]);
    const out = await admin.whatsAppMessage.findUniqueOrThrow({ where: { id: queued.id } });
    expect(out.status).toBe('sent');

    // Llegan desordenados: entregado y después enviado. Queda entregado; leído avanza.
    await status(a.pn, out.providerMessageId!, 'delivered');
    await status(a.pn, out.providerMessageId!, 'sent');
    expect((await admin.whatsAppMessage.findUniqueOrThrow({ where: { id: out.id } })).status).toBe(
      'delivered',
    );
    await status(a.pn, out.providerMessageId!, 'read');
    await status(a.pn, out.providerMessageId!, 'failed');
    expect((await admin.whatsAppMessage.findUniqueOrThrow({ where: { id: out.id } })).status).toBe(
      'read',
    );

    // Responde: se abre la ventana. Después escribe "Baja": ni texto ni plantilla.
    await message(a.pn, PHONE, 'Gracias');
    await send({ type: 'text', text: 'De nada' });
    await message(a.pn, PHONE, ' BAJA! ');
    const consent = await admin.whatsAppConsent.findFirstOrThrow({
      where: { organizationId: a.id, phone: `+${PHONE}` },
    });
    expect(consent).toMatchObject({ status: 'revoked', revokeReason: 'keyword' });
    expect(await codeOf(send({ type: 'text', text: 'Pero...' }))).toBe(ErrorCode.whatsappOptedOut);
    expect(
      await codeOf(send({ type: 'template', templateId: template.id, params: ['Pedro'] })),
    ).toBe(ErrorCode.whatsappOptedOut);

    // Si vuelve a escribir después de la baja, se le puede contestar.
    await message(a.pn, PHONE, 'Una consulta más', new Date(Date.now() + 120_000));
    await send({ type: 'text', text: 'Claro' });
  });
});
