import { Injectable } from '@nestjs/common';
import {
  DomainEventType,
  ErrorCode,
  type CategoryColor,
  type CreateTag,
  type TagDto,
  type TagUsageDto,
  type UpdateTag,
} from '@crm/contracts';
import type { Prisma, Tag } from '@crm/db';
import { newId } from '@crm/shared';
import { requestContext } from '../../core/context/request-context';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { writeBatch } from '../../core/db/write-batch';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { Outbox } from '../../core/outbox/outbox';
import { AuditService, diff } from '../audit/audit.service';

export const toTag = (t: Tag): TagDto => ({
  id: t.id,
  name: t.name,
  color: t.color as CategoryColor,
  version: t.version,
});

@Injectable()
export class TagsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
  ) {}

  list(): Promise<{ items: TagUsageDto[] }> {
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.tag.findMany({
        orderBy: { name: 'asc' },
        include: { _count: { select: { assignments: { where: { party: { deletedAt: null } } } } } },
      });
      return { items: rows.map((t) => ({ ...toTag(t), usage: t._count.assignments })) };
    });
  }

  create(input: CreateTag): Promise<TagDto> {
    return this.tenantDb.run(async (tx) => {
      await this.assertFree(tx, input.name);
      const id = newId();
      const actor = requestContext.get()?.memberId ?? null;
      const tag = await tx.tag.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          ...input,
          createdBy: actor,
          updatedBy: actor,
        },
      });
      await this.record(tx, 'tag.created', id, diff({}, { name: input.name }));
      return toTag(tag);
    });
  }

  update(id: string, { version, ...fields }: UpdateTag): Promise<TagDto> {
    return this.tenantDb.run(async (tx) => {
      const before = await tx.tag.findFirst({ where: { id } });
      if (!before) throw new AppError(ErrorCode.notFound);
      if (before.version !== version) throw new AppError(ErrorCode.versionConflict);
      if (fields.name) await this.assertFree(tx, fields.name, id);
      const saved = await tx.tag.update({
        where: { id },
        data: {
          ...fields,
          updatedBy: requestContext.get()?.memberId ?? null,
          version: { increment: 1 },
        },
      });
      await this.record(tx, 'tag.updated', id, diff<Record<string, unknown>>(before, fields));
      return toTag(saved);
    });
  }

  /** Quita la etiqueta de todos los registros. */
  delete(id: string): Promise<void> {
    return this.tenantDb.run(async (tx) => {
      const tag = await tx.tag.findFirst({ where: { id } });
      if (!tag) throw new AppError(ErrorCode.notFound);
      await tx.tag.delete({ where: { id } });
      await this.record(tx, 'tag.deleted', id, { name: { from: tag.name, to: null } });
    });
  }

  /** Agrega y quita etiquetas en la transacción de quien llama, que ya comprobó el permiso. */
  /** Por defecto sobre clientes; `column: 'leadId'` para leads. */
  async assign(
    tx: Tx,
    recordIds: string[],
    add: string[],
    remove: string[],
    column: 'partyId' | 'leadId' | 'opportunityId' = 'partyId',
  ): Promise<void> {
    if (remove.length > 0) {
      await tx.tagAssignment.deleteMany({
        where: { [column]: { in: recordIds }, tagId: { in: remove } },
      });
    }
    if (add.length === 0) return;
    const ids = [...new Set(add)].sort();
    const count = () => tx.tag.count({ where: { id: { in: ids } } });
    const batch = writeBatch.current();
    const known = await (batch ? batch.remember(`tags:${ids.join(',')}`, count) : count());
    if (known !== new Set(add).size) {
      throw new AppError(ErrorCode.validationFailed, undefined, [
        { path: 'tagIds', code: 'not_found' },
      ]);
    }
    const organizationId = currentOrganizationId();
    await tx.tagAssignment.createMany({
      data: recordIds.flatMap((recordId) =>
        [...new Set(add)].map((tagId) => ({
          id: newId(),
          organizationId,
          tagId,
          [column]: recordId,
        })),
      ),
      skipDuplicates: true,
    });
  }

  private async assertFree(tx: Tx, name: string, exceptId?: string): Promise<void> {
    const taken = await tx.tag.findFirst({
      where: { name: { equals: name, mode: 'insensitive' }, id: { not: exceptId } },
    });
    if (taken) {
      throw new AppError(ErrorCode.conflict, undefined, [{ path: 'name', code: 'duplicated' }]);
    }
  }

  private async record(
    tx: Tx,
    action: string,
    entityId: string,
    changes: Prisma.InputJsonObject,
  ): Promise<void> {
    await this.audit.record(tx, {
      category: 'administration',
      action,
      entityType: 'tag',
      entityId,
      changes,
    });
    await this.outbox.record(tx, {
      eventType: DomainEventType.settingsUpdated,
      entityType: 'tag',
      entityId,
      payload: { action },
    });
  }
}
