import { Test, type TestingModule } from '@nestjs/testing';
import { ComposeEmailSchema, CreateCustomerSchema, ErrorCode } from '@crm/contracts';
import type { PrismaClient } from '@crm/db';
import { newId } from '@crm/shared';
import type { Job } from 'bullmq';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { requestContext } from '../../src/core/context/request-context';
import { CoreModule } from '../../src/core/core.module';
import { TenantDb } from '../../src/core/db/tenant-db';
import { AppError } from '../../src/core/errors/app-error';
import { COMMERCIAL_MAIL, type CommercialMessage } from '../../src/core/mail/mail';
import { AccessAdminService } from '../../src/modules/access/access-admin.service';
import { AccessService } from '../../src/modules/access/access.service';
import { CommunicationModule } from '../../src/modules/communication/communication.module';
import { EmailJobs } from '../../src/modules/communication/email-jobs';
import { EmailsService } from '../../src/modules/communication/emails.service';
import { MailboxSync } from '../../src/modules/communication/mailbox/mailbox-sync';
import { MailboxService } from '../../src/modules/communication/mailbox/mailbox.service';
import {
  MAILBOX_ADAPTERS,
  type MailboxAdapter,
  type MailboxHeaders,
} from '../../src/modules/communication/mailbox/provider';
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

const mime = (h: Record<string, string>, body = 'Hola') =>
  Buffer.from(
    Object.entries(h)
      .map(([k, v]) => `${k}: ${v}`)
      .join('\r\n') + `\r\nDate: Tue, 29 Dec 2026 10:00:00 +0000\r\n\r\n${body}\r\n`,
  );

/**
 * Riesgo muy alto (E15): el buzón de una persona tiene correo personal.
 * - Sólo se registran mensajes con contactos conocidos o que siguen un hilo del CRM; ni internos,
 *   ni excluidos, ni desconocidos. Del resto, el cuerpo no se baja.
 * - La autorización de OAuth sólo la completa quien la pidió, una vez.
 * - Sin buzón disponible, el envío falla: no cambia de remitente.
 * - Quien deja la organización deja de sincronizar.
 */
