import { Test, type TestingModule } from '@nestjs/testing';
import {
  ComposeEmailSchema,
  CreateCustomerSchema,
  CreateOpportunitySchema,
  ErrorCode,
} from '@crm/contracts';
import type { PrismaClient } from '@crm/db';
import { FixedClock, newId } from '@crm/shared';
import type { Job } from 'bullmq';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CLOCK } from '../../src/core/clock/clock';
import { requestContext } from '../../src/core/context/request-context';
import { CoreModule } from '../../src/core/core.module';
import { TenantDb } from '../../src/core/db/tenant-db';
import { COMMERCIAL_MAIL, type CommercialMessage } from '../../src/core/mail/mail';
import { AccessAdminService } from '../../src/modules/access/access-admin.service';
import { AccessService } from '../../src/modules/access/access.service';
import { CommunicationModule } from '../../src/modules/communication/communication.module';
import { EmailJobs } from '../../src/modules/communication/email-jobs';
import { EmailsService } from '../../src/modules/communication/emails.service';
import { InboundService } from '../../src/modules/communication/inbound.service';
import { CustomersService } from '../../src/modules/customers/customers.service';
import { ensureLeadStatuses } from '../../src/modules/leads/lead-status-defaults';
import { OpportunitiesService } from '../../src/modules/sales/opportunities.service';
import { ensurePipeline } from '../../src/modules/sales/pipeline-defaults';
import { adminClient, seedOrganization, useTestEnv } from './helpers';

const NOW = '2026-12-22T15:00:00.000Z';

/**
 * Comunicación (riesgo alto y criterios de E10): el correo enviado queda en la línea de tiempo de
 * persona, empresa y oportunidad; la respuesta se asocia al hilo por su dirección (que no trae
 * organización); el alcance de `communication.view`; los rebotes; y el HTML recibido se sanea.
 */
