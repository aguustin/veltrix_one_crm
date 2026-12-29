import { Inject, Injectable } from '@nestjs/common';
import {
  BuilderDefinitionSchema,
  ErrorCode,
  type SaveSavedReportSchema,
  type SavedReport as SavedReportDto,
} from '@crm/contracts';
import type { Prisma, SavedReport } from '@crm/db';
import { newId, type Clock } from '@crm/shared';
import type { z } from 'zod';
import { CLOCK } from '../../core/clock/clock';
import { requestContext } from '../../core/context/request-context';
import type { Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { AccessService, type AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { invalid } from '../customers/party-writer';
import { LookupsService } from '../customization/lookups.service';

type SaveInput = z.output<typeof SaveSavedReportSchema>;
const orgId = () => requestContext.require().organizationId as string;
const MAX_PER_MEMBER = 100;

/** Reportes que ve un miembro: los suyos, los de sus equipos y los de la organización. */
export function visibleReports(ctx: AccessContext): Prisma.SavedReportWhereInput {
  return {
    deletedAt: null,
    OR: [
      { ownerId: ctx.memberId },
      { visibility: 'org' },
      { visibility: 'team', teamId: { in: [...ctx.teamIds] } },
    ],
  };
}

/**
 * Biblioteca de reportes del constructor acotado (E12). Compartir no amplía datos: cada persona ve
 * las cifras de su propio alcance (`R-ACC`).
 */
@Injectable()
export class SavedReportsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly lookups: LookupsService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  list(): Promise<SavedReportDto[]> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.savedReport.findMany({
        where: visibleReports(ctx),
        orderBy: [{ name: 'asc' }],
        take: 500,
      });
      return this.toDtos(tx, ctx, rows);
    });
  }

  get(id: string): Promise<SavedReportDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const row = await this.visible(tx, ctx, id);
      return (await this.toDtos(tx, ctx, [row]))[0] as SavedReportDto;
    });
  }

  save(id: string | null, input: SaveInput): Promise<SavedReportDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const teamId = input.visibility === 'team' ? (input.teamId ?? null) : null;
      this.checkVisibility(ctx, input.visibility, teamId);
      const now = this.clock.now();
      let row: SavedReport;
      if (id) {
        const current = await this.visible(tx, ctx, id);
        if (!this.canEdit(ctx, current)) throw new AppError(ErrorCode.forbidden);
        if (input.version !== undefined && input.version !== current.version) {
          throw new AppError(ErrorCode.versionConflict);
        }
        row = await tx.savedReport.update({
          where: { id },
          data: {
            name: input.name,
            definition: input.definition as Prisma.InputJsonObject,
            visibility: input.visibility,
            teamId,
            version: { increment: 1 },
          },
        });
      } else {
        const count = await tx.savedReport.count({
          where: { ownerId: ctx.memberId, deletedAt: null },
        });
        if (count >= MAX_PER_MEMBER) throw invalid('name', 'too_many');
        row = await tx.savedReport.create({
          data: {
            id: newId(),
            organizationId: orgId(),
            name: input.name,
            definition: input.definition as Prisma.InputJsonObject,
            ownerId: ctx.memberId,
            visibility: input.visibility,
            teamId,
            createdAt: now,
            updatedAt: now,
          },
        });
      }
      await this.audit.record(tx, {
        category: 'data',
        action: id ? 'saved_report.updated' : 'saved_report.created',
        entityType: 'saved_report',
        entityId: row.id,
        context: { visibility: row.visibility, indicator: input.definition.indicator },
      });
      return (await this.toDtos(tx, ctx, [row]))[0] as SavedReportDto;
    });
  }

  delete(id: string): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const row = await this.visible(tx, ctx, id);
      if (!this.canEdit(ctx, row)) throw new AppError(ErrorCode.forbidden);
      await tx.savedReport.update({ where: { id }, data: { deletedAt: this.clock.now() } });
      // Fijado en tableros: el widget desaparece al leer la disposición.
      await this.audit.record(tx, {
        category: 'data',
        action: 'saved_report.deleted',
        entityType: 'saved_report',
        entityId: id,
      });
    });
  }

  async visible(tx: Tx, ctx: AccessContext, id: string): Promise<SavedReport> {
    const row = await tx.savedReport.findFirst({ where: { AND: [{ id }, visibleReports(ctx)] } });
    if (!row) throw new AppError(ErrorCode.notFound);
    return row;
  }

  /** Compartir no puede ir más allá del alcance de `reports.view` de quien comparte. */
  private checkVisibility(ctx: AccessContext, visibility: string, teamId: string | null) {
    const scope = ctx.permissions['reports.view'].scope;
    if (visibility === 'org' && scope !== 'org' && !this.access.has(ctx, 'settings.views.manage')) {
      throw invalid('visibility', 'not_allowed');
    }
    if (visibility === 'team') {
      if (!teamId) throw invalid('teamId', 'required');
      if (scope === 'own' || (scope === 'team' && !ctx.teamIds.includes(teamId))) {
        if (!this.access.has(ctx, 'settings.views.manage')) throw invalid('teamId', 'not_allowed');
      }
    }
  }

  /** Quien lo creó, o quien administra vistas compartidas (`settings.views.manage`). */
  private canEdit(ctx: AccessContext, row: SavedReport): boolean {
    return (
      row.ownerId === ctx.memberId ||
      (row.visibility !== 'private' && this.access.has(ctx, 'settings.views.manage'))
    );
  }

  private async toDtos(tx: Tx, ctx: AccessContext, rows: SavedReport[]): Promise<SavedReportDto[]> {
    const refs = await this.lookups.memberRefs(
      tx,
      rows.map((r) => r.ownerId),
    );
    const teamIds = rows.map((r) => r.teamId).filter((x): x is string => !!x);
    const teams = teamIds.length
      ? await tx.team.findMany({ where: { id: { in: teamIds } }, select: { id: true, name: true } })
      : [];
    const out: SavedReportDto[] = [];
    for (const r of rows) {
      // Una definición que ya no valida (catálogo cambiado) no se ofrece.
      const parsed = BuilderDefinitionSchema.safeParse(r.definition);
      if (!parsed.success) continue;
      const owner = refs.get(r.ownerId);
      const team = teams.find((t) => t.id === r.teamId);
      out.push({
        id: r.id,
        name: r.name,
        definition: parsed.data,
        visibility: r.visibility as SavedReportDto['visibility'],
        team: team ? { id: team.id, name: team.name } : null,
        owner: { id: r.ownerId, name: owner?.name ?? '', active: owner?.isActive ?? false },
        canEdit: this.canEdit(ctx, r),
        updatedAt: r.updatedAt.toISOString(),
        version: r.version,
      });
    }
    return out;
  }
}
