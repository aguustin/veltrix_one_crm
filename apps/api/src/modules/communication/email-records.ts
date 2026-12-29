import { Injectable } from '@nestjs/common';
import { DomainEventType, ErrorCode, type EmailLinksInput } from '@crm/contracts';
import type { EmailMessage, EmailThread, Prisma } from '@crm/db';
import { newId } from '@crm/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { AppError } from '../../core/errors/app-error';
import { Outbox } from '../../core/outbox/outbox';
import type { AccessContext } from '../access/access.service';
import { loggedTimes } from '../activities/activity-times';
import { ActivityWriter, type Spec } from '../activities/activity-writer';
import { PartyAccess } from '../customers/party-access';
import { LeadAccess } from '../leads/lead-access';
import { PreferencesService } from '../settings/preferences.service';
import { OpportunityAccess } from '../sales/opportunity-access';

export interface LinkSet {
  partyIds: string[];
  leadIds: string[];
  opportunityIds: string[];
}

export const emptyLinks = (): LinkSet => ({ partyIds: [], leadIds: [], opportunityIds: [] });

const uniq = (ids: Iterable<string>) => [...new Set(ids)];

export function mergeLinks(...sets: LinkSet[]): LinkSet {
  return {
    partyIds: uniq(sets.flatMap((s) => s.partyIds)),
    leadIds: uniq(sets.flatMap((s) => s.leadIds)),
    opportunityIds: uniq(sets.flatMap((s) => s.opportunityIds)),
  };
}

export const fromInput = (l: EmailLinksInput): LinkSet => ({
  partyIds: uniq(l.customerIds),
  leadIds: uniq(l.leadIds),
  opportunityIds: uniq(l.opportunityIds),
});

/** Mensajes que cuentan como interacción: los que salieron o llegaron. */
const REGISTERED = new Set(['sent', 'received']);
const MAX_PARTICIPANTS = 20;

/**
 * Vínculos de los hilos y su reflejo en las fichas. Cada mensaje enviado o recibido de un hilo
 * vinculado es una actividad de tipo correo, ya realizada, en los mismos registros: así aparece en
 * la línea de tiempo y cuenta como interacción (última interacción, salud del cliente).
 */
@Injectable()
export class EmailRecords {
  constructor(
    private readonly parties: PartyAccess,
    private readonly leads: LeadAccess,
    private readonly opportunities: OpportunityAccess,
    private readonly writer: ActivityWriter,
    private readonly preferences: PreferencesService,
    private readonly outbox: Outbox,
  ) {}

  /** Asociación automática por dirección: personas, empresas y leads con ese correo. */
  async matchAddresses(tx: Tx, addresses: string[]): Promise<LinkSet> {
    const wanted = uniq(addresses.map((a) => a.trim().toLowerCase()).filter(Boolean));
    if (wanted.length === 0) return emptyLinks();
    const points = await tx.contactPoint.findMany({
      where: {
        type: 'email',
        normalizedValue: { in: wanted },
        OR: [
          { party: { deletedAt: null, mergedIntoId: null } },
          // Un lead convertido ya está representado por sus registros.
          { lead: { deletedAt: null, convertedAt: null } },
        ],
      },
      select: { partyId: true, leadId: true },
      take: 200,
    });
    return {
      partyIds: uniq(points.flatMap((p) => (p.partyId ? [p.partyId] : []))),
      leadIds: uniq(points.flatMap((p) => (p.leadId ? [p.leadId] : []))),
      opportunityIds: [],
    };
  }

  /**
   * Completa los vínculos: una oportunidad suma a su cliente y una persona, a su empresa principal
   * (o la única actual). Así el correo aparece en persona, empresa y oportunidad.
   */
  async expand(tx: Tx, links: LinkSet): Promise<LinkSet> {
    const extra: string[] = [];
    if (links.opportunityIds.length) {
      const opps = await tx.opportunity.findMany({
        where: { id: { in: links.opportunityIds } },
        select: { partyId: true },
      });
      extra.push(...opps.map((o) => o.partyId));
    }
    const parties = [...links.partyIds, ...extra];
    if (parties.length) {
      const rels = await tx.partyRelationship.findMany({
        where: {
          personId: { in: parties },
          status: 'current',
          company: { party: { deletedAt: null } },
        },
        select: { personId: true, companyId: true, isPrimaryCompany: true },
      });
      for (const personId of new Set(rels.map((r) => r.personId))) {
        const own = rels.filter((r) => r.personId === personId);
        const main = own.find((r) => r.isPrimaryCompany) ?? (own.length === 1 ? own[0] : undefined);
        if (main) extra.push(main.companyId);
      }
    }
    return { ...links, partyIds: uniq([...links.partyIds, ...extra]) };
  }

