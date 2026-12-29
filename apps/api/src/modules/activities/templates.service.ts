import { Injectable } from '@nestjs/common';
import {
  ErrorCode,
  type ActivityTemplateDto,
  type CreateActivityTemplate,
  type RichTextNode,
  type UpdateActivityTemplate,
} from '@crm/contracts';
import { Prisma, type ActivityTemplate } from '@crm/db';
import { newId } from '@crm/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { AuditService, diff } from '../audit/audit.service';
import { ActivityWriter } from './activity-writer';

const toDto = (t: ActivityTemplate): ActivityTemplateDto => ({
  id: t.id,
  name: t.name,
  type: t.type,
  categoryId: t.categoryId,
  subject: t.subject,
  description: t.description as RichTextNode | null,
  durationMinutes: t.durationMinutes,
  priority: t.priority,
  defaultDueOffsetDays: t.defaultDueOffsetDays,
  translations: (t.translations ?? {}) as ActivityTemplateDto['translations'],
  version: t.version,
});

/** Plantillas de la organización para cargar actividades frecuentes. */
@Injectable()
export class TemplatesService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly writer: ActivityWriter,
    private readonly audit: AuditService,
  ) {}

  list(): Promise<{ items: ActivityTemplateDto[] }> {
    return this.tenantDb.run(async (tx) => ({
      items: (await tx.activityTemplate.findMany({ orderBy: { name: 'asc' } })).map(toDto),
    }));
  }

  create(input: CreateActivityTemplate): Promise<ActivityTemplateDto> {
    return this.tenantDb.run(async (tx) => {
      await this.assert(tx, input);
      const { description, translations, ...fields } = input;
      const saved = await tx.activityTemplate.create({
        data: {
          ...fields,
          ...(translations ? { translations: translations as Prisma.InputJsonObject } : {}),
          ...this.description(description),
          id: newId(),
          organizationId: currentOrganizationId(),
        },
      });
      await this.record(tx, 'created', saved.id, diff({}, { name: saved.name, type: saved.type }));
      return toDto(saved);
    });
  }

  update(id: string, { version, ...input }: UpdateActivityTemplate): Promise<ActivityTemplateDto> {
    return this.tenantDb.run(async (tx) => {
      const before = await tx.activityTemplate.findFirst({ where: { id } });
      if (!before) throw new AppError(ErrorCode.notFound);
      if (before.version !== version) throw new AppError(ErrorCode.versionConflict);
      await this.assert(tx, input, before);
      const { description, translations, ...fields } = input;
      const saved = await tx.activityTemplate.update({
        where: { id },
        data: {
          ...fields,
          ...(translations ? { translations: translations as Prisma.InputJsonObject } : {}),
          ...this.description(description),
          version: { increment: 1 },
        },
      });
      await this.record(tx, 'updated', id, diff<Record<string, unknown>>(before, fields));
      return toDto(saved);
    });
  }

  delete(id: string): Promise<void> {
    return this.tenantDb.run(async (tx) => {
      const before = await tx.activityTemplate.findFirst({ where: { id } });
      if (!before) throw new AppError(ErrorCode.notFound);
      await tx.activityTemplate.delete({ where: { id } });
      await this.record(tx, 'deleted', id, { name: { from: before.name, to: null } });
    });
  }

  private async assert(
    tx: Tx,
    input: { name?: string; categoryId?: string | null },
    before?: ActivityTemplate,
  ): Promise<void> {
    if (input.categoryId && input.categoryId !== before?.categoryId) {
      await this.writer.assertListValue(tx, 'activity_category', input.categoryId, 'categoryId');
    }
    if (!input.name) return;
    const taken = await tx.activityTemplate.findFirst({
      where: { name: { equals: input.name, mode: 'insensitive' }, id: { not: before?.id } },
      select: { id: true },
    });
    if (taken) {
      throw new AppError(ErrorCode.conflict, undefined, [{ path: 'name', code: 'duplicated' }]);
    }
  }

  private description(value: RichTextNode | null | undefined) {
    if (value === undefined) return {};
    return {
      description: value === null ? Prisma.DbNull : (value as unknown as Prisma.InputJsonObject),
    };
  }

  private record(tx: Tx, action: string, id: string, changes: Prisma.InputJsonObject) {
    return this.audit.record(tx, {
      category: 'administration',
      action: `activity_template.${action}`,
      entityType: 'activity_template',
      entityId: id,
      changes,
    });
  }
}
