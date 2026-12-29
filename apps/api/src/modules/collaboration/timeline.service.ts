import { Injectable } from '@nestjs/common';
import {
  TIMELINE_GROUPS,
  type TimelineEntryDto,
  type TimelinePage,
  type TimelineQuery,
} from '@crm/contracts';
import { Prisma } from '@crm/db';
import { decodeCursor, InvalidCursorError, toPage } from '@crm/shared';
import type { Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import type { AccessContext } from '../access/access.service';
import { ActivityReader } from '../activities/activity-reader';
import { LookupsService } from '../customization/lookups.service';
import { FilesService } from './files.service';
import { NotesService } from './notes.service';
import { RecordAccessResolver } from './record-access';
import type { RecordRef } from './record-key';

const ORDER = 'occurred_at.desc,id.desc';
const MAX_RELATED = 500;

interface EntryRow {
  id: string;
  occurredAt: Date;
  entryType: string;
  actorType: TimelineEntryDto['actorType'];
  actorId: string | null;
  sourceType: string | null;
  sourceId: string | null;
  payload: Prisma.JsonValue;
  /** El cliente o el lead desde el que se ve la entrada. */
  partyId: string;
}

/** Lectura de la línea de tiempo: cada entrada respeta el acceso de su origen. */
@Injectable()
export class TimelineService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: RecordAccessResolver,
    private readonly lookups: LookupsService,
    private readonly notes: NotesService,
    private readonly files: FilesService,
    private readonly activities: ActivityReader,
  ) {}

  list(ref: RecordRef, query: TimelineQuery): Promise<TimelinePage> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const can = await this.access.load(tx, ctx, ref);
      const mainId = ref.id;
      // Un lead no tiene registros relacionados.
      const related =
        query.related === 'true' && ref.kind === 'party'
          ? await this.related(tx, ctx, mainId)
          : new Map<string, string>();
      const rows = await this.page(tx, ctx, ref, [mainId, ...related.keys()], query);
      const page = toPage(rows, query.limit, ORDER, (r) => [r.occurredAt.toISOString(), r.id]);

      const ids = (type: string) =>
        page.items.flatMap((r) => (r.sourceType === type && r.sourceId ? [r.sourceId] : []));
      // Sobre registros relacionados se aplica el acceso más restrictivo: sólo lectura.
      const noteRows = await tx.note.findMany({
        where: { AND: [this.notes.visible(ctx), { id: { in: ids('note') }, deletedAt: null }] },
      });
      const fileRows = await tx.file.findMany({
        where: {
          AND: [this.files.visible(ctx), { id: { in: ids('file') }, deletedAt: null }],
        },
      });
      const notes = new Map((await this.notes.toDto(tx, ctx, noteRows, can)).map((n) => [n.id, n]));
      const files = new Map((await this.files.toDto(tx, ctx, fileRows, can)).map((f) => [f.id, f]));
      const activities = await this.activities.byIds(tx, ctx, ids('activity'));
      const members = await this.lookups.memberRefs(
        tx,
        page.items.filter((r) => r.actorType === 'member').map((r) => r.actorId),
      );
      // E11: lo hizo una regla o una secuencia.
      const automationIds = [
        ...new Set(
          page.items.flatMap((r) => (r.actorType === 'automation' && r.actorId ? [r.actorId] : [])),
        ),
      ];
      const automations = new Map(
        automationIds.length === 0
          ? []
          : [
              ...(await tx.automationRule.findMany({
                where: { id: { in: automationIds } },
                select: { id: true, name: true },
              })),
              ...(await tx.sequence.findMany({
                where: { id: { in: automationIds } },
                select: { id: true, name: true },
              })),
            ].map((a) => [a.id, a]),
      );
      const readOnly = { edit: false, pin: false, delete: false };
      return {
        nextCursor: page.nextCursor,
        items: page.items.flatMap((r): TimelineEntryDto[] => {
          const note = r.sourceType === 'note' ? notes.get(r.sourceId ?? '') : undefined;
          const file = r.sourceType === 'file' ? files.get(r.sourceId ?? '') : undefined;
          const activity =
            r.sourceType === 'activity' ? activities.get(r.sourceId ?? '') : undefined;
          // El origen se eliminó o no puede verlo.
          if (['note', 'file', 'activity'].includes(r.sourceType ?? '')) {
            if (!note && !file && !activity) return [];
          }
          const other = r.partyId !== mainId;
          if (other && file?.visibility === 'restricted') return [];
          const own = note?.author.id === ctx.memberId;
          return [
            {
              id: r.id,
              occurredAt: r.occurredAt.toISOString(),
              type: r.entryType,
              actorType: r.actorType,
              actor: members.get(r.actorId ?? '') ?? null,
              automation:
                r.actorType === 'automation' ? (automations.get(r.actorId ?? '') ?? null) : null,
              payload: (r.payload ?? {}) as Record<string, unknown>,
              customer: other ? { id: r.partyId, name: related.get(r.partyId) ?? '' } : null,
              note: note ? (other && !own ? { ...note, can: readOnly } : note) : null,
              file: file ? (other ? { ...file, canDelete: false } : file) : null,
              activity: activity ?? null,
            },
          ];
        }),
      };
    });
  }

  private page(
    tx: Tx,
    ctx: AccessContext,
    ref: RecordRef,
    ids: string[],
    query: TimelineQuery,
  ): Promise<EntryRow[]> {
    const column = Prisma.raw(
      ref.kind === 'party' ? 'l.party_id' : ref.kind === 'lead' ? 'l.lead_id' : 'l.opportunity_id',
    );
    let after = Prisma.empty;
    if (query.cursor) {
      const [at, id] = decodeCursor(query.cursor, ORDER).k;
      const date = new Date(String(at));
      if (Number.isNaN(date.getTime()) || typeof id !== 'string') throw new InvalidCursorError();
      after = Prisma.sql`AND (l.occurred_at, l.entry_id) < (${date}, ${id}::uuid)`;
    }
    const types = query.group
      ? Prisma.sql`AND e.entry_type = ANY(${[...TIMELINE_GROUPS[query.group]]}::text[])`
      : Prisma.empty;
    // Una entrada vinculada a varios de los registros aparece una vez, desde el principal si está.
    return tx.$queryRaw<EntryRow[]>`
      SELECT e.id, e.occurred_at AS "occurredAt", e.entry_type AS "entryType",
             e.actor_type AS "actorType", e.actor_id AS "actorId", e.source_type AS "sourceType",
             e.source_id AS "sourceId", e.payload,
             (array_agg(${column} ORDER BY (${column} = ${ref.id}::uuid) DESC, ${column}))[1]
               AS "partyId"
        FROM timeline_entry_link l
        JOIN timeline_entry e ON e.id = l.entry_id AND e.occurred_at = l.occurred_at
       WHERE ${column} = ANY(${ids}::uuid[])
         AND (e.author_private_member_id IS NULL OR e.author_private_member_id = ${ctx.memberId}::uuid)
         ${types} ${after}
       GROUP BY e.id, e.occurred_at
       ORDER BY e.occurred_at DESC, e.id DESC
       LIMIT ${query.limit + 1}`;
  }

  /** Contactos o empresas vigentes y empresas hijas que quien consulta puede ver. */
  private async related(tx: Tx, ctx: AccessContext, id: string): Promise<Map<string, string>> {
    const links = await tx.partyRelationship.findMany({
      where: { status: 'current', OR: [{ personId: id }, { companyId: id }] },
      select: { personId: true, companyId: true },
      take: MAX_RELATED,
    });
    const children = await tx.company.findMany({
      where: { parentCompanyId: id },
      select: { partyId: true },
      take: MAX_RELATED,
    });
    const ids = [
      ...links.map((l) => (l.personId === id ? l.companyId : l.personId)),
      ...children.map((c) => c.partyId),
    ];
    const rows = await tx.party.findMany({
      where: { AND: [this.access.partyWhere(ctx), { deletedAt: null, id: { in: ids } }] },
      select: { id: true, displayName: true },
    });
    return new Map(rows.map((r) => [r.id, r.displayName]));
  }
}
