import { Inject, Injectable } from '@nestjs/common';
import { MAX_MENTIONS, mentionsOf, type RichTextNode } from '@crm/contracts';
import { newId, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { Notifier, type NotificationLink } from './notifier';

export type MentionSource = 'note' | 'comment' | 'activity';

export interface MentionInput {
  sourceType: MentionSource;
  sourceId: string;
  authorId: string;
  /** null o una nota privada: no se menciona a nadie (se quitan las menciones anteriores). */
  body: RichTextNode | null | undefined;
  /** Registro donde está la mención: el aviso lo abre y sólo llega si el mencionado lo ve. */
  link: NotificationLink;
  silent?: boolean;
}

/**
 * Menciones en notas, comentarios y descripciones de actividades (E13). Sólo avisa a quien ve el
 * registro en ese momento; cada persona recibe un aviso por texto, aunque se edite.
 */
@Injectable()
export class MentionService {
  constructor(
    private readonly notifier: Notifier,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Devuelve los mencionados que no recibieron aviso porque no ven el registro. */
  async sync(tx: Tx, input: MentionInput): Promise<string[]> {
    const { sourceType, sourceId } = input;
    const wanted = input.silent || !input.body ? [] : mentionsOf(input.body).slice(0, MAX_MENTIONS);
    const existing = await tx.mention.findMany({ where: { sourceType, sourceId } });
    const known = new Map(existing.map((m) => [m.mentionedMemberId, m]));
    await tx.mention.deleteMany({
      where: { sourceType, sourceId, mentionedMemberId: { notIn: wanted } },
    });

    const fresh = wanted.filter((id) => !known.has(id));
    const members =
      fresh.length === 0
        ? []
        : await tx.member.findMany({
            where: { id: { in: fresh }, status: 'active' },
            select: { id: true },
          });
    const active = new Set(members.map((m) => m.id));
    const organizationId = currentOrganizationId();
    const now = this.clock.now();
    let actor: string | null | undefined;
    for (const memberId of fresh) {
      if (!active.has(memberId)) continue;
      const self = memberId === input.authorId;
      const sees = self || (await this.notifier.canSee(tx, memberId, input.link));
      await tx.mention.create({
        data: {
          id: newId(),
          organizationId,
          sourceType,
          sourceId,
          mentionedMemberId: memberId,
          notifiedAt: sees && !self ? now : null,
        },
      });
      if (!sees || self) continue;
      actor ??=
        (
          await tx.member.findUnique({
            where: { id: input.authorId },
            select: { displayName: true },
          })
        )?.displayName ?? null;
      await this.notifier.notify(tx, {
        type: 'mention',
        titleKey: 'mention',
        recipientId: memberId,
        params: { actor, source: sourceType },
        ...input.link,
        dedupeKey: `mention:${sourceType}:${sourceId}`,
      });
    }
    // Quienes ya estaban mencionados y no tenían acceso siguen sin aviso.
    const unnotified = [
      ...existing
        .filter((m) => wanted.includes(m.mentionedMemberId) && !m.notifiedAt)
        .map((m) => m.mentionedMemberId),
      ...fresh.filter((id) => active.has(id)),
    ];
    if (unnotified.length === 0) return [];
    const rows = await tx.mention.findMany({
      where: { sourceType, sourceId, notifiedAt: null, mentionedMemberId: { in: unnotified } },
      select: { mentionedMemberId: true },
    });
    return rows.map((r) => r.mentionedMemberId).filter((id) => id !== input.authorId);
  }

  /** Al eliminar el texto. */
  async clear(tx: Tx, sourceType: MentionSource, sourceId: string): Promise<void> {
    await tx.mention.deleteMany({ where: { sourceType, sourceId } });
  }
}
