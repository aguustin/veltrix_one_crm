import { Inject, Injectable, Logger } from '@nestjs/common';
import { ErrorCode } from '@crm/contracts';
import { Prisma, type IdentityLink, type Party } from '@crm/db';
import { newId, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { requestContext } from '../../core/context/request-context';
import { currentOrganizationId, onCommit, type Tx } from '../../core/db/prisma.service';
import { AppError } from '../../core/errors/app-error';
import { AuditService } from '../audit/audit.service';
import {
  GLOBAL_IDENTITY_SERVICE,
  SubjectLinkConflict,
  type GlobalIdentityService,
  type SubjectKindPort,
} from '../platform/ports';

const kindOf = (party: Pick<Party, 'kind'>): SubjectKindPort =>
  party.kind === 'company' ? 'organization' : 'person';

/**
 * E17: escritura de los vínculos con la identidad global (copia local + plataforma). La usan la
 * ficha del cliente, la creación dirigida, la fusión de clientes y los eventos de la plataforma.
 */
@Injectable()
export class IdentityLinks {
  private readonly logger = new Logger(IdentityLinks.name);

  constructor(
    private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(GLOBAL_IDENTITY_SERVICE) private readonly identity: GlobalIdentityService,
  ) {}

  // ── Fusión local de clientes (§5.10) ─────────────────────────
  /**
   * Dentro de la transacción de la fusión: el vínculo del absorbido pasa al sobreviviente si éste no
   * tiene; si ambos tienen, el del absorbido se corta. La plataforma se actualiza al confirmar.
   */
  async onPartyMerged(
    tx: Tx,
    survivorId: string,
    mergedId: string,
    actorId: string,
  ): Promise<void> {
    const merged = await this.active(tx, mergedId);
    if (!merged) return;
    const survivor = await this.active(tx, survivorId);
    const org = requestContext.get()?.platformOrgId;
    const subjectId = merged.globalSubjectId;
    await this.end(tx, merged, 'merged', actorId);
    if (!survivor) {
      await tx.identityLink.create({
        data: {
          id: newId(),
          organizationId: currentOrganizationId(),
          partyId: survivorId,
          globalSubjectId: subjectId,
          subjectKind: merged.subjectKind,
          linkMethod: merged.linkMethod,
          linkedBy: actorId,
          linkedAt: this.clock.now(),
        },
      });
      await this.audit.record(tx, {
        category: 'data',
        action: 'party.identity_linked',
        entityType: 'party',
        entityId: survivorId,
        changes: { globalSubjectId: { from: null, to: subjectId } },
        context: { method: 'merged', mergedId },
      });
    }
    if (!org) return;
    onCommit(() => {
      void (async () => {
        await this.identity.unlink(org, { subjectId, localEntityId: mergedId });
        if (!survivor)
          await this.identity.link(org, { subjectId, localEntityId: survivorId, method: 'manual' });
      })().catch((err: unknown) =>
        this.logger.warn({ err, subjectId }, 'No se pudo actualizar el vínculo en la plataforma'),
      );
    });
  }

  active(tx: Tx, partyId: string): Promise<IdentityLink | null> {
    return tx.identityLink.findFirst({ where: { partyId, status: 'active' } });
  }

  async create(
    tx: Tx,
    party: Party,
    subjectId: string,
    method: 'manual' | 'created_from',
    actorId: string,
  ): Promise<IdentityLink> {
    if (await this.active(tx, party.id)) throw new AppError(ErrorCode.identityLinkConflict);
    const taken = await tx.identityLink.findFirst({
      where: { globalSubjectId: subjectId, status: 'active' },
    });
    if (taken) throw new AppError(ErrorCode.identityLinkConflict);
    const org = requestContext.require().platformOrgId;
    if (!org) throw new AppError(ErrorCode.ecosystemUnavailable);
    try {
      await this.identity.link(org, { subjectId, localEntityId: party.id, method });
    } catch (err) {
      if (err instanceof SubjectLinkConflict) throw new AppError(ErrorCode.identityLinkConflict);
      throw err;
    }
    try {
      const link = await tx.identityLink.create({
        data: {
          id: newId(),
          organizationId: currentOrganizationId(),
          partyId: party.id,
          globalSubjectId: subjectId,
          subjectKind: kindOf(party),
          linkMethod: method,
          linkedBy: actorId,
          linkedAt: this.clock.now(),
        },
      });
      await this.audit.record(tx, {
        category: 'data',
        action: 'party.identity_linked',
        entityType: 'party',
        entityId: party.id,
        changes: { globalSubjectId: { from: null, to: subjectId } },
        context: { method },
      });
      return link;
    } catch (err) {
      // Otro proceso lo vinculó al mismo tiempo: se deshace en la plataforma.
      await this.identity
        .unlink(org, { subjectId, localEntityId: party.id })
        .catch(() => undefined);
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
        throw new AppError(ErrorCode.identityLinkConflict);
      throw err;
    }
  }

  async end(
    tx: Tx,
    link: IdentityLink,
    reason: 'manual' | 'merged' | 'subject_merged',
    actorId: string | null,
  ): Promise<void> {
    await tx.identityLink.update({
      where: { id: link.id },
      data: {
        status: 'unlinked',
        unlinkedAt: this.clock.now(),
        unlinkedBy: actorId,
        unlinkReason: reason,
      },
    });
    // Desvincular corta la visibilidad cruzada: se borran las proyecciones recibidas (§5.6).
    await tx.sharedProjection.deleteMany({ where: { partyId: link.partyId } });
    await this.audit.record(tx, {
      category: 'data',
      action: 'party.identity_unlinked',
      entityType: 'party',
      entityId: link.partyId,
      changes: { globalSubjectId: { from: link.globalSubjectId, to: null } },
      context: { reason },
    });
  }
}