describe('buzón conectado (E15)', () => {
  const sentByCrm: CommercialMessage[] = [];
  const rawCalls: string[] = [];
  const mailbox: { headers: MailboxHeaders[]; raw: Record<string, Buffer> } = {
    headers: [],
    raw: {},
  };
  const fake: MailboxAdapter = {
    provider: 'google',
    authorizeUrl: ({ state }) => `https://accounts.example.test/auth?state=${state}`,
    exchange: ({ code }) =>
      Promise.resolve({
        tokens: { accessToken: 'at', refreshToken: 'refresh-secret', expiresAt: Date.now() + 3e6 },
        address: code,
        scopes: ['gmail.readonly', 'gmail.send'],
      }),
    refresh: (t) => Promise.resolve(t),
    changes: () => Promise.resolve({ messages: mailbox.headers, cursor: { n: 1 }, more: false }),
    raw: (_t, id) => {
      rawCalls.push(id);
      return Promise.resolve(mailbox.raw[id] as Buffer);
    },
    send: () => Promise.resolve({ providerMessageId: 'gm-1' }),
    revoke: () => Promise.resolve(),
  };

  let admin: PrismaClient;
  let moduleRef: TestingModule;
  let access: AccessService;
  let orgId: string;
  let ana: string;
  let bruno: string;
  let brunoEmail: string;

  const as = <T>(memberId: string, fn: () => Promise<T>): Promise<T> =>
    requestContext.run(
      { requestId: 't', organizationId: orgId, memberId, actorType: 'member', actorId: memberId },
      async () => {
        access.invalidate();
        await access.prepare();
        return fn();
      },
    );
  const service = () => moduleRef.get(MailboxService);
  const stateOf = (url: string) => new URL(url).searchParams.get('state') as string;
  const connect = async (memberId: string, address: string) => {
    const { url } = await as(memberId, () => service().start('google'));
    return as(memberId, () => service().complete({ code: address, state: stateOf(url) }));
  };
  const connectionOf = (memberId: string) =>
    admin.mailboxConnection.findFirst({ where: { organizationId: orgId, memberId } });
  const sync = async (memberId: string) => {
    const c = await connectionOf(memberId);
    return requestContext.run({ requestId: 't', actorType: 'system', organizationId: orgId }, () =>
      moduleRef.get(MailboxSync).sync(orgId, c!.id),
    );
  };
  const deliver = (messageId: string) =>
    (moduleRef.get(EmailJobs) as unknown as { send(job: Job): Promise<unknown> }).send({
      id: `t-${messageId}`,
      data: { organizationId: orgId, messageId },
      attemptsMade: 0,
      opts: { attempts: 3 },
    } as unknown as Job);
  const compose = (to: string) =>
    as(ana, () =>
      moduleRef.get(EmailsService).compose(
        ComposeEmailSchema.parse({
          to: [to],
          subject: 'Licencias',
          body: {
            type: 'doc',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hola' }] }],
          },
        }),
      ),
    );

  beforeAll(async () => {
    useTestEnv();
    admin = adminClient();
    moduleRef = await Test.createTestingModule({ imports: [CoreModule, CommunicationModule] })
      .overrideProvider(MAILBOX_ADAPTERS)
      .useValue({ google: fake })
      .overrideProvider(COMMERCIAL_MAIL)
      .useValue({
        send: (m: CommercialMessage) => {
          sentByCrm.push(m);
          return Promise.resolve({ providerMessageId: null });
        },
      })
      .compile();
    await moduleRef.init();
    access = moduleRef.get(AccessService);
  });

  beforeEach(async () => {
    sentByCrm.length = 0;
    rawCalls.length = 0;
    mailbox.headers = [];
    mailbox.raw = {};
    const seeded = await seedOrganization(admin, 'mailbox');
    orgId = seeded.orgId;
    await admin.organizationRef.update({
      where: { id: orgId },
      data: { entitlements: { features: ['crm.communication', 'crm.integrations.mailbox'] } },
    });
    await moduleRef.get(TenantDb).run(
      async (tx) => {
        await moduleRef.get(AccessAdminService).ensureTemplates(tx);
        await ensureLeadStatuses(tx);
        await ensurePipeline(tx);
      },
      { organizationId: orgId },
    );
    const roles = Object.fromEntries(
      (await admin.role.findMany({ where: { organizationId: orgId } })).map((r) => [r.key, r.id]),
    );
    const member = async (name: string) => {
      const id = newId();
      const email = `${name.toLowerCase()}-${id.slice(-6)}@empresa.test`;
      await admin.member.create({
        data: {
          id,
          organizationId: orgId,
          platformUserId: `usr_${name}_${id}`,
          displayName: name,
          email,
          status: 'active',
          roleId: roles.seller!,
          syncedAt: new Date(),
        },
      });
      return { id, email };
    };
    ana = (await member('Ana')).id;
    ({ id: bruno, email: brunoEmail } = await member('Bruno'));
  });

  afterAll(async () => {
    await moduleRef?.close();
    await admin?.$disconnect();
  });

  it('la autorización la completa sólo quien la pidió, una vez; los tokens quedan cifrados', async () => {
    const { url } = await as(ana, () => service().start('google'));
    const state = stateOf(url);
    // Otra persona de la organización no puede usar el pedido de Ana.
    expect(
      await codeOf(as(bruno, () => service().complete({ code: 'bruno@gmail.test', state }))),
    ).toBe(ErrorCode.mailboxConnectFailed);
    // Ni Ana después: el pedido se usa una sola vez.
    expect(await codeOf(as(ana, () => service().complete({ code: 'ana@gmail.test', state })))).toBe(
      ErrorCode.mailboxConnectFailed,
    );
    expect(await connectionOf(bruno)).toBeNull();

    const dto = await connect(ana, 'ana@gmail.test');
    expect(dto).toMatchObject({ address: 'ana@gmail.test', status: 'active' });
    const row = await connectionOf(ana);
    expect(row?.tokensCiphertext).not.toContain('refresh-secret');
    expect(JSON.stringify(dto)).not.toContain('refresh-secret');

    // Sin la funcionalidad en el plan no se ofrece.
    await admin.organizationRef.update({
      where: { id: orgId },
      data: { entitlements: { features: ['crm.communication'] } },
    });
    expect(await codeOf(as(bruno, () => service().start('google')))).toBe(
      ErrorCode.featureNotAvailable,
    );
  });

  it('registra sólo lo que tiene contactos conocidos o sigue un hilo, sin bajar el resto', async () => {
    const pedro = `pedro-${newId().slice(-6)}@cliente.test`;
    const party = await as(ana, () =>
      moduleRef.get(CustomersService).create(
        CreateCustomerSchema.parse({
          kind: 'person',
          firstName: 'Pedro',
          contactPoints: [{ type: 'email', value: pedro, isPrimary: true }],
        }),
      ),
    );
    await connect(ana, 'ana@gmail.test');
    await as(ana, async () => {
      const c = await service().my();
      await service().update({ exclusions: ['@medico.test'], version: c.connection!.version });
    });

    const h = (id: string, over: Partial<MailboxHeaders>): MailboxHeaders => ({
      id,
      outbound: false,
      from: null,
      to: ['ana@gmail.test'],
      cc: [],
      messageId: `${id}@mail.test`,
      inReplyTo: null,
      references: [],
      ...over,
    });
    mailbox.headers = [
      h('known', { from: pedro }),
      h('internal', { from: brunoEmail }),
      h('stranger', { from: 'alguien@desconocido.test' }),
      h('excluded', { from: pedro, cc: ['turnos@medico.test'] }),
    ];
    mailbox.raw.known = mime({
      From: `Pedro <${pedro}>`,
      To: 'ana@gmail.test',
      Subject: 'Consulta',
      'Message-ID': '<known@mail.test>',
    });
    expect(await sync(ana)).toMatchObject({ recorded: 1, internal: 1, unknown: 1, excluded: 1 });
    expect(rawCalls).toEqual(['known']);

    const recorded = await admin.emailMessage.findFirstOrThrow({
      where: { organizationId: orgId, messageIdHeader: 'known@mail.test' },
      include: { thread: { include: { links: true } } },
    });
    expect(recorded).toMatchObject({ source: 'gmail', direction: 'inbound' });
    expect(recorded.thread.ownerId).toBe(ana);
    expect(recorded.thread.links.map((l) => l.partyId)).toContain(party.id);
    // Llegó a su propio buzón: no se le avisa.
    expect(
      await admin.notification.count({ where: { organizationId: orgId, type: 'email_received' } }),
    ).toBe(0);

    // Una respuesta de alguien desconocido que sigue el hilo del CRM sí se registra en ese hilo.
    rawCalls.length = 0;
    mailbox.headers = [
      h('known', { from: pedro }),
      h('reply', { from: 'colega@cliente2.test', inReplyTo: 'known@mail.test' }),
    ];
    mailbox.raw.reply = mime({
      From: 'colega@cliente2.test',
      To: 'ana@gmail.test',
      Subject: 'Re: Consulta',
      'Message-ID': '<reply@mail.test>',
      'In-Reply-To': '<known@mail.test>',
    });
    expect(await sync(ana)).toMatchObject({ duplicate: 1, recorded: 1 });
    expect(rawCalls).toEqual(['reply']);
    const reply = await admin.emailMessage.findFirstOrThrow({
      where: { organizationId: orgId, messageIdHeader: 'reply@mail.test' },
    });
    expect(reply.threadId).toBe(recorded.threadId);
  });

  it('envía desde la cuenta y, sin buzón disponible, falla sin cambiar de remitente', async () => {
    await connect(ana, 'ana@gmail.test');
    const thread = await compose('pedro@cliente.test');
    const m = thread.messages[0]!;
    expect(m.from.address).toBe('ana@gmail.test');
    await deliver(m.id);
    const sent = await admin.emailMessage.findUniqueOrThrow({ where: { id: m.id } });
    expect(sent.status).toBe('sent');
    expect(sentByCrm).toHaveLength(0);

    // Vuelve desde Enviados con otro Message-ID: se completa el mismo mensaje, no se duplica.
    mailbox.headers = [
      {
        id: 'gm-1',
        outbound: true,
        from: 'ana@gmail.test',
        to: ['pedro@cliente.test'],
        cc: [],
        messageId: 'CAF-real@mail.gmail.com',
        inReplyTo: null,
        references: [],
      },
    ];
    await admin.contactPoint.create({
      data: {
        id: newId(),
        organizationId: orgId,
        leadId: null,
        partyId: (
          await as(ana, () =>
            moduleRef
              .get(CustomersService)
              .create(CreateCustomerSchema.parse({ kind: 'person', firstName: 'Pedro' })),
          )
        ).id,
        type: 'email',
        value: 'pedro@cliente.test',
        normalizedValue: 'pedro@cliente.test',
      },
    });
    mailbox.raw['gm-1'] = mime({
      From: 'ana@gmail.test',
      To: 'pedro@cliente.test',
      Subject: 'Licencias',
      'Message-ID': '<CAF-real@mail.gmail.com>',
      'X-Veltrix-Message-Id': m.id,
    });
    expect(await sync(ana)).toMatchObject({ reconciled: 1 });
    expect(await admin.emailMessage.findUniqueOrThrow({ where: { id: m.id } })).toMatchObject({
      messageIdHeader: 'CAF-real@mail.gmail.com',
      providerMessageId: 'gm-1',
    });
    expect(await admin.emailMessage.count({ where: { threadId: sent.threadId } })).toBe(1);

    // Queda en cola y se desconecta: falla, no sale por el remitente del CRM.
    const queued = (await compose('pedro@cliente.test')).messages[0]!;
    await as(ana, () => service().disconnect());
    await deliver(queued.id);
    expect(await admin.emailMessage.findUniqueOrThrow({ where: { id: queued.id } })).toMatchObject({
      status: 'failed',
      errorDetail: 'mailbox_disconnected',
    });
    expect(sentByCrm).toHaveLength(0);
  });

  it('con el buzón para reconectar no se puede redactar; quien deja la organización se desconecta', async () => {
    await connect(ana, 'ana@gmail.test');
    await admin.mailboxConnection.updateMany({
      where: { organizationId: orgId, memberId: ana },
      data: { status: 'reauth_required' },
    });
    expect(await codeOf(compose('pedro@cliente.test'))).toBe(ErrorCode.mailboxReconnectRequired);

    await admin.mailboxConnection.updateMany({
      where: { organizationId: orgId, memberId: ana },
      data: { status: 'active' },
    });
    await admin.member.update({ where: { id: ana }, data: { status: 'deactivated' } });
    expect(await sync(ana)).toMatchObject({ skipped: 1 });
    expect(await connectionOf(ana)).toBeNull();
  });
});