  /** Los registros elegidos a mano tienen que estar a la vista de quien los vincula. */
  async assertVisible(tx: Tx, ctx: AccessContext, links: LinkSet): Promise<void> {
    const bad = (path: string) =>
      new AppError(ErrorCode.validationFailed, undefined, [{ path, code: 'not_found' }]);
    if (links.partyIds.length) {
      const n = await tx.party.count({
        where: {
          AND: [this.parties.where(ctx), { id: { in: links.partyIds }, deletedAt: null }],
        },
      });
      if (n !== links.partyIds.length) throw bad('links.customerIds');
    }
    if (links.leadIds.length) {
      const n = await tx.lead.count({
        where: { AND: [this.leads.where(ctx), { id: { in: links.leadIds }, deletedAt: null }] },
      });
      if (n !== links.leadIds.length) throw bad('links.leadIds');
    }
    if (links.opportunityIds.length) {
      const n = await tx.opportunity.count({
        where: {
          AND: [
            this.opportunities.where(ctx),
            { id: { in: links.opportunityIds }, deletedAt: null },
          ],
        },
      });
      if (n !== links.opportunityIds.length) throw bad('links.opportunityIds');
    }
  }

  /** Equipo del primer registro vinculado: lo usa el alcance de equipo del hilo. */
  async teamOf(tx: Tx, links: LinkSet): Promise<string | null> {
    const opp = links.opportunityIds[0];
    if (opp) {
      const o = await tx.opportunity.findFirst({ where: { id: opp }, select: { teamId: true } });
      if (o?.teamId) return o.teamId;
    }
    const party = links.partyIds[0];
    if (party) {
      const p = await tx.party.findFirst({ where: { id: party }, select: { teamId: true } });
      if (p?.teamId) return p.teamId;
    }
    const lead = links.leadIds[0];
    if (lead) {
      const l = await tx.lead.findFirst({ where: { id: lead }, select: { teamId: true } });
      if (l?.teamId) return l.teamId;
    }
    return null;
  }

  async linksOf(tx: Tx, threadId: string): Promise<LinkSet> {
    const rows = await tx.emailThreadLink.findMany({ where: { threadId } });
    return {
      partyIds: rows.flatMap((r) => (r.partyId ? [r.partyId] : [])),
      leadIds: rows.flatMap((r) => (r.leadId ? [r.leadId] : [])),
      opportunityIds: rows.flatMap((r) => (r.opportunityId ? [r.opportunityId] : [])),
    };
  }

  /** Agrega y quita vínculos del hilo y deja las actividades de sus mensajes al día. */
  async updateLinks(
    tx: Tx,
    thread: EmailThread,
    add: LinkSet,
    remove: LinkSet = emptyLinks(),
  ): Promise<LinkSet> {
    const organizationId = currentOrganizationId();
    const before = await this.linksOf(tx, thread.id);
    const data = [
      ...add.partyIds.map((partyId) => ({ partyId })),
      ...add.leadIds.map((leadId) => ({ leadId })),
      ...add.opportunityIds.map((opportunityId) => ({ opportunityId })),
    ].map((l) => ({ ...l, id: newId(), organizationId, threadId: thread.id }));
    if (data.length) await tx.emailThreadLink.createMany({ data, skipDuplicates: true });
    const drop = [
      ...remove.partyIds.map((partyId) => ({ partyId })),
      ...remove.leadIds.map((leadId) => ({ leadId })),
      ...remove.opportunityIds.map((opportunityId) => ({ opportunityId })),
    ];
    if (drop.length) {
      await tx.emailThreadLink.deleteMany({ where: { threadId: thread.id, OR: drop } });
    }
    const after = await this.linksOf(tx, thread.id);
    const count = after.partyIds.length + after.leadIds.length + after.opportunityIds.length;
    await tx.emailThread.update({
      where: { id: thread.id },
      data: {
        linkCount: count,
        ...(thread.teamId === null && count > 0 ? { teamId: await this.teamOf(tx, after) } : {}),
      },
    });
    const removed = {
      customerIds: before.partyIds.filter((id) => !after.partyIds.includes(id)),
      leadIds: before.leadIds.filter((id) => !after.leadIds.includes(id)),
      opportunityIds: before.opportunityIds.filter((id) => !after.opportunityIds.includes(id)),
    };
    const messages = await tx.emailMessage.findMany({ where: { threadId: thread.id } });
    for (const m of messages) await this.syncActivity(tx, thread, m, after, removed);
    return after;
  }

