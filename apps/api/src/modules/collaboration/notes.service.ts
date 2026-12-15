import { Inject, Injectable } from '@nestjs/common';
import {
  ErrorCode,
  richTextToPlain,
  type CreateNote,
  type MemberRef,
  type NoteDto,
  type RichTextNode,
  type UpdateNote,
} from '@crm/contracts';
import type { Note, Prisma } from '@crm/db';
import { newId, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import type { AccessContext } from '../access/access.service';
import type { RecordAccess } from '../access/evaluate';
import { AuditService } from '../audit/audit.service';
import { PartyAccess } from '../customers/party-access';
import { LookupsService } from '../customization/lookups.service';
import { TimelineRecorder } from './timeline-recorder';

/** Lo que el miembro puede hacer en los registros a los que está vinculada la nota. */
export interface LinkAccess {
  edit: boolean;
  delete: boolean;
}

/**
 * Notas de un registro. Las privadas sólo las ve su autor, incluso frente a un administrador; las
 * compartidas heredan el acceso del registro.
 */
@Injectable()
export class NotesService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: PartyAccess,
    private readonly lookups: LookupsService,
    private readonly timeline: TimelineRecorder,
    private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  pinned(partyId: string): Promise<{ items: NoteDto[] }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const { record } = await this.access.load(tx, ctx, partyId);
      const notes = await tx.note.findMany({
        where: {
          AND: [
            this.visible(ctx),
            { deletedAt: null, isPinned: true, links: { some: { partyId } } },
          ],
        },
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        take: 20,
      });
      return { items: await this.toDto(tx, ctx, notes, this.linkAccess(ctx, record)) };
    });
  }

  create(partyId: string, input: CreateNote): Promise<NoteDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const { record } = await this.access.load(tx, ctx, partyId, 'customers.edit');
      const id = newId();
      const organizationId = currentOrganizationId();
      const note = await tx.note.create({
        data: {
          id,
          organizationId,
          body: input.body as unknown as Prisma.InputJsonObject,
          bodyText: richTextToPlain(input.body).trim(),
          visibility: input.visibility,
          isPinned: input.isPinned,
          authorId: ctx.memberId,
        },
      });
      await tx.noteLink.create({ data: { id: newId(), organizationId, noteId: id, partyId } });
      await this.timeline.add(tx, {
        type: 'note_added',
        partyIds: [partyId],
        source: { type: 'note', id },
        ...(input.visibility === 'private' ? { privateTo: ctx.memberId } : {}),
      });
      await this.record(tx, 'note.created', partyId, note);
      return this.one(tx, ctx, note, this.linkAccess(ctx, record));
    });
  }

  update(id: string, { version, ...input }: UpdateNote): Promise<NoteDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const { note, partyId, can } = await this.load(tx, ctx, id);
      if (note.version !== version) throw new AppError(ErrorCode.versionConflict);
      const isAuthor = note.authorId === ctx.memberId;
      // Fijar una nota lo puede hacer quien edita el registro; el contenido, sólo su autor.
      if ((input.body || input.visibility) && !isAuthor) throw new AppError(ErrorCode.forbidden);
      if (!isAuthor && !can.edit) throw new AppError(ErrorCode.forbidden);
      const saved = await tx.note.update({
        where: { id },
        data: {
          ...(input.body
            ? {
                body: input.body as unknown as Prisma.InputJsonObject,
                bodyText: richTextToPlain(input.body).trim(),
              }
            : {}),
          visibility: input.visibility,
          isPinned: input.isPinned,
          version: { increment: 1 },
        },
      });
      if (input.visibility && input.visibility !== note.visibility) {
        await tx.timelineEntry.updateMany({
          where: { sourceType: 'note', sourceId: id },
          data: {
            authorPrivateMemberId: input.visibility === 'private' ? ctx.memberId : null,
          },
        });
      }
      await this.record(tx, 'note.updated', partyId, saved);
      return this.one(tx, ctx, saved, can);
    });
  }

  delete(id: string): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const { note, partyId, can } = await this.load(tx, ctx, id);
      if (note.authorId !== ctx.memberId && !can.delete) throw new AppError(ErrorCode.forbidden);
      await tx.note.update({
        where: { id },
        data: { deletedAt: this.clock.now(), deletedBy: ctx.memberId },
      });
      await this.record(tx, 'note.deleted', partyId, note);
    });
  }

  /** Deshace una eliminación propia. */
  restore(id: string): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const { note, partyId } = await this.load(tx, ctx, id, true);
      if (note.deletedBy !== ctx.memberId) throw new AppError(ErrorCode.forbidden);
      await tx.note.update({ where: { id }, data: { deletedAt: null, deletedBy: null } });
      await this.record(tx, 'note.restored', partyId, note);
    });
  }

  // ── Compartido con la línea de tiempo ────────────────────────
  visible(ctx: AccessContext): Prisma.NoteWhereInput {
    return { OR: [{ visibility: 'shared' }, { authorId: ctx.memberId }] };
  }

  linkAccess(ctx: AccessContext, record: RecordAccess): LinkAccess {
    return {
      edit: this.access.allows(ctx, 'customers.edit', record),
      delete: this.access.allows(ctx, 'customers.delete', record),
    };
  }

  async toDto(tx: Tx, ctx: AccessContext, notes: Note[], can: LinkAccess): Promise<NoteDto[]> {
    const authors = await this.lookups.memberRefs(
      tx,
      notes.map((n) => n.authorId),
    );
    return notes.map((n) => {
      const isAuthor = n.authorId === ctx.memberId;
      return {
        id: n.id,
        body: n.body as unknown as RichTextNode,
        visibility: n.visibility,
        isPinned: n.isPinned,
        author: authors.get(n.authorId) as MemberRef,
        createdAt: n.createdAt.toISOString(),
        updatedAt: n.updatedAt.toISOString(),
        version: n.version,
        can: { edit: isAuthor, pin: isAuthor || can.edit, delete: isAuthor || can.delete },
      };
    });
  }

  // ── Internos ─────────────────────────────────────────────────
  /** La nota, si es visible, y el acceso a través del primer registro vinculado que se puede ver. */
  private async load(tx: Tx, ctx: AccessContext, id: string, deleted = false) {
    const note = await tx.note.findFirst({
      where: { AND: [this.visible(ctx), { id, deletedAt: deleted ? { not: null } : null }] },
      include: { links: { select: { partyId: true } } },
    });
    if (!note) throw new AppError(ErrorCode.notFound);
    const { links, ...rest } = note;
    const party = await tx.party.findFirst({
      where: {
        AND: [this.access.where(ctx), { deletedAt: null, id: { in: links.map((l) => l.partyId) } }],
      },
    });
    if (!party) throw new AppError(ErrorCode.notFound);
    const record = await this.access.record(tx, ctx, party);
    return { note: rest, partyId: party.id, can: this.linkAccess(ctx, record) };
  }

  private async one(tx: Tx, ctx: AccessContext, note: Note, can: LinkAccess): Promise<NoteDto> {
    const [dto] = await this.toDto(tx, ctx, [note], can);
    return dto as NoteDto;
  }

  /** La auditoría deja constancia del hecho, nunca del contenido. */
  private record(tx: Tx, action: string, partyId: string, note: Note): Promise<void> {
    return this.audit.record(tx, {
      category: 'data',
      action,
      entityType: 'note',
      entityId: note.id,
      context: { partyId, visibility: note.visibility },
    });
  }
}
