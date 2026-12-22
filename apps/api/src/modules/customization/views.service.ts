import { Injectable } from '@nestjs/common';
import {
  ErrorCode,
  type CreateSavedView,
  type PinnedView,
  type SavedViewDto,
  type SavedViewList,
  type SetViewRoleDefault,
  type UpdateSavedView,
  type ViewEntity,
  type ViewRoleDefault,
  type ViewVisibility,
} from '@crm/contracts';
import type { Prisma, SavedView } from '@crm/db';
import { newId } from '@crm/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { AccessService, type AccessContext } from '../access/access.service';
import { AuditService, diff } from '../audit/audit.service';

const invalid = (path: string, code: string) =>
  new AppError(ErrorCode.validationFailed, undefined, [{ path, code }]);

const MAX_PINS = 20;

type ViewRow = SavedView & {
  owner: { id: string; displayName: string };
  team: { id: string; name: string } | null;
  pins: { memberId: string }[];
};

/**
 * Vistas guardadas (docs/modelo-datos.md §3.3). Las privadas son de su dueño; las de equipo las
 * ven sus miembros y las publican sus supervisores; las de organización las ve todo el mundo. Las
 * de organización, las de cualquier equipo y las vistas por defecto por rol piden
 * `settings.views.manage`.
 */
