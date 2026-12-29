import { Inject, Injectable } from '@nestjs/common';
import {
  NOTIFICATION_DEFAULTS,
  NotificationChannel,
  NotificationType,
  type NotificationDto,
  type NotificationFrequency,
  type PermissionKey,
} from '@crm/contracts';
import type { Prisma } from '@crm/db';
import { newId, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { currentOrganizationId, onCommit, type Tx } from '../../core/db/prisma.service';
import { AppError } from '../../core/errors/app-error';
import { QueueService } from '../../core/queue/queue.service';
import { jobId, QueueName } from '../../core/queue/queues';
import { Realtime } from '../../core/realtime/realtime';
import { AccessService, type AccessContext } from '../access/access.service';
import { PartyAccess } from '../customers/party-access';
import { LeadAccess } from '../leads/lead-access';
import { OpportunityAccess } from '../sales/opportunity-access';
import { PreferencesService } from '../settings/preferences.service';
import { quietUntil } from './schedule';

export type NotificationSubject = NonNullable<NotificationDto['subject']>;
/** Lo que el usuario puede ver hoy de los registros indicados; lo demás se omite. */
export type SubjectResolver = (
  tx: Tx,
  ctx: AccessContext,
  ids: string[],
) => Promise<Map<string, NotificationSubject>>;

export interface NotificationInput {
  type: NotificationType;
  /** Clave en `notifications.items` del catálogo. */
  titleKey: string;
  recipientId: string;
  /** Sin nombres de registros: se resuelven al leer, con el acceso vigente. */
  params?: Prisma.InputJsonObject;
  partyId?: string;
  leadId?: string;
  opportunityId?: string;
  activityId?: string;
  proposalId?: string;
  importId?: string;
  serviceId?: string;
  /** E10: hilo de correo. */
  emailThreadId?: string;
  /** E11: regla de automatización. */
  automationRuleId?: string;
  /** Identifica el hecho: el mismo no se notifica dos veces al mismo usuario. */
  dedupeKey: string;
  /** Las no leídas del mismo grupo se reúnen en una ("5 registros asignados"). */
  groupKey?: string;
}

/** Registro al que apunta un aviso (uno solo). */
export type NotificationLink = Partial<
  Pick<
    NotificationInput,
    'partyId' | 'leadId' | 'opportunityId' | 'activityId' | 'proposalId' | 'serviceId'
  >
>;

export const EMAIL_JOB = 'notifications.email';
/** E13: Web Push. */
export const PUSH_JOB = 'notifications.push';
export interface EmailJob {
  organizationId: string;
  deliveryId: string;
}
/** Tipos sin registro: se muestran a quien todavía tiene el permiso indicado. */
const RECORDLESS: Partial<Record<NotificationType, PermissionKey>> = {
  security_alert: 'audit.view',
  /** E14: `params.memberId` es la cuenta técnica del cliente de API. */
  webhook_disabled: 'settings.integrations.manage',
  /** E15: aviso a quien conectó el buzón. */
  mailbox_disconnected: 'communication.view',
  /** E16: mensaje de WhatsApp a quien tiene la conversación (`params.conversationId`). */
  whatsapp_received: 'communication.view',
};

const GROUP_WINDOW_MS = 60 * 60 * 1000;
/** Los avisos que se agrupan esperan un momento para salir en un solo correo. */
const GROUPED_EMAIL_DELAY_MS = 30_000;

/** Emisión de notificaciones: acceso y preferencias del destinatario, deduplicación y agrupación. */
@Injectable()
export class Notifier {
  private activities?: SubjectResolver;
  private proposals?: SubjectResolver;
  private imports?: SubjectResolver;
  private services?: SubjectResolver;
  private emails?: SubjectResolver;
  private automations?: SubjectResolver;

  constructor(
    private readonly access: AccessService,
    private readonly parties: PartyAccess,
    private readonly leads: LeadAccess,
    private readonly opportunities: OpportunityAccess,
    private readonly queues: QueueService,
    private readonly realtime: Realtime,
    private readonly preferencesService: PreferencesService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** El módulo de actividades aporta cómo leerlas: así este no depende de él. */
  registerActivities(resolver: SubjectResolver): void {
    this.activities = resolver;
  }

  /** Igual para las propuestas. */
  registerProposals(resolver: SubjectResolver): void {
    this.proposals = resolver;
  }

  /** Igual para las importaciones. */
  registerImports(resolver: SubjectResolver): void {
    this.imports = resolver;
  }

  /** Igual para los servicios contratados (E9). */
  registerServices(resolver: SubjectResolver): void {
    this.services = resolver;
  }

  /** Igual para los hilos de correo (E10). */
  registerEmails(resolver: SubjectResolver): void {
    this.emails = resolver;
  }

  /** Igual para las reglas de automatización (E11). */
  registerAutomations(resolver: SubjectResolver): void {
    this.automations = resolver;
  }

  /** Datos de los registros de cada notificación, si el usuario todavía puede verlos. */
  async subjects(
    tx: Tx,
    ctx: AccessContext,
    rows: {
      id: string;
      partyId: string | null;
      leadId: string | null;
      opportunityId: string | null;
      activityId: string | null;
      proposalId?: string | null;
      importId?: string | null;
      serviceId?: string | null;
      emailThreadId?: string | null;
      automationRuleId?: string | null;
      /** E13: los tipos sin registro (alertas) se resuelven con sus parámetros. */
      type?: string;
      params?: unknown;
    }[],
  ): Promise<Map<string, NotificationSubject>> {
    const out = new Map<string, NotificationSubject>();
    if (!ctx.role) return out;
    const ids = (
      key:
        | 'partyId'
        | 'leadId'
        | 'opportunityId'
        | 'activityId'
        | 'proposalId'
        | 'importId'
        | 'serviceId'
        | 'emailThreadId'
        | 'automationRuleId',
    ) => rows.map((r) => r[key]).filter((id): id is string => typeof id === 'string');
    const customers = await this.parties.refs(tx, ctx, ids('partyId'));
    const leads = await this.leads.refs(tx, ctx, ids('leadId'));
    const opportunities = await this.opportunities.refs(tx, ctx, ids('opportunityId'));
    const activities = await this.activities?.(tx, ctx, ids('activityId'));
    const proposals = await this.proposals?.(tx, ctx, ids('proposalId'));
    const imports = await this.imports?.(tx, ctx, ids('importId'));
    const services = await this.services?.(tx, ctx, ids('serviceId'));
    const emails = await this.emails?.(tx, ctx, ids('emailThreadId'));
    const automations = await this.automations?.(tx, ctx, ids('automationRuleId'));
    const recordless = rows.filter((r) => r.type && RECORDLESS[r.type as NotificationType]);
    const memberIds = recordless.flatMap((r) => {
      const id = (r.params as { memberId?: unknown } | undefined)?.memberId;
      return typeof id === 'string' ? [id] : [];
    });
    const members = new Map(
      memberIds.length === 0
        ? []
        : (
            await tx.member.findMany({
              where: { id: { in: memberIds } },
              select: { id: true, displayName: true },
            })
          ).map((m) => [m.id, { id: m.id, name: m.displayName }]),
    );
    for (const r of rows) {
      const needs = r.type ? RECORDLESS[r.type as NotificationType] : undefined;
      if (needs) {
        if (!this.access.has(ctx, needs)) continue;
        const id = (r.params as { memberId?: unknown } | undefined)?.memberId;
        out.set(r.id, {
          kind: 'security',
          member: typeof id === 'string' ? (members.get(id) ?? null) : null,
        });
        continue;
      }
      if (r.automationRuleId) {
        const rule = automations?.get(r.automationRuleId);
        if (rule) out.set(r.id, rule);
        continue;
      }
      if (r.emailThreadId) {
        const email = emails?.get(r.emailThreadId);
        if (email) out.set(r.id, email);
        continue;
      }
      if (r.serviceId) {
        const service = services?.get(r.serviceId);
        if (service) out.set(r.id, service);
        continue;
      }
      const imported = imports?.get(r.importId ?? '');
      if (r.importId) {
        if (imported) out.set(r.id, imported);
        continue;
      }
      const activity = activities?.get(r.activityId ?? '');
      const customer = customers.get(r.partyId ?? '');
      const lead = leads.get(r.leadId ?? '');
      const opportunity = opportunities.get(r.opportunityId ?? '');
      const proposal = proposals?.get(r.proposalId ?? '');
      if (proposal) out.set(r.id, proposal);
      else if (r.proposalId) continue;
      else if (activity) out.set(r.id, activity);
      else if (opportunity && !opportunity.restricted) {
        out.set(r.id, { kind: 'opportunity', opportunity });
      } else if (customer && !customer.restricted) out.set(r.id, { kind: 'customer', customer });
      else if (lead && !lead.restricted) out.set(r.id, { kind: 'lead', lead });
    }
    return out;
  }

  /** Frecuencia efectiva por tipo y canal: la del usuario, la de la organización o la inicial. */
  async preferences(tx: Tx, memberId: string | null) {
    const rows = await tx.notificationPreference.findMany({
      where: { OR: [{ memberId: null }, ...(memberId ? [{ memberId }] : [])] },
    });
    return NotificationType.options.flatMap((type) =>
      NotificationChannel.options.map((channel) => {
        const of = (owner: string | null) =>
          rows.find(
            (r) => r.memberId === owner && r.notificationType === type && r.channel === channel,
          )?.frequency as NotificationFrequency | undefined;
        const own = memberId ? of(memberId) : undefined;
        return {
          type,
          channel,
          frequency: own ?? of(null) ?? NOTIFICATION_DEFAULTS[type][channel],
          isDefault: memberId ? own === undefined : of(null) === undefined,
        };
      }),
    );
  }

  /**
   * Devuelve false si no correspondía avisar o ya se había avisado. E13: el correo puede ir a un
   * resumen diario o semanal; el correo inmediato y el push esperan al fin del horario silencioso.
   */
  async notify(tx: Tx, input: NotificationInput): Promise<boolean> {
    const { recipientId, type } = input;
    const prefs = (await this.preferences(tx, recipientId)).filter((p) => p.type === type);
    const frequency = (channel: NotificationChannel) =>
      prefs.find((p) => p.channel === channel)?.frequency ?? 'off';
    const wants = (channel: NotificationChannel) => frequency(channel) === 'immediate';
    const email = frequency('email');
    const digest = email === 'daily' || email === 'weekly' ? email : null;
    const push =
      wants('push') && (await tx.pushSubscription.count({ where: { memberId: recipientId } })) > 0;
    if (!wants('in_app') && email === 'off' && !push) return false;

    const ctx = await this.contextOf(tx, recipientId);
    const link = {
      partyId: input.partyId ?? null,
      leadId: input.leadId ?? null,
      opportunityId: input.opportunityId ?? null,
      activityId: input.activityId ?? null,
      proposalId: input.proposalId ?? null,
      importId: input.importId ?? null,
      serviceId: input.serviceId ?? null,
      emailThreadId: input.emailThreadId ?? null,
      automationRuleId: input.automationRuleId ?? null,
    };
    if (
      !ctx ||
      (await this.subjects(tx, ctx, [{ id: '', ...link, type, params: input.params ?? {} }]))
        .size === 0
    ) {
      return false;
    }

    const organizationId = currentOrganizationId();
    // Serializa los avisos al mismo usuario: sin esto, dos del mismo grupo no se verían entre sí.
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(hashtextextended(${`notify:${recipientId}`}, 0))`;
    const now = this.clock.now();
    const parent = input.groupKey
      ? await tx.notification.findFirst({
          where: {
            recipientId,
            groupKey: input.groupKey,
            inApp: wants('in_app'),
            parentId: null,
            readAt: null,
            createdAt: { gt: new Date(now.getTime() - GROUP_WINDOW_MS) },
          },
          orderBy: { createdAt: 'desc' },
        })
      : null;
    const id = newId();
    const { count } = await tx.notification.createMany({
      data: [
        {
          id,
          organizationId,
          recipientId,
          type,
          titleKey: input.titleKey,
          params: input.params ?? {},
          ...link,
          dedupeKey: input.dedupeKey,
          groupKey: input.groupKey ?? null,
          parentId: parent?.id ?? null,
          inApp: wants('in_app'),
          // Agrupada: el resumen ya incluye a la que la reúne.
          digest: parent ? null : digest,
          createdAt: now,
        },
      ],
      skipDuplicates: true,
    });
    if (count === 0) return false;

    if (parent) {
      await tx.notification.update({
        where: { id: parent.id },
        data: { groupCount: { increment: 1 }, createdAt: now },
      });
    } else if (wants('email') || push) {
      const quiet = await this.quietUntil(tx, recipientId, now);
      const grouped = input.groupKey ? GROUPED_EMAIL_DELAY_MS : 0;
      const delay = Math.max(grouped, quiet ? quiet.getTime() - now.getTime() : 0);
      for (const channel of [
        ...(wants('email') ? (['email'] as const) : []),
        ...(push ? (['push'] as const) : []),
      ]) {
        const deliveryId = newId();
        await tx.notificationDelivery.create({
          data: {
            id: deliveryId,
            organizationId,
            notificationId: id,
            channel,
            createdAt: now,
            notBefore: quiet,
          },
        });
        // Si la cola no responde, la tarea periódica retoma los envíos pendientes.
        onCommit(() => {
          this.enqueueDelivery(channel, { organizationId, deliveryId }, delay).catch(
            () => undefined,
          );
        });
      }
    }
    onCommit(() =>
      this.realtime.publish({ organizationId, memberId: recipientId, signal: 'notifications' }),
    );
    return true;
  }

  async enqueueEmail(data: EmailJob, delay = 0): Promise<void> {
    await this.enqueueDelivery('email', data, delay);
  }

  async enqueueDelivery(channel: string, data: EmailJob, delay = 0): Promise<void> {
    await this.queues.get(QueueName.email).add(channel === 'push' ? PUSH_JOB : EMAIL_JOB, data, {
      jobId: jobId(channel, data.deliveryId),
      delay,
    });
  }

  /** Fin del horario silencioso del miembro si ahora está dentro; si no, null. */
  async quietUntil(tx: Tx, memberId: string, now: Date): Promise<Date | null> {
    const pref = await tx.userPreference.findFirst({
      where: { memberId },
      select: { quietStart: true, quietEnd: true },
    });
    if (!pref || pref.quietStart === null || pref.quietEnd === null) return null;
    const { timezone } = await this.preferencesService.effective(tx, memberId);
    return quietUntil(now, timezone, pref.quietStart, pref.quietEnd);
  }

  /** Supervisores de los equipos activos de cada miembro, sin el propio miembro. */
  async supervisorsOf(tx: Tx, owners: string[]): Promise<Map<string, string[]>> {
    const rows = await tx.$queryRaw<{ ownerId: string; memberId: string }[]>`
      SELECT DISTINCT m.member_id AS "ownerId", s.member_id AS "memberId"
        FROM team_membership m
        JOIN team_membership s ON s.team_id = m.team_id AND s.team_role = 'supervisor'
        JOIN team t ON t.id = m.team_id AND t.is_active
       WHERE m.member_id = ANY(${owners}::uuid[]) AND s.member_id <> m.member_id`;
    const out = new Map<string, string[]>();
    for (const r of rows) out.set(r.ownerId, [...(out.get(r.ownerId) ?? []), r.memberId]);
    return out;
  }

  /** Acceso actual del destinatario; null si ya no usa el CRM. */
  /** E13: si el miembro ve hoy el registro vinculado (p. ej. para decidir si una mención avisa). */
  async canSee(tx: Tx, memberId: string, link: NotificationLink): Promise<boolean> {
    const ctx = await this.contextOf(tx, memberId);
    if (!ctx) return false;
    const row = {
      id: '',
      partyId: null,
      leadId: null,
      opportunityId: null,
      activityId: null,
      proposalId: null,
      importId: null,
      serviceId: null,
      emailThreadId: null,
      automationRuleId: null,
      ...link,
    };
    return (await this.subjects(tx, ctx, [row])).size > 0;
  }

  async contextOf(tx: Tx, memberId: string): Promise<AccessContext | null> {
    try {
      const ctx = await this.access.load(tx, memberId);
      return ctx.role ? ctx : null;
    } catch (error) {
      if (error instanceof AppError) return null;
      throw error;
    }
  }
}
