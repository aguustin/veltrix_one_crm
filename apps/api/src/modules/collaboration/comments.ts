import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Module,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  CommentQuerySchema,
  CreateCommentSchema,
  ErrorCode,
  MAX_COMMENT_REPLIES,
  MentionCandidatesQuerySchema,
  UpdateCommentSchema,
  richTextToPlain,
  type CommentDto,
  type CommentPage,
  type CommentQuery,
  type CommentTarget,
  type CommentThread,
  type CreateComment,
  type MemberRef,
  type MentionCandidates,
  type RichTextNode,
  type UpdateComment,
} from '@crm/contracts';
import type { Comment, Prisma } from '@crm/db';
import { newId, type Clock } from '@crm/shared';
import { z } from 'zod';
import { AnyMember } from '../../core/auth/access.decorators';
import { CLOCK } from '../../core/clock/clock';
import { keyset } from '../../core/db/keyset';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { ActivitiesModule } from '../activities/activities.module';
import { ActivityAccess } from '../activities/activity-access';
import type { AccessContext } from '../access/access.service';
import { AuditModule } from '../audit/audit.module';
import { AuditService } from '../audit/audit.service';
import { CustomizationModule } from '../customization/customization.module';
import { LookupsService } from '../customization/lookups.service';
import { LifecycleModule } from '../lifecycle/lifecycle.module';
import { ServiceAccess } from '../lifecycle/service-access';
import { MentionService } from '../notifications/mentions';
import { NotificationsModule } from '../notifications/notifications.module';
import type { NotificationLink } from '../notifications/notifier';
import { Notifier } from '../notifications/notifier';
import { ProposalAccess } from '../proposals/proposal-access';
import { ProposalsModule } from '../proposals/proposals.module';
import { CollaborationModule } from './collaboration.module';
import { RecordAccessResolver } from './record-access';
import { leadRef, opportunityRef, partyRef } from './record-key';

type Column = 'partyId' | 'leadId' | 'opportunityId' | 'proposalId' | 'activityId' | 'serviceId';
const COLUMN: Record<CommentTarget, Column> = {
  customer: 'partyId',
  lead: 'leadId',
  opportunity: 'opportunityId',
  proposal: 'proposalId',
  activity: 'activityId',
  service: 'serviceId',
};
const COLUMNS = Object.values(COLUMN);
/** Candidatos por búsqueda en el selector de menciones. */
const CANDIDATES = 10;

interface Target {
  where: Partial<Record<Column, string>>;
  link: NotificationLink;
  /** Edita el registro: puede quitar comentarios ajenos. */
  moderate: boolean;
}

/**
 * Comentarios en hilo sobre registros (E13). Comenta quien ve el registro; edita sólo el autor y
 * elimina el autor o quien edita el registro. Las menciones avisan sólo a quien ve el registro.
 */
