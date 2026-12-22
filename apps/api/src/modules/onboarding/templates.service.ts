import { Injectable } from '@nestjs/common';
import {
  DomainEventType,
  SECTOR_TEMPLATES,
  type SectorTemplate,
  type SectorTemplateDto,
  type TemplateResult,
} from '@crm/contracts';
import { Prisma } from '@crm/db';
import { newId } from '@crm/shared';
import { requestContext } from '../../core/context/request-context';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { Outbox } from '../../core/outbox/outbox';
import { AuditService } from '../audit/audit.service';
import { SECTOR_TEMPLATE_SPECS, type TemplateList } from './sector-templates';

const OPEN_COLORS = ['blue', 'cyan', 'violet', 'orange', 'olive'];
const same = (a: string, b: string) =>
  a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
const esOf = (label: Prisma.JsonValue) =>
  label && typeof label === 'object' && !Array.isArray(label) ? String(label.es ?? '') : '';

/**
 * Aplica una plantilla sectorial (docs/ux-ui.md §7.17). Sólo agrega: un elemento que ya existe
 * por clave o por nombre se deja como está, de modo que aplicarla de nuevo no cambia nada.
 */
@Injectable()
export class SectorTemplatesService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
  ) {}

  catalog(): { items: SectorTemplateDto[] } {
    return {
      items: SECTOR_TEMPLATES.map((key) => {
        const spec = SECTOR_TEMPLATE_SPECS[key];
        return {
          key,
          pipeline: { name: spec.pipeline.name, stages: spec.pipeline.stages.map((s) => s.name) },
          lists: Object.fromEntries(
            Object.entries(spec.lists).map(([list, values]) => [list, values.map((x) => x.label)]),
          ),
          fields: spec.fields.map((f) => f.label),
        };
      }),
    };
  }

  apply(template: SectorTemplate): Promise<TemplateResult> {
    return this.tenantDb.run(async (tx) => {
      const spec = SECTOR_TEMPLATE_SPECS[template];
      const organizationId = currentOrganizationId();
      const actor = requestContext.get()?.memberId ?? null;
      let skipped = 0;

      // Pipeline: se agrega si no hay otro con el mismo nombre.
      const pipelines = await tx.pipeline.findMany({ where: { archivedAt: null } });
      let addedPipelines = 0;
      let defaultPipeline = false;
      if (pipelines.some((p) => same(esOf(p.name), spec.pipeline.name.es))) {
        skipped += 1;
      } else {
        const pipelineId = newId();
        // Sin oportunidades todavía, el pipeline del sector pasa a ser el predeterminado.
        defaultPipeline = (await tx.opportunity.count()) === 0;
        if (defaultPipeline) {
          await tx.pipeline.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
        }
        await tx.pipeline.create({
          data: {
            id: pipelineId,
            organizationId,
            name: spec.pipeline.name,
            isDefault: defaultPipeline,
            sort: Math.max(0, ...pipelines.map((p) => p.sort)) + 1,
          },
        });
        const stages = [
          ...spec.pipeline.stages.map((s, i) => ({
            name: s.name,
            category: 'open' as const,
            probability: s.probability,
            stallAfterDays: s.stallAfterDays,
            isCommit: s.isCommit ?? false,
            color: OPEN_COLORS[i % OPEN_COLORS.length] as string,
          })),
          {
            name: { es: 'Ganada', en: 'Won' },
            category: 'won' as const,
            probability: 100,
            stallAfterDays: null,
            isCommit: false,
            color: 'teal',
          },
          {
            name: { es: 'Perdida', en: 'Lost' },
            category: 'lost' as const,
            probability: 0,
            stallAfterDays: null,
            isCommit: false,
            color: 'gray',
          },
        ];
        await tx.pipelineStage.createMany({
          data: stages.map((s, i) => ({
            id: newId(),
            organizationId,
            pipelineId,
            ...s,
            sort: i + 1,
          })),
        });
        addedPipelines = 1;
      }

      // Listas: clave `sector_<plantilla>_<valor>`; tampoco se repite una etiqueta existente.
      let addedValues = 0;
      for (const [listKey, values] of Object.entries(spec.lists) as [
        TemplateList,
        (typeof spec.lists)[TemplateList],
      ][]) {
        const existing = await tx.listValue.findMany({ where: { listKey } });
        let sort = Math.max(0, ...existing.map((x) => x.sort));
        for (const value of values) {
          const key = `sector_${template}_${value.key}`;
          if (existing.some((x) => x.key === key || same(esOf(x.label), value.label.es))) {
            skipped += 1;
            continue;
          }
          sort += 1;
          await tx.listValue.create({
            data: {
              id: newId(),
              organizationId,
              listKey,
              key,
              label: value.label,
              sort,
              createdBy: actor,
              updatedBy: actor,
            },
          });
          addedValues += 1;
        }
      }

      // Campos personalizados de empresa, por clave.
      const fields = await tx.customFieldDefinition.findMany({ where: { entityType: 'company' } });
      let sort = Math.max(0, ...fields.map((f) => f.sort));
      let addedFields = 0;
      for (const field of spec.fields) {
        if (fields.some((f) => f.key === field.key || same(esOf(f.label), field.label.es))) {
          skipped += 1;
          continue;
        }
        sort += 1;
        await tx.customFieldDefinition.create({
          data: {
            id: newId(),
            organizationId,
            entityType: 'company',
            key: field.key,
            label: field.label,
            help: Prisma.DbNull,
            fieldType: field.fieldType,
            options: (field.options ?? []).map((o) => ({ ...o, isActive: true })),
            defaultValue: Prisma.DbNull,
            isFilterable: field.fieldType === 'select' || field.fieldType === 'multiselect',
            sort,
            createdBy: actor,
            updatedBy: actor,
          },
        });
        addedFields += 1;
      }

      await tx.orgSettings.update({
        where: { organizationId },
        data: { sectorTemplateKey: template },
      });
      const result: TemplateResult = {
        added: { pipelines: addedPipelines, listValues: addedValues, customFields: addedFields },
        skipped,
        defaultPipeline,
      };
      await this.audit.record(tx, {
        category: 'administration',
        action: 'onboarding.template_applied',
        entityType: 'settings',
        entityId: organizationId,
        context: { template, ...result.added, skipped, defaultPipeline },
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.settingsUpdated,
        entityType: 'settings',
        entityId: organizationId,
        payload: { action: 'onboarding.template_applied' },
      });
      return result;
    });
  }

  /** Lo que usa la demostración: el pipeline del sector (si se aplicó) y sus valores. */
  async pipelineFor(tx: Tx, template: SectorTemplate | null): Promise<string | null> {
    if (!template) return null;
    const name = SECTOR_TEMPLATE_SPECS[template].pipeline.name.es;
    const pipelines = await tx.pipeline.findMany({ where: { archivedAt: null } });
    return pipelines.find((p) => same(esOf(p.name), name))?.id ?? null;
  }
}
