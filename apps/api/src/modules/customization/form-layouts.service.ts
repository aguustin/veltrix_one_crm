import { Injectable } from '@nestjs/common';
import {
  CUSTOM_PREFIX,
  DealType,
  DEFAULT_FORM_SECTIONS,
  DomainEventType,
  ErrorCode,
  FORM_FIELDS,
  type CustomFieldDto,
  type FormEntity,
  type FormLayoutDto,
  type SaveFormLayout,
} from '@crm/contracts';
import type { FormLayout, Prisma } from '@crm/db';
import { newId } from '@crm/shared';
import { requestContext } from '../../core/context/request-context';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { Outbox } from '../../core/outbox/outbox';
import { AuditService } from '../audit/audit.service';
import { CustomFieldsService } from './custom-fields.service';

const invalid = (path: string, code: string) =>
  new AppError(ErrorCode.validationFailed, undefined, [{ path, code }]);

type Section = FormLayoutDto['sections'][number];

/**
 * Secciones y orden del panel de atributos (docs/ux-ui.md §7.21, Formularios). Ningún campo se
 * oculta: los que no estén ubicados, como un campo personalizado nuevo, van al final de la última
 * sección. Las oportunidades pueden tener una disposición por tipo de negocio.
 */
@Injectable()
export class FormLayoutsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly fields: CustomFieldsService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
  ) {}

  /** La del tipo de negocio si existe; si no, la general; si no, la predeterminada. */
  get(entity: FormEntity, variant = ''): Promise<FormLayoutDto> {
    this.assertVariant(entity, variant);
    return this.tenantDb.run(async (tx) => {
      const definitions = await this.fields.definitions(tx, entity);
      const rows = await tx.formLayout.findMany({
        where: { entityType: entity, variant: { in: [...new Set([variant, ''])] } },
      });
      const row = rows.find((r) => r.variant === variant) ?? rows.find((r) => r.variant === '');
      return this.toDto(entity, variant, row ?? null, definitions);
    });
  }

  save(entity: FormEntity, variant: string, input: SaveFormLayout): Promise<FormLayoutDto> {
    this.assertVariant(entity, variant);
    return this.tenantDb.run(async (tx) => {
      const definitions = await this.fields.definitions(tx, entity);
      this.assertSections(entity, input.sections, definitions);
      const before = await tx.formLayout.findFirst({ where: { entityType: entity, variant } });
      if ((before?.version ?? null) !== input.version) {
        throw new AppError(ErrorCode.versionConflict);
      }
      const sections = input.sections as unknown as Prisma.InputJsonArray;
      const saved = before
        ? await tx.formLayout.update({
            where: { id: before.id },
            data: { sections, version: { increment: 1 }, updatedBy: this.actor() },
          })
        : await tx.formLayout.create({
            data: {
              id: newId(),
              organizationId: currentOrganizationId(),
              entityType: entity,
              variant,
              sections,
              updatedBy: this.actor(),
            },
          });
      await this.record(tx, 'form_layout.updated', saved.id, entity, variant);
      return this.toDto(entity, variant, saved, definitions);
    });
  }

  /** Vuelve a la predeterminada (o, para un tipo de negocio, a la general). */
  reset(entity: FormEntity, variant: string): Promise<FormLayoutDto> {
    this.assertVariant(entity, variant);
    return this.tenantDb.run(async (tx) => {
      const row = await tx.formLayout.findFirst({ where: { entityType: entity, variant } });
      if (row) {
        await tx.formLayout.delete({ where: { id: row.id } });
        await this.record(tx, 'form_layout.reset', row.id, entity, variant);
      }
      const definitions = await this.fields.definitions(tx, entity);
      const general = variant
        ? await tx.formLayout.findFirst({ where: { entityType: entity, variant: '' } })
        : null;
      return this.toDto(entity, variant, general, definitions);
    });
  }

  // ── Internos ─────────────────────────────────────────────────
  private toDto(
    entity: FormEntity,
    variant: string,
    row: FormLayout | null,
    definitions: CustomFieldDto[],
  ): FormLayoutDto {
    const all = [
      ...FORM_FIELDS[entity],
      ...definitions.filter((d) => !d.archived).map((d) => `${CUSTOM_PREFIX}${d.key}`),
    ];
    const stored = row ? (row.sections as unknown as Section[]) : null;
    const custom = all.filter((f) => f.startsWith(CUSTOM_PREFIX));
    // Sin configurar: la del panel original; los personalizados, en su sección.
    const sections: Section[] = (
      stored ??
      DEFAULT_FORM_SECTIONS[entity].map((s) => ({
        key: s.key,
        label: s.label,
        fields: s.key === 'custom' ? custom : [...s.fields],
      }))
    ).map((s) => ({ ...s, fields: s.fields.filter((f) => all.includes(f)) }));
    const placed = new Set(sections.flatMap((s) => s.fields));
    const last = sections[sections.length - 1] as Section;
    last.fields.push(...all.filter((f) => !placed.has(f)));
    return {
      entity,
      variant,
      sections,
      custom: row !== null && row.variant === variant,
      version: row && row.variant === variant ? row.version : null,
    };
  }

  private assertSections(
    entity: FormEntity,
    sections: SaveFormLayout['sections'],
    definitions: CustomFieldDto[],
  ): void {
    const native = FORM_FIELDS[entity] as readonly string[];
    const custom = new Set(definitions.map((d) => `${CUSTOM_PREFIX}${d.key}`));
    const keys = new Set<string>();
    const seen = new Set<string>();
    sections.forEach((section, i) => {
      if (keys.has(section.key)) throw invalid(`sections.${i}.key`, 'duplicated');
      keys.add(section.key);
      if (i > 0 && section.label === null) throw invalid(`sections.${i}.label`, 'required');
      section.fields.forEach((ref, j) => {
        const path = `sections.${i}.fields.${j}`;
        if (!native.includes(ref) && !custom.has(ref)) throw invalid(path, 'unknown_field');
        if (seen.has(ref)) throw invalid(path, 'duplicated');
        seen.add(ref);
      });
    });
  }

  private assertVariant(entity: FormEntity, variant: string): void {
    if (variant === '') return;
    if (entity !== 'opportunity' || !DealType.safeParse(variant).success) {
      throw invalid('variant', 'invalid');
    }
  }

  private actor(): string | null {
    return requestContext.get()?.memberId ?? null;
  }

  private async record(
    tx: Tx,
    action: string,
    id: string,
    entity: FormEntity,
    variant: string,
  ): Promise<void> {
    await this.audit.record(tx, {
      category: 'administration',
      action,
      entityType: 'form_layout',
      entityId: id,
      changes: { entity: { from: null, to: entity }, variant: { from: null, to: variant || null } },
    });
    await this.outbox.record(tx, {
      eventType: DomainEventType.settingsUpdated,
      entityType: 'form_layout',
      entityId: id,
      payload: { entity, variant },
    });
  }
}