describe('centro de comunicación', () => {
  const clock = new FixedClock(NOW);
  const outbox: CommercialMessage[] = [];
  let admin: PrismaClient;
  let moduleRef: TestingModule;
  let tenantDb: TenantDb;
  let access: AccessService;
  let emails: EmailsService;
  let jobs: EmailJobs;
  let inbound: InboundService;
  let orgId: string;
  let ana: string;
  let bruno: string;

  const as = <T>(memberId: string, fn: () => Promise<T>): Promise<T> =>
    requestContext.run(
      { requestId: 't', organizationId: orgId, memberId, actorType: 'member', actorId: memberId },
      async () => {
        await access.prepare();
        return fn();
      },
    );

  /** Ejecuta el trabajo de envío como lo haría el worker (un solo intento). */
  const deliver = (messageId: string) =>
    (jobs as unknown as { send(job: Job): Promise<unknown> }).send({
      id: `t-${messageId}`,
      data: { organizationId: orgId, messageId },
      attemptsMade: 0,
      opts: { attempts: 1 },
    } as unknown as Job);

  beforeAll(async () => {
    useTestEnv();
    admin = adminClient();
    moduleRef = await Test.createTestingModule({ imports: [CoreModule, CommunicationModule] })
      .overrideProvider(CLOCK)
      .useValue(clock)
      .overrideProvider(COMMERCIAL_MAIL)
      .useValue({
        send: async (m: CommercialMessage) => {
          outbox.push(m);
          return { providerMessageId: null };
        },
      })
      .compile();
    await moduleRef.init();
    tenantDb = moduleRef.get(TenantDb);
    access = moduleRef.get(AccessService);
    emails = moduleRef.get(EmailsService);
    jobs = moduleRef.get(EmailJobs);
    inbound = moduleRef.get(InboundService);
  });

  beforeEach(async () => {
    clock.set(NOW);
    outbox.length = 0;
    access.invalidate();
    const seeded = await seedOrganization(admin, 'mail');
    orgId = seeded.orgId;
    await admin.organizationRef.update({
      where: { id: orgId },
      data: { entitlements: { features: ['crm.communication'] } },
    });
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
      data: { baseCurrency: 'USD' },
    });
    const roles = Object.fromEntries(
      (await admin.role.findMany({ where: { organizationId: orgId } })).map((r) => [r.key, r.id]),
    );
    const member = async (name: string) => {
      const id = newId();
      await admin.member.create({
        data: {
          id,
          organizationId: orgId,
          platformUserId: `usr_${name}_${id}`,
          displayName: name,
          email: `${name.toLowerCase()}-${id.slice(0, 6)}@example.test`,
          status: 'active',
          roleId: roles.seller!,
          syncedAt: new Date(),
        },
      });
      return id;
    };
    ana = await member('Ana');
    bruno = await member('Bruno');
  });

  afterAll(async () => {
    await moduleRef?.close();
    await admin?.$disconnect();
  });

  /** Empresa, persona vinculada con correo y oportunidad, todas de Ana. */
  const scenario = async () => {
    const customers = moduleRef.get(CustomersService);
    const acme = await as(ana, () =>
      customers.create(CreateCustomerSchema.parse({ kind: 'company', name: 'Acme' })),
    );
    const email = `pedro-${newId().slice(0, 6)}@acme.test`;
    const pedro = await as(ana, () =>
      customers.create(
        CreateCustomerSchema.parse({
          kind: 'person',
          firstName: 'Pedro',
          contactPoints: [{ type: 'email', value: email, isPrimary: true }],
          link: { partyId: acme.id },
        }),
      ),
    );
    const opp = await as(ana, () =>
      moduleRef
        .get(OpportunitiesService)
        .create(CreateOpportunitySchema.parse({ name: 'Licencias', partyId: acme.id })),
    );
    return { acme, pedro, opp, email };
  };

  const send = (email: string, opportunityId: string) =>
    as(ana, () =>
      emails.compose(
        ComposeEmailSchema.parse({
          to: [email],
          subject: 'Propuesta de licencias',
          body: {
            type: 'doc',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hola' }] }],
          },
          links: { opportunityIds: [opportunityId] },
        }),
      ),
    );

  it('el enviado queda en persona, empresa y oportunidad; la respuesta se asocia al hilo', async () => {
    const { acme, pedro, opp, email } = await scenario();
    const thread = await send(email, opp.id);
    expect(thread.messages[0]?.status).toBe('queued');
    await deliver(thread.messages[0]!.id);

    // D29: remitente del CRM con el nombre del usuario; respuestas y rebotes vuelven al CRM.
    const out = outbox[0]!;
    expect(out.from.address).toBe('crm@localhost');
    expect(out.from.name).toContain('Ana');
    expect(out.replyTo).toBe(thread.replyAddress);
    expect(out.envelopeFrom).toMatch(/^bounce-[0-9a-f]{32}-/);

    const activity = await admin.activity.findFirstOrThrow({
      where: { emailMessageId: thread.messages[0]!.id },
      include: { links: true },
    });
    expect(activity.status).toBe('completed');
    expect(new Set(activity.links.map((l) => l.partyId ?? l.opportunityId))).toEqual(
      new Set([acme.id, pedro.id, opp.id]),
    );
    for (const filter of [{ partyId: acme.id }, { partyId: pedro.id }, { opportunityId: opp.id }]) {
      expect(
        await admin.timelineEntryLink.count({
          where: { ...filter, entry: { sourceType: 'activity', sourceId: activity.id } },
        }),
      ).toBe(1);
    }

    // Respuesta del cliente: llega a la dirección del hilo, sin organización.
    const raw = [
      `From: Pedro <${email}>`,
      `To: ${thread.replyAddress}`,
      'Subject: Re: Propuesta de licencias',
      `Message-ID: <reply-${newId()}@acme.test>`,
      `In-Reply-To: <${thread.messages[0]!.id}@inbound.localhost>`,
      'Date: Tue, 22 Dec 2026 16:00:00 +0000',
      'MIME-Version: 1.0',
      'Content-Type: text/html; charset=utf-8',
      '',
      '<p onclick="steal()">Gracias<script>alert(1)</script><a href="javascript:x()">ver</a></p>',
    ].join('\r\n');
    expect(await inbound.receive(Buffer.from(raw), [])).toBe('recorded');
    // El mismo mensaje no se registra dos veces.
    expect(await inbound.receive(Buffer.from(raw), [])).toBe('duplicate');

    const after = await as(ana, () => emails.get(thread.id));
    expect(after.messages).toHaveLength(2);
    expect(after.hasInbound).toBe(true);
    const reply = after.messages[1]!;
    expect(reply.direction).toBe('inbound');
    expect(reply.bodyHtml).toContain('Gracias');
    expect(reply.bodyHtml).not.toMatch(/script|onclick|javascript:/i);
    expect(
      await admin.notification.count({
        where: { recipientId: ana, type: 'email_received', emailThreadId: thread.id },
      }),
    ).toBe(1);

    // Alcance propio: otro vendedor no ve el hilo.
    await expect(as(bruno, () => emails.get(thread.id))).rejects.toMatchObject({
      code: ErrorCode.notFound,
    });
  });

  it('direcciones falsas o de otra organización no registran nada; un rebote deja de contar', async () => {
    const { opp, email } = await scenario();
    const thread = await send(email, opp.id);
    await deliver(thread.messages[0]!.id);
    const before = await admin.emailMessage.count();

    const forged = (to: string) =>
      [
        `From: x@evil.test`,
        `To: ${to}`,
        'Subject: hola',
        `Message-ID: <${newId()}@evil.test>`,
        '',
        'x',
      ].join('\r\n');
    expect(
      await inbound.receive(Buffer.from(forged(`r-${'a'.repeat(24)}@inbound.localhost`)), []),
    ).toBe('unknown_address');
    // Firma de rebote alterada.
    const bounce = outbox[0]!.envelopeFrom;
    const tampered = bounce.replace(/-([a-z0-9_-]{10})@/, '-aaaaaaaaaa@');
    expect(await inbound.receive(Buffer.from(forged(tampered)), [])).toBe('unknown_address');
    expect(await admin.emailMessage.count()).toBe(before);

    const dsn = [
      'From: MAILER-DAEMON@mx.acme.test',
      `To: ${bounce}`,
      'Subject: Undelivered Mail',
      `Message-ID: <${newId()}@mx.acme.test>`,
      'MIME-Version: 1.0',
      'Content-Type: multipart/report; report-type=delivery-status; boundary="b"',
      '',
      '--b',
      'Content-Type: text/plain',
      '',
      'No se pudo entregar.',
      '--b',
      'Content-Type: message/delivery-status',
      '',
      'Status: 5.1.1',
      'Diagnostic-Code: smtp; 550 5.1.1 user unknown',
      '--b--',
    ].join('\r\n');
    expect(await inbound.receive(Buffer.from(dsn), [])).toBe('bounce');
    const m = await admin.emailMessage.findUniqueOrThrow({ where: { id: thread.messages[0]!.id } });
    expect(m.status).toBe('bounced');
    expect(m.errorDetail).toContain('550');
    const activity = await admin.activity.findFirstOrThrow({ where: { emailMessageId: m.id } });
    expect(activity.deletedAt).not.toBeNull();
    expect(
      await admin.notification.count({ where: { recipientId: ana, type: 'email_failed' } }),
    ).toBe(1);
  });
});
