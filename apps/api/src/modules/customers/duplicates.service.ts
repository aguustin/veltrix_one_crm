import { Inject, Injectable } from '@nestjs/common';
import {
  ErrorCode,
  PARTY_FIELD_ENTITIES,
  type CheckDuplicates,
  type DuplicateMatch,
  type DuplicatePair,
  type DuplicateReason,
  type PartyKind,
} from '@crm/contracts';
import type { Prisma } from '@crm/db';
import {
  matchKey,
  newId,
  normalizeDomain,
  normalizeEmail,
  normalizePhone,
  normalizeTaxId,
  type Clock,
} from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { AuditService } from '../audit/audit.service';
import { CustomFieldsService } from '../customization/custom-fields.service';
import { LookupsService } from '../customization/lookups.service';
import { CustomerReader, ROW_INCLUDE, type PartyRow } from './customer-reader';
import { PartyAccess } from './party-access';

const PHONE_TYPES: Prisma.EnumContactPointTypeFilter['in'] = ['phone', 'mobile', 'whatsapp'];
const WEIGHT: Record<DuplicateReason, number> = {
  tax_id: 100,
  email: 90,
  name: 75,
  domain: 70,
  phone: 65,
};
/** Puntuación mínima para proponer el par en la bandeja de duplicados. */
const CANDIDATE_SCORE = 65;
/** Un dato compartido por más registros que esto es genérico (central telefónica, casilla común). */
const MAX_GROUP = 10;
const MAX_BATCH_PAIRS = 5_000;
const PAGE = 50;

interface Keys {
  kind: PartyKind;
  excludeId?: string;
  matchKey?: string;
  emails: string[];
  phones: string[];
  domain?: string | null;
  taxIdKey?: string | null;
}
interface Match {
  id: string;
  score: number;
  reasons: DuplicateReason[];
}

const combine = (reasons: Map<DuplicateReason, number>): number =>
  Math.min(100, Math.max(...reasons.values()) + 10 * (reasons.size - 1));