@Injectable()
export class CommentsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly records: RecordAccessResolver,
    private readonly proposals: ProposalAccess,
    private readonly activities: ActivityAccess,
    private readonly services: ServiceAccess,
    private readonly mentions: MentionService,
    private readonly notifier: Notifier,
    private readonly lookups: LookupsService,
    private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  list(target: CommentTarget, id: string, query: CommentQuery): Promise<CommentPage> {
    const ctx = this.records.current();
    return this.tenantDb.run(async (tx) => {
      const t = await this.target(tx, ctx, target, id);
      const page = keyset(
        [{ field: 'createdAt', dir: 'desc', date: true }],
        query.cursor,
        query.limit,
      );
      const roots = await tx.comment.findMany({
        where: {
          AND: [{ ...t.where, parentId: null }, (page.where ?? {}) as Prisma.CommentWhereInput],
        },
        orderBy: page.orderBy as Prisma.CommentOrderByWithRelationInput[],
        take: page.take,
      });
      const { items, nextCursor } = page.page(roots);
      const replies = await tx.comment.findMany({
        where: { parentId: { in: items.map((r) => r.id) } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: MAX_COMMENT_REPLIES * Math.max(items.length, 1),
      });
      // Un hilo eliminado sin respuestas no se muestra.
      const visibleRoots = items.filter(
        (r) => !r.deletedAt || replies.some((c) => c.parentId === r.id && !c.deletedAt),
      );
      const dtos = await this.toDto(tx, ctx, [...visibleRoots, ...replies], t);
      return {
        nextCursor,
        canComment: true,
        items: visibleRoots.map((r): CommentThread => ({
          ...(dtos.get(r.id) as CommentDto),
          replies: replies
            .filter((c) => c.parentId === r.id && !c.deletedAt)
            .map((c) => dtos.get(c.id) as CommentDto),
        })),
      };
    });
  }

  create(target: CommentTarget, id: string, input: CreateComment): Promise<CommentDto> {
    const ctx = this.records.current();
    return this.tenantDb.run(async (tx) => {
      const t = await this.target(tx, ctx, target, id);
      if (input.parentId) {
        const parent = await tx.comment.findFirst({
          where: { ...t.where, id: input.parentId, parentId: null },
          select: { id: true, _count: { select: { replies: true } } },
        });
        if (!parent) throw new AppError(ErrorCode.notFound);
        if (parent._count.replies >= MAX_COMMENT_REPLIES) {
          throw new AppError(ErrorCode.conflict);
        }
      }
      const comment = await tx.comment.create({
        data: {
          id: newId(),
          organizationId: currentOrganizationId(),
          ...t.where,
          parentId: input.parentId ?? null,
          body: input.body as unknown as Prisma.InputJsonObject,
          bodyText: richTextToPlain(input.body).trim(),
          authorId: ctx.memberId,
        },
      });
      await this.mentions.sync(tx, this.mentionInput(comment, t, ctx));
      await this.record(tx, 'comment.created', target, id, comment.id);
      return this.one(tx, ctx, comment, t);
    });
  }

  update(commentId: string, input: UpdateComment): Promise<CommentDto> {
    const ctx = this.records.current();
    return this.tenantDb.run(async (tx) => {
      const { comment, target, t } = await this.load(tx, ctx, commentId);
      if (comment.authorId !== ctx.memberId) throw new AppError(ErrorCode.forbidden);
      const saved = await tx.comment.update({
        where: { id: commentId },
        data: {
          body: input.body as unknown as Prisma.InputJsonObject,
          bodyText: richTextToPlain(input.body).trim(),
          editedAt: this.clock.now(),
        },
      });
      await this.mentions.sync(tx, this.mentionInput(saved, t, ctx));
      await this.record(
        tx,
        'comment.updated',
        target,
        comment[COLUMN[target]] as string,
        commentId,
      );
      return this.one(tx, ctx, saved, t);
    });
  }

  delete(commentId: string): Promise<void> {
    const ctx = this.records.current();
    return this.tenantDb.run(async (tx) => {
      const { comment, target, t } = await this.load(tx, ctx, commentId);
      if (comment.authorId !== ctx.memberId && !t.moderate) throw new AppError(ErrorCode.forbidden);
      await tx.comment.update({
        where: { id: commentId },
        data: { deletedAt: this.clock.now(), deletedBy: ctx.memberId },
      });
      await this.mentions.clear(tx, 'comment', commentId);
      await this.record(
        tx,
        'comment.deleted',
        target,
        comment[COLUMN[target]] as string,
        commentId,
      );
    });
  }

  /** Miembros activos que coinciden con la búsqueda, y si ven el registro. */
  candidates(target: CommentTarget, id: string, q: string): Promise<MentionCandidates> {
    const ctx = this.records.current();
    return this.tenantDb.run(async (tx) => {
      const t = await this.target(tx, ctx, target, id);
      const rows = await tx.member.findMany({
        where: {
          status: 'active',
          roleId: { not: null },
          ...(q
            ? {
                OR: [
                  { displayName: { contains: q, mode: 'insensitive' } },
                  { email: { startsWith: q } },
                ],
              }
            : {}),
        },
        orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
        take: CANDIDATES,
        select: { id: true },
      });
      const refs = await this.lookups.memberRefs(
        tx,
        rows.map((r) => r.id),
      );
      const items = [];
      for (const { id: memberId } of rows) {
        const ref = refs.get(memberId);
        if (!ref) continue;
        const canSee =
          memberId === ctx.memberId || (await this.notifier.canSee(tx, memberId, t.link));
        items.push({ ...ref, canSee });
      }
      return { items };
    });
  }

  // ── Internos ─────────────────────────────────────────────────
  /** Carga el registro con el acceso de quien consulta ("no encontrado" si no lo ve). */
  private async target(
    tx: Tx,
    ctx: AccessContext,
    target: CommentTarget,
    id: string,
  ): Promise<Target> {
    const where = { [COLUMN[target]]: id } as Partial<Record<Column, string>>;
    const link = { [COLUMN[target]]: id } as NotificationLink;
    if (target === 'customer' || target === 'lead' || target === 'opportunity') {
      const ref =
        target === 'customer' ? partyRef(id) : target === 'lead' ? leadRef(id) : opportunityRef(id);
      const can = await this.records.load(tx, ctx, ref);
      return { where, link, moderate: can.edit };
    }
    if (target === 'proposal') {
      const p = await this.proposals.load(tx, ctx, id);
      return { where, link, moderate: this.proposals.allows(ctx, 'proposals.edit', p) };
    }
    if (target === 'activity') {
      const a = await this.activities.load(tx, ctx, id);
      return { where, link, moderate: this.activities.allows(ctx, 'activities.edit', a) };
    }
    const s = await this.services.load(tx, ctx, id);
    return { where, link, moderate: this.services.allows(ctx, 'services.edit', s) };
  }

  private async load(tx: Tx, ctx: AccessContext, id: string) {
    const comment = await tx.comment.findFirst({ where: { id, deletedAt: null } });
    if (!comment) throw new AppError(ErrorCode.notFound);
    const column = COLUMNS.find((c) => comment[c]);
    const target = (Object.keys(COLUMN) as CommentTarget[]).find((k) => COLUMN[k] === column);
    if (!column || !target) throw new AppError(ErrorCode.notFound);
    const t = await this.target(tx, ctx, target, comment[column] as string);
    return { comment, target, t };
  }

  private mentionInput(comment: Comment, t: Target, ctx: AccessContext) {
    return {
      sourceType: 'comment' as const,
      sourceId: comment.id,
      authorId: ctx.memberId,
      body: comment.body as unknown as RichTextNode,
      link: t.link,
    };
  }

  private async toDto(
    tx: Tx,
    ctx: AccessContext,
    comments: Comment[],
    t: Target,
  ): Promise<Map<string, CommentDto>> {
    const own = comments
      .filter((c) => c.authorId === ctx.memberId && !c.deletedAt)
      .map((c) => c.id);
    const pending =
      own.length === 0
        ? []
        : await tx.mention.findMany({
            where: { sourceType: 'comment', sourceId: { in: own }, notifiedAt: null },
            select: { sourceId: true, mentionedMemberId: true },
          });
    const unnotified = pending.filter((m) => m.mentionedMemberId !== ctx.memberId);
    const refs = await this.lookups.memberRefs(tx, [
      ...comments.map((c) => c.authorId),
      ...unnotified.map((m) => m.mentionedMemberId),
    ]);
    return new Map(
      comments.map((c) => {
        const mine = c.authorId === ctx.memberId;
        return [
          c.id,
          {
            id: c.id,
            parentId: c.parentId,
            body: c.deletedAt ? null : (c.body as unknown as RichTextNode),
            author: refs.get(c.authorId) as MemberRef,
            createdAt: c.createdAt.toISOString(),
            editedAt: c.editedAt?.toISOString() ?? null,
            unnotified: unnotified
              .filter((m) => m.sourceId === c.id)
              .flatMap((m) => refs.get(m.mentionedMemberId) ?? []),
            can: {
              edit: mine && !c.deletedAt,
              delete: !c.deletedAt && (mine || t.moderate),
            },
          },
        ];
      }),
    );
  }

  private async one(tx: Tx, ctx: AccessContext, c: Comment, t: Target): Promise<CommentDto> {
    return (await this.toDto(tx, ctx, [c], t)).get(c.id) as CommentDto;
  }

  /** La auditoría deja constancia del hecho, nunca del contenido. */
  private record(tx: Tx, action: string, target: CommentTarget, id: string, commentId: string) {
    return this.audit.record(tx, {
      category: 'data',
      action,
      entityType: target === 'customer' ? 'party' : target,
      entityId: id,
      context: { commentId },
    });
  }
}