  /** La actividad de un mensaje: se crea, se actualiza o se quita según el mensaje y los vínculos. */
  async syncActivity(
    tx: Tx,
    thread: Pick<EmailThread, 'id' | 'ownerId' | 'teamId'>,
    message: EmailMessage,
    links?: LinkSet,
    removed: Partial<Pick<Spec, 'customerIds' | 'leadIds' | 'opportunityIds'>> = {},
  ): Promise<void> {
    const current = links ?? (await this.linksOf(tx, thread.id));
    const linked =
      current.partyIds.length + current.leadIds.length + current.opportunityIds.length > 0;
    const existing = await tx.activity.findFirst({ where: { emailMessageId: message.id } });
    const wanted = linked && REGISTERED.has(message.status);

    if (!wanted) {
      if (existing && !existing.deletedAt) {
        const gone = await tx.activity.update({
          where: { id: existing.id },
          data: { deletedAt: new Date(), deletedBy: null, version: { increment: 1 } },
        });
        await this.writer.sync(tx, gone, removed);
        await this.emit(tx, DomainEventType.activityDeleted, gone.id, { count: 1 });
      }
      return;
    }

    if (existing) {
      await this.writer.setLinks(tx, existing.id, {
        customerIds: current.partyIds,
        leadIds: current.leadIds,
        opportunityIds: current.opportunityIds,
      });
      const restored = existing.deletedAt
        ? await tx.activity.update({
            where: { id: existing.id },
            data: { deletedAt: null, deletedBy: null, version: { increment: 1 } },
          })
        : existing;
      await this.writer.sync(tx, restored, removed);
      await this.emit(tx, DomainEventType.activityUpdated, existing.id, {
        fields: ['links'],
        participants: [],
      });
      return;
    }

    const ownerId = message.sentBy ?? thread.ownerId;
    const { timezone } = await this.preferences.effective(tx, ownerId);
    const at = message.sentAt ?? message.receivedAt ?? message.createdAt;
    const participants = this.participants(message);
    const spec: Spec = {
      type: 'email',
      subject: message.subject.slice(0, 200),
      description: null,
      categoryId: null,
      priority: 'normal',
      direction: message.direction,
      location: null,
      ownerId,
      assignedBy: null,
      teamId: thread.teamId,
      allDay: false,
      timezone,
      durationMinutes: null,
      customerIds: current.partyIds,
      leadIds: current.leadIds,
      opportunityIds: current.opportunityIds,
      participants: participants.map((email) => ({ email })),
      reminders: [],
    };
    const activity = await this.writer.insert(tx, spec, loggedTimes(at, null), {
      createdBy: message.sentBy,
      status: 'completed',
      completedAt: at,
      completedBy: ownerId,
      source: 'system',
      emailMessageId: message.id,
    });
    await this.writer.sync(tx, activity, removed);
    await this.outbox.record(tx, {
      eventType: DomainEventType.activityCreated,
      entityType: 'activity',
      entityId: activity.id,
      payload: { type: 'email', status: 'completed', participants: [] },
    });
  }

  /** Direcciones externas del mensaje (sin la del CRM). */
  private participants(m: EmailMessage): string[] {
    const list = (v: unknown) =>
      (Array.isArray(v) ? v : []).map((a) => String((a as { address?: unknown }).address ?? ''));
    const all =
      m.direction === 'inbound' ? [m.fromAddress, ...list(m.cc)] : [...list(m.to), ...list(m.cc)];
    return uniq(all.map((a) => a.toLowerCase()).filter((a) => a.includes('@'))).slice(
      0,
      MAX_PARTICIPANTS,
    );
  }

  private async emit(
    tx: Tx,
    eventType: DomainEventType,
    id: string,
    payload: Prisma.InputJsonObject,
  ): Promise<void> {
    await this.outbox.record(tx, { eventType, entityType: 'activity', entityId: id, payload });
  }
}