/** Detección de duplicados entre registros del mismo tipo (docs/ux-ui.md §7.2). */
@Injectable()
export class DuplicatesService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: PartyAccess,
    private readonly reader: CustomerReader,
    private readonly fields: CustomFieldsService,
    private readonly lookups: LookupsService,
    private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * Coincidencias mientras se crea un registro. Incluye los que están fuera del alcance, sólo con
   * nombre y responsable (D25): sin eso se volverían a cargar.
   */
  check(input: CheckDuplicates): Promise<{ items: DuplicateMatch[] }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const phone = input.phone ? normalizePhone(input.phone) : '';
      const matches = await this.find(tx, {
        kind: input.kind,
        excludeId: input.excludeId,
        matchKey: input.name ? matchKey(input.name, input.kind) : undefined,
        emails: input.email ? [normalizeEmail(input.email)] : [],
        phones: phone.length >= 6 ? [phone] : [],
        domain: input.domain ? normalizeDomain(input.domain) : null,
        taxIdKey: input.taxId ? normalizeTaxId(input.taxId) : null,
      });
      const top = matches.slice(0, 5);
      const refs = await this.access.refs(
        tx,
        ctx,
        top.map((m) => m.id),
      );
      const owners = await tx.party.findMany({
        where: { id: { in: top.map((m) => m.id) } },
        select: { id: true, owner: { select: { displayName: true } } },
      });
      return {
        items: top.flatMap((m) => {
          const customer = refs.get(m.id);
          const ownerName = owners.find((o) => o.id === m.id)?.owner.displayName ?? '';
          return customer ? [{ customer, ownerName, score: m.score, reasons: m.reasons }] : [];
        }),
      };
    });
  }

  list(): Promise<{ items: DuplicatePair[]; hasMore: boolean }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const candidates = await tx.duplicateCandidate.findMany({
        where: { status: 'open' },
        orderBy: [{ score: 'desc' }, { id: 'asc' }],
        take: 500,
      });
      const parties = await tx.party.findMany({
        where: {
          AND: [
            // Sólo se ofrecen los pares que quien consulta podría fusionar.
            this.access.where(ctx, 'customers.edit'),
            { deletedAt: null },
            { id: { in: candidates.flatMap((c) => [c.recordAId, c.recordBId]) } },
          ],
        },
        select: { id: true },
      });
      const visible = new Set(parties.map((p) => p.id));
      const open = candidates.filter((c) => visible.has(c.recordAId) && visible.has(c.recordBId));
      const page = open.slice(0, PAGE);
      const rows: PartyRow[] = await tx.party.findMany({
        where: { id: { in: page.flatMap((c) => [c.recordAId, c.recordBId]) } },
        include: ROW_INCLUDE,
      });
      const { items } = await this.reader.rows(
        tx,
        ctx,
        rows,
        await this.fields.definitions(tx, PARTY_FIELD_ENTITIES),
      );
      const byId = new Map(items.map((i) => [i.id, i]));
      return {
        items: page.flatMap((c) => {
          const [a, b] = [byId.get(c.recordAId), byId.get(c.recordBId)];
          return a && b
            ? [{ id: c.id, score: c.score, reasons: c.reasons as DuplicateReason[], a, b }]
            : [];
        }),
        hasMore: open.length > PAGE,
      };
    });
  }

  /** "No son duplicados": el par no vuelve a proponerse. */
  dismiss(id: string): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const pair = await tx.duplicateCandidate.findFirst({ where: { id, status: 'open' } });
      if (!pair) throw new AppError(ErrorCode.notFound);
      await this.access.load(tx, ctx, pair.recordAId, 'customers.merge');
      await this.access.load(tx, ctx, pair.recordBId, 'customers.merge');
      await tx.duplicateCandidate.update({
        where: { id },
        data: { status: 'dismissed', resolvedBy: ctx.memberId, resolvedAt: this.clock.now() },
      });
      for (const entityId of [pair.recordAId, pair.recordBId]) {
        await this.audit.record(tx, {
          category: 'data',
          action: 'party.duplicate_dismissed',
          entityType: 'party',
          entityId,
          context: { pair: [pair.recordAId, pair.recordBId] },
        });
      }
    });
  }

  // ── Detección ────────────────────────────────────────────────
  /** Recalcula los pares de un registro tras crearlo o modificarlo. */
  async detect(tx: Tx, partyId: string): Promise<void> {
    const party = await tx.party.findFirst({
      where: { id: partyId, deletedAt: null },
      include: { contactPoints: true, company: true },
    });
    if (!party) return;
    const matches = (
      await this.find(tx, {
        kind: party.kind,
        excludeId: party.id,
        matchKey: party.matchKey,
        emails: party.contactPoints.filter((c) => c.type === 'email').map((c) => c.normalizedValue),
        phones: party.contactPoints
          .filter((c) => c.type !== 'email' && c.type !== 'other')
          .map((c) => c.normalizedValue)
          .filter((p) => p.length >= 6),
        domain: party.company?.domain,
        taxIdKey: party.company?.taxIdKey,
      })
    ).filter((m) => m.score >= CANDIDATE_SCORE);

    const open = await tx.duplicateCandidate.findMany({
      where: { status: 'open', OR: [{ recordAId: partyId }, { recordBId: partyId }] },
    });
    const still = new Set(matches.map((m) => m.id));
    await tx.duplicateCandidate.deleteMany({
      where: {
        id: {
          in: open
            .filter((c) => !still.has(c.recordAId === partyId ? c.recordBId : c.recordAId))
            .map((c) => c.id),
        },
      },
    });
    await this.save(
      tx,
      matches.map((m) => ({ ...m, pair: [partyId, m.id] })),
    );
  }

  /** Repaso diario de toda la organización, por coincidencias exactas. */
  async detectAll(tx: Tx): Promise<number> {
    const rows = await tx.$queryRaw<{ a: string; b: string; reason: DuplicateReason }[]>`
      WITH keys AS (
        SELECT p.id, p.kind, 'email' AS reason, c.normalized_value AS key
          FROM contact_point c JOIN party p ON p.id = c.party_id
         WHERE c.type = 'email' AND p.deleted_at IS NULL
        UNION
        SELECT p.id, p.kind, 'phone', c.normalized_value
          FROM contact_point c JOIN party p ON p.id = c.party_id
         WHERE c.type IN ('phone', 'mobile', 'whatsapp') AND length(c.normalized_value) >= 6
           AND p.deleted_at IS NULL
        UNION
        SELECT p.id, p.kind, 'domain', c.domain::text
          FROM company c JOIN party p ON p.id = c.party_id
         WHERE c.domain IS NOT NULL AND p.deleted_at IS NULL
        UNION
        SELECT p.id, p.kind, 'tax_id', c.tax_id_key
          FROM company c JOIN party p ON p.id = c.party_id
         WHERE c.tax_id_key IS NOT NULL AND p.deleted_at IS NULL
        UNION
        SELECT p.id, p.kind, 'name', p.match_key FROM party p
         WHERE p.deleted_at IS NULL AND p.match_key <> ''
      ), shared AS (
        SELECT kind, reason, key FROM keys
         GROUP BY kind, reason, key HAVING count(*) BETWEEN 2 AND ${MAX_GROUP}
      ), members AS (
        SELECT k.* FROM keys k JOIN shared s USING (kind, reason, key)
      )
      SELECT x.id AS a, y.id AS b, x.reason
        FROM members x JOIN members y USING (kind, reason, key)
       WHERE x.id < y.id
         AND NOT EXISTS (SELECT 1 FROM duplicate_candidate d
                          WHERE d.record_a_id = x.id AND d.record_b_id = y.id)
       LIMIT ${MAX_BATCH_PAIRS}`;
    const pairs = new Map<
      string,
      { pair: [string, string]; reasons: Map<DuplicateReason, number> }
    >();
    for (const { a, b, reason } of rows) {
      const entry = pairs.get(`${a}:${b}`) ?? { pair: [a, b], reasons: new Map() };
      entry.reasons.set(reason, WEIGHT[reason]);
      pairs.set(`${a}:${b}`, entry);
    }
    const found = [...pairs.values()]
      .map(({ pair, reasons }) => ({ pair, score: combine(reasons), reasons: [...reasons.keys()] }))
      .filter((p) => p.score >= CANDIDATE_SCORE);
    await this.save(tx, found);
    return found.length;
  }

  private async save(
    tx: Tx,
    found: { pair: [string, string]; score: number; reasons: DuplicateReason[] }[],
  ): Promise<void> {
    const organizationId = currentOrganizationId();
    await tx.duplicateCandidate.createMany({
      data: found.map(({ pair, score, reasons }) => {
        const [recordAId, recordBId] = [...pair].sort() as [string, string];
        return { id: newId(), organizationId, recordAId, recordBId, score, reasons };
      }),
      // Un par descartado se conserva y no vuelve a abrirse.
      skipDuplicates: true,
    });
  }

  private async find(tx: Tx, keys: Keys): Promise<Match[]> {
    const found = new Map<string, Map<DuplicateReason, number>>();
    const add = (rows: { id: string }[], reason: DuplicateReason, weight = WEIGHT[reason]) => {
      if (rows.length > MAX_GROUP) return;
      for (const { id } of rows) {
        const reasons = found.get(id) ?? new Map<DuplicateReason, number>();
        reasons.set(reason, weight);
        found.set(id, reasons);
      }
    };
    const where = {
      kind: keys.kind,
      deletedAt: null,
      id: { not: keys.excludeId },
    } satisfies Prisma.PartyWhereInput;
    const query = (extra: Prisma.PartyWhereInput) =>
      tx.party.findMany({
        where: { AND: [where, extra] },
        select: { id: true },
        take: MAX_GROUP + 1,
      });
    if (keys.emails.length > 0) {
      add(
        await query({
          contactPoints: { some: { type: 'email', normalizedValue: { in: keys.emails } } },
        }),
        'email',
      );
    }
    if (keys.phones.length > 0) {
      add(
        await query({
          contactPoints: {
            some: { type: { in: PHONE_TYPES }, normalizedValue: { in: keys.phones } },
          },
        }),
        'phone',
      );
    }
    if (keys.domain) add(await query({ company: { domain: keys.domain } }), 'domain');
    if (keys.taxIdKey) add(await query({ company: { taxIdKey: keys.taxIdKey } }), 'tax_id');
    if (keys.matchKey && keys.matchKey.length >= 3) {
      const similar = await tx.$queryRaw<{ party_id: string; score: number }[]>`
        SELECT party_id, score FROM app_similar_parties(
          ${keys.kind}::party_kind, ${keys.matchKey}, ${keys.excludeId ?? null}::uuid, ${MAX_GROUP}::int)`;
      for (const { party_id: id, score } of similar) {
        // Sólo un nombre idéntico alcanza por sí solo para proponer el par.
        add([{ id }], 'name', score >= 0.999 ? WEIGHT.name : Math.round(score * 60));
      }
    }
    return [...found]
      .map(([id, reasons]) => ({ id, score: combine(reasons), reasons: [...reasons.keys()] }))
      .sort((a, b) => b.score - a.score);
  }
}