@Injectable()
export class SavedViewsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  list(entityType: ViewEntity): Promise<SavedViewList> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const teams = await this.teams(tx, ctx.memberId);
      const rows = await tx.savedView.findMany({
        where: { entityType, ...this.visibleWhere(ctx.memberId, teams.all) },
        include: this.include(ctx.memberId),
        orderBy: [{ visibility: 'asc' }, { sort: 'asc' }, { name: 'asc' }],
      });
      const fallback = ctx.role
        ? await tx.viewRoleDefault.findFirst({ where: { roleId: ctx.role.id, entityType } })
        : null;
      const manages = this.access.has(ctx, 'settings.views.manage');
      const publishTeams = await tx.team.findMany({
        where: { isActive: true, ...(manages ? {} : { id: { in: teams.supervised } }) },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      });
      return {
        items: rows.map((v) => this.toDto(ctx, v, teams.supervised)),
        defaultViewId: rows.some((v) => v.id === fallback?.savedViewId)
          ? (fallback?.savedViewId ?? null)
          : null,
        publishTeams,
        canPublishOrg: manages,
      };
    });
  }

  /** Configuración: todas las vistas de equipo y de organización. */
  shared(): Promise<{ items: SavedViewDto[] }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.savedView.findMany({
        where: { visibility: { in: ['team', 'org'] } },
        include: this.include(ctx.memberId),
        orderBy: [{ entityType: 'asc' }, { visibility: 'asc' }, { name: 'asc' }],
      });
      return { items: rows.map((v) => this.toDto(ctx, v, [])) };
    });
  }

  pinned(): Promise<{ items: PinnedView[] }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const teams = await this.teams(tx, ctx.memberId);
      const pins = await tx.viewPin.findMany({
        where: { memberId: ctx.memberId, view: this.visibleWhere(ctx.memberId, teams.all) },
        include: { view: true },
        orderBy: [{ sort: 'asc' }],
      });
      return {
        items: pins.map((p) => ({
          id: p.view.id,
          entityType: p.view.entityType as ViewEntity,
          name: p.view.name,
        })),
      };
    });
  }

  create(input: CreateSavedView): Promise<SavedViewDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const teams = await this.teams(tx, ctx.memberId);
      const teamId = await this.assertPublish(tx, ctx, teams.supervised, input.visibility, input);
      await this.assertFree(tx, ctx.memberId, input.entityType, input.name);
      const id = newId();
      await tx.savedView.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          ownerId: ctx.memberId,
          entityType: input.entityType,
          name: input.name,
          visibility: input.visibility,
          teamId,
          config: input.config as Prisma.InputJsonObject,
        },
      });
      if (input.visibility !== 'private') {
        await this.record(
          tx,
          'view.created',
          id,
          diff<Record<string, unknown>>(
            {},
            {
              name: input.name,
              entityType: input.entityType,
              visibility: input.visibility,
              teamId,
            },
          ),
        );
      }
      return this.load(tx, ctx, id, teams.supervised);
    });
  }

  update(id: string, input: UpdateSavedView): Promise<SavedViewDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const teams = await this.teams(tx, ctx.memberId);
      const before = await this.editable(tx, ctx, id, teams.supervised);
      if (before.version !== input.version) throw new AppError(ErrorCode.versionConflict);
      const visibility = input.visibility ?? before.visibility;
      const teamId = await this.assertPublish(tx, ctx, teams.supervised, visibility, {
        teamId: input.teamId === undefined ? before.teamId : input.teamId,
      });
      if (input.name) await this.assertFree(tx, before.ownerId, before.entityType, input.name, id);
      await tx.savedView.update({
        where: { id },
        data: {
          name: input.name,
          config: input.config as Prisma.InputJsonObject | undefined,
          visibility,
          teamId,
          version: { increment: 1 },
        },
      });
      // Una vista por defecto de un rol tiene que verla todo ese rol.
      if (visibility !== 'org') await tx.viewRoleDefault.deleteMany({ where: { savedViewId: id } });
      if (visibility !== 'private' || before.visibility !== 'private') {
        const changes: Record<string, unknown> = {
          ...diff<Record<string, unknown>>(
            { name: before.name, visibility: before.visibility, teamId: before.teamId },
            { name: input.name ?? before.name, visibility, teamId },
          ),
          // La configuración no se copia a la auditoría: sólo se deja constancia del cambio.
          ...(input.config ? { config: { from: null, to: 'updated' } } : {}),
        };
        await this.record(tx, 'view.updated', id, changes);
      }
      return this.load(tx, ctx, id, teams.supervised);
    });
  }

  delete(id: string): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const teams = await this.teams(tx, ctx.memberId);
      const view = await this.editable(tx, ctx, id, teams.supervised);
      await tx.savedView.delete({ where: { id } });
      if (view.visibility !== 'private') {
        await this.record(tx, 'view.deleted', id, {
          name: { from: view.name, to: null },
          visibility: { from: view.visibility, to: null },
        });
      }
    });
  }

  pin(id: string, pinned: boolean): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      if (!pinned) {
        await tx.viewPin.deleteMany({ where: { memberId: ctx.memberId, savedViewId: id } });
        return;
      }
      const teams = await this.teams(tx, ctx.memberId);
      const visible = await tx.savedView.count({
        where: { id, ...this.visibleWhere(ctx.memberId, teams.all) },
      });
      if (visible === 0) throw new AppError(ErrorCode.notFound);
      const count = await tx.viewPin.count({ where: { memberId: ctx.memberId } });
      if (count >= MAX_PINS) throw invalid('id', 'too_many');
      await tx.viewPin.upsert({
        where: { memberId_savedViewId: { memberId: ctx.memberId, savedViewId: id } },
        create: {
          organizationId: currentOrganizationId(),
          memberId: ctx.memberId,
          savedViewId: id,
          sort: count,
        },
        update: {},
      });
    });
  }

  // ── Vistas por defecto por rol ───────────────────────────────
  roleDefaults(): Promise<{ items: ViewRoleDefault[] }> {
    return this.tenantDb.run(async (tx) => ({
      items: (await tx.viewRoleDefault.findMany()).map((d) => ({
        roleId: d.roleId,
        entityType: d.entityType as ViewEntity,
        viewId: d.savedViewId,
      })),
    }));
  }

  setRoleDefault(input: SetViewRoleDefault): Promise<void> {
    return this.tenantDb.run(async (tx) => {
      const role = await tx.role.count({ where: { id: input.roleId } });
      if (role === 0) throw invalid('roleId', 'not_found');
      const key = { roleId: input.roleId, entityType: input.entityType };
      const before = await tx.viewRoleDefault.findFirst({ where: key });
      if (input.viewId === null) {
        await tx.viewRoleDefault.deleteMany({ where: key });
      } else {
        const view = await tx.savedView.findFirst({
          where: { id: input.viewId, entityType: input.entityType },
        });
        if (!view) throw invalid('viewId', 'not_found');
        if (view.visibility !== 'org') throw invalid('viewId', 'not_shared');
        await tx.viewRoleDefault.upsert({
          where: {
            organizationId_roleId_entityType: { organizationId: currentOrganizationId(), ...key },
          },
          create: { organizationId: currentOrganizationId(), ...key, savedViewId: view.id },
          update: { savedViewId: view.id },
        });
      }
      if ((before?.savedViewId ?? null) === input.viewId) return;
      await this.audit.record(tx, {
        category: 'administration',
        action: 'view.role_default_set',
        entityType: 'role',
        entityId: input.roleId,
        changes: {
          [`defaultView.${input.entityType}`]: {
            from: before?.savedViewId ?? null,
            to: input.viewId,
          },
        },
      });
    });
  }

  // ── Internos ─────────────────────────────────────────────────
  private async teams(tx: Tx, memberId: string) {
    const rows = await tx.teamMembership.findMany({
      where: { memberId, team: { isActive: true } },
      select: { teamId: true, teamRole: true },
    });
    return {
      all: rows.map((r) => r.teamId),
      supervised: rows.filter((r) => r.teamRole === 'supervisor').map((r) => r.teamId),
    };
  }

  private visibleWhere(memberId: string, teamIds: string[]): Prisma.SavedViewWhereInput {
    return {
      OR: [
        { ownerId: memberId, visibility: 'private' },
        { visibility: 'org' },
        { visibility: 'team', teamId: { in: teamIds } },
      ],
    };
  }

  private include(memberId: string) {
    return {
      owner: { select: { id: true, displayName: true } },
      team: { select: { id: true, name: true } },
      pins: { where: { memberId }, select: { memberId: true } },
    } as const;
  }

  private canPublish(
    ctx: AccessContext,
    supervised: string[],
    visibility: ViewVisibility,
    teamId: string | null,
  ): boolean {
    if (visibility === 'private') return true;
    if (this.access.has(ctx, 'settings.views.manage')) return true;
    return visibility === 'team' && teamId !== null && supervised.includes(teamId);
  }

  private canEdit(ctx: AccessContext, view: SavedView, supervised: string[]): boolean {
    if (view.visibility === 'private') return view.ownerId === ctx.memberId;
    return this.canPublish(ctx, supervised, view.visibility, view.teamId);
  }

  /** Devuelve el equipo que corresponde a la visibilidad. */
  private async assertPublish(
    tx: Tx,
    ctx: AccessContext,
    supervised: string[],
    visibility: ViewVisibility,
    input: { teamId?: string | null },
  ): Promise<string | null> {
    const teamId = visibility === 'team' ? (input.teamId ?? null) : null;
    if (visibility === 'team') {
      if (!teamId) throw invalid('teamId', 'required');
      const team = await tx.team.count({ where: { id: teamId, isActive: true } });
      if (team === 0) throw invalid('teamId', 'not_found');
    }
    if (!this.canPublish(ctx, supervised, visibility, teamId)) {
      throw new AppError(ErrorCode.forbidden);
    }
    return teamId;
  }

  private async editable(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    supervised: string[],
  ): Promise<SavedView> {
    const teams = await this.teams(tx, ctx.memberId);
    const view = await tx.savedView.findFirst({
      where: { id, ...this.visibleWhere(ctx.memberId, teams.all) },
    });
    if (!view) throw new AppError(ErrorCode.notFound);
    if (!this.canEdit(ctx, view, supervised)) throw new AppError(ErrorCode.forbidden);
    return view;
  }

  private async load(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    supervised: string[],
  ): Promise<SavedViewDto> {
    const view = await tx.savedView.findFirstOrThrow({
      where: { id },
      include: this.include(ctx.memberId),
    });
    return this.toDto(ctx, view, supervised);
  }

  private toDto(ctx: AccessContext, v: ViewRow, supervised: string[]): SavedViewDto {
    return {
      id: v.id,
      entityType: v.entityType as ViewEntity,
      name: v.name,
      visibility: v.visibility,
      team: v.team,
      owner: { id: v.owner.id, name: v.owner.displayName },
      config: v.config as unknown as SavedViewDto['config'],
      pinned: v.pins.length > 0,
      canEdit: this.canEdit(ctx, v, supervised),
      version: v.version,
    };
  }

  private async assertFree(
    tx: Tx,
    ownerId: string,
    entityType: string,
    name: string,
    exceptId?: string,
  ): Promise<void> {
    const taken = await tx.savedView.findFirst({
      where: { ownerId, entityType, name, id: { not: exceptId } },
    });
    if (taken) {
      throw new AppError(ErrorCode.conflict, undefined, [{ path: 'name', code: 'duplicated' }]);
    }
  }

  private record(tx: Tx, action: string, entityId: string, changes: Record<string, unknown>) {
    return this.audit.record(tx, {
      category: 'administration',
      action,
      entityType: 'saved_view',
      entityId,
      changes: changes as Prisma.InputJsonObject,
    });
  }
}
