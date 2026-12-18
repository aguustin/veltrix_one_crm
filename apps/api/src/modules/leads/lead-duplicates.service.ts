import { Injectable } from '@nestjs/common';
import type { CheckLeadDuplicates, DuplicateReason, LeadDuplicate } from '@crm/contracts';
import { matchKey, normalizeEmail, normalizePhone, normalizeText } from '@crm/shared';
import type { Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import type { AccessContext } from '../access/access.service';
import { PartyAccess } from '../customers/party-access';
import { LeadAccess } from './lead-access';

const WEIGHT = { email: 90, name: 75, company: 70, phone: 65 } as const;
const LIMIT = 10;

interface Keys {
  excludeId?: string | undefined;
  name?: string | null | undefined;
  companyName?: string | null | undefined;
  emails: string[];
  phones: string[];
}
type Reason = keyof typeof WEIGHT;

const reasonOf = (r: Reason): DuplicateReason => (r === 'company' ? 'name' : r);

/**
 * Posibles duplicados de un lead, contra otros leads y contra personas y empresas. Se calculan al
 * consultar: no se guardan pares ni hay bandeja propia.
 */
@Injectable()
export class LeadDuplicatesService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: LeadAccess,
    private readonly parties: PartyAccess,
  ) {}

  /** Mientras se carga un lead (captura rápida o formulario). */
  check(input: CheckLeadDuplicates): Promise<{ items: LeadDuplicate[] }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => ({
      items: await this.find(tx, ctx, {
        excludeId: input.excludeId,
        name: input.name,
        companyName: input.companyName,
        emails: input.email ? [normalizeEmail(input.email)] : [],
        phones: input.phone ? [normalizePhone(input.phone)].filter((p) => p.length >= 6) : [],
      }),
    }));
  }

  /** Pestaña "Duplicados posibles" de la ficha y sugerencias del modal de conversión. */
  forLead(id: string): Promise<{ items: LeadDuplicate[] }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const lead = await this.access.load(tx, ctx, id);
      const contacts = await tx.contactPoint.findMany({ where: { leadId: id } });
      const name = [lead.firstName, lead.lastName].filter(Boolean).join(' ');
      return {
        items: await this.find(tx, ctx, {
          excludeId: id,
          name: name || null,
          companyName: lead.companyName,
          emails: contacts.filter((c) => c.type === 'email').map((c) => c.normalizedValue),
          phones: contacts
            .filter((c) => c.type !== 'email' && c.type !== 'other')
            .map((c) => c.normalizedValue)
            .filter((p) => p.length >= 6),
        }),
      };
    });
  }

  private async find(tx: Tx, ctx: AccessContext, keys: Keys): Promise<LeadDuplicate[]> {
    const leads = new Map<string, Set<Reason>>();
    const parties = new Map<string, Set<Reason>>();
    const add = (map: Map<string, Set<Reason>>, id: string | null, reason: Reason) => {
      if (!id || id === keys.excludeId) return;
      map.set(id, (map.get(id) ?? new Set()).add(reason));
    };

    const contacts = [
      ...keys.emails.map((v) => ({ type: 'email' as const, value: v })),
      ...keys.phones.map((v) => ({ type: 'phone' as const, value: v })),
    ];
    if (contacts.length > 0) {
      const rows = await tx.contactPoint.findMany({
        where: { normalizedValue: { in: contacts.map((c) => c.value) } },
        select: { leadId: true, partyId: true, type: true },
        take: 200,
      });
      for (const r of rows) {
        const reason: Reason = r.type === 'email' ? 'email' : 'phone';
        add(leads, r.leadId, reason);
        add(parties, r.partyId, reason);
      }
    }
    const nameKey = keys.name ? normalizeText(keys.name) : '';
    const companyKey = keys.companyName ? matchKey(keys.companyName, 'company') : '';
    if (nameKey || companyKey) {
      const rows = await tx.lead.findMany({
        where: {
          deletedAt: null,
          OR: [...(nameKey ? [{ nameKey }] : []), ...(companyKey ? [{ companyKey }] : [])],
        },
        select: { id: true, nameKey: true, companyKey: true },
        take: 200,
      });
      for (const r of rows) {
        if (nameKey && r.nameKey === nameKey) add(leads, r.id, 'name');
        if (companyKey && r.companyKey === companyKey) add(leads, r.id, 'company');
      }
    }
    const personKey = keys.name ? matchKey(keys.name, 'person') : '';
    if (personKey || companyKey) {
      const rows = await tx.party.findMany({
        where: {
          deletedAt: null,
          mergedIntoId: null,
          OR: [
            ...(personKey ? [{ kind: 'person' as const, matchKey: personKey }] : []),
            ...(companyKey ? [{ kind: 'company' as const, matchKey: companyKey }] : []),
          ],
        },
        select: { id: true, kind: true },
        take: 200,
      });
      for (const r of rows) add(parties, r.id, r.kind === 'person' ? 'name' : 'company');
    }

    const score = (reasons: Set<Reason>) =>
      Math.min(100, Math.max(...[...reasons].map((r) => WEIGHT[r])) + 10 * (reasons.size - 1));
    const ranked = [
      ...[...leads].map(([id, r]) => ({ side: 'lead' as const, id, reasons: r, score: score(r) })),
      ...[...parties].map(([id, r]) => ({
        side: 'party' as const,
        id,
        reasons: r,
        score: score(r),
      })),
    ]
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
      .slice(0, LIMIT);

    const leadIds = ranked.filter((m) => m.side === 'lead').map((m) => m.id);
    const partyIds = ranked.filter((m) => m.side === 'party').map((m) => m.id);
    const [leadRefs, partyRefs, leadOwners, partyOwners] = await Promise.all([
      this.access.refs(tx, ctx, leadIds),
      this.parties.refs(tx, ctx, partyIds),
      tx.lead.findMany({
        where: { id: { in: leadIds } },
        select: { id: true, owner: { select: { displayName: true } } },
      }),
      tx.party.findMany({
        where: { id: { in: partyIds } },
        select: { id: true, owner: { select: { displayName: true } } },
      }),
    ]);
    const owners = new Map([...leadOwners, ...partyOwners].map((o) => [o.id, o.owner.displayName]));
    return ranked.flatMap((m) => {
      const lead = m.side === 'lead' ? leadRefs.get(m.id) : undefined;
      const customer = m.side === 'party' ? partyRefs.get(m.id) : undefined;
      if (!lead && !customer) return [];
      return [
        {
          lead: lead ?? null,
          customer: customer ?? null,
          ownerName: owners.get(m.id) ?? '',
          score: m.score,
          reasons: [...new Set([...m.reasons].map(reasonOf))],
        },
      ];
    });
  }
}