const Id = new ZodPipe(z.string().uuid());
const Target = new ZodPipe(
  z.enum(['customers', 'leads', 'opportunities', 'proposals', 'activities', 'services']),
);
const TARGET_BY_PATH: Record<string, CommentTarget> = {
  customers: 'customer',
  leads: 'lead',
  opportunities: 'opportunity',
  proposals: 'proposal',
  activities: 'activity',
  services: 'service',
};

/** El acceso lo decide el registro; el decorador sólo exige ser miembro con rol. */
@Controller()
export class CommentsController {
  constructor(private readonly comments: CommentsService) {}

  @Get(':target/:id/comments')
  @AnyMember()
  list(
    @Param('target', Target) target: string,
    @Param('id', Id) id: string,
    @Query(new ZodPipe(CommentQuerySchema)) query: CommentQuery,
  ) {
    return this.comments.list(TARGET_BY_PATH[target] as CommentTarget, id, query);
  }

  @Post(':target/:id/comments')
  @AnyMember()
  create(
    @Param('target', Target) target: string,
    @Param('id', Id) id: string,
    @Body(new ZodPipe(CreateCommentSchema)) body: CreateComment,
  ) {
    return this.comments.create(TARGET_BY_PATH[target] as CommentTarget, id, body);
  }

  @Patch('comments/:id')
  @AnyMember()
  update(@Param('id', Id) id: string, @Body(new ZodPipe(UpdateCommentSchema)) body: UpdateComment) {
    return this.comments.update(id, body);
  }

  @Delete('comments/:id')
  @HttpCode(204)
  @AnyMember()
  delete(@Param('id', Id) id: string) {
    return this.comments.delete(id);
  }

  @Get('mention-candidates')
  @AnyMember()
  candidates(
    @Query(new ZodPipe(MentionCandidatesQuerySchema))
    query: {
      target: CommentTarget;
      id: string;
      q: string;
    },
  ) {
    return this.comments.candidates(query.target, query.id, query.q);
  }
}

/** Comentarios y selector de menciones (E13). Aparte para no crear ciclos entre módulos. */
@Module({
  imports: [
    ActivitiesModule,
    AuditModule,
    CollaborationModule,
    CustomizationModule,
    LifecycleModule,
    NotificationsModule,
    ProposalsModule,
  ],
  controllers: [CommentsController],
  providers: [CommentsService],
})
export class CommentsModule {}
