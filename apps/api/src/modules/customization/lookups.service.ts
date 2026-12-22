import { Injectable } from '@nestjs/common';
import {
  ErrorCode,
  LIST_KEYS,
  type ListKey,
  type ListValueDto,
  type Lookups,
  type MemberRef,
} from '@crm/contracts';
import type { Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { AccessService } from '../access/access.service';
import { CustomFieldsService } from './custom-fields.service';
import { toTag } from './tags.service';
import { toStatusDto } from '../leads/lead-status-defaults';
import { loadPipelines } from '../sales/pipeline-defaults';

const MEMBER_SELECT = { id: true, displayName: true, avatarUrl: true, status: true } as const;

const toMemberRef = (m: {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  status: string;
}): MemberRef => ({
  id: m.id,
  name: m.displayName,
  avatarUrl: m.avatarUrl,
  isActive: m.status === 'active',
});

/** Datos de referencia para formularios y listados, y directorio de usuarios. */
@Injectable()
export class LookupsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly fields: CustomFieldsService,
  ) {}

  lookups(): Promise<Lookups> {
    const ctx = this.access.current();
    if (!ctx.role) throw new AppError(ErrorCode.roleRequired);
    const seesSensitive = this.access.has(ctx, 'fields.sensitive.view');
    return this.tenantDb.run(async (tx) => {
      const values = await tx.listValue.findMany({ orderBy: [{ sort: 'asc' }, { id: 'asc' }] });
      const lists = Object.fromEntries(LIST_KEYS.map((k) => [k, [] as ListValueDto[]])) as Record<
        ListKey,
        ListValueDto[]
      >;
      for (const v of values) {
        lists[v.listKey as ListKey]?.push({
          id: v.id,
          key: v.key,
          label: v.label as ListValueDto['label'],
          color: v.color as ListValueDto['color'],
          isActive: v.isActive,
          isSystem: v.isSystem,
          sort: v.sort,
          version: v.version,
        });
      }
      const [teams, tags, customFields, settings, currencies] = [
        await tx.team.findMany({
          select: { id: true, name: true, isActive: true },
          orderBy: { name: 'asc' },
        }),
        await tx.tag.findMany({ orderBy: { name: 'asc' } }),
        await this.fields.definitions(tx),
        await tx.orgSettings.findFirstOrThrow({
          select: { baseCurrency: true, defaultReminderMinutes: true },
        }),
        await tx.currencySetting.findMany({ where: { isEnabled: true } }),
      ];
      const leadStatuses = await tx.leadStatus.findMany({
        orderBy: [{ sort: 'asc' }, { id: 'asc' }],
      });
      return {
        lists,
        teams,
        tags: tags.map(toTag),
        customFields: customFields.filter((f) => !f.archived && (seesSensitive || !f.isSensitive)),
        currencies: [settings.baseCurrency, ...currencies.map((c) => c.currency)].filter(
          (c): c is string => c !== null,
        ),
        defaultReminderMinutes: settings.defaultReminderMinutes,
        leadStatuses: leadStatuses.map(toStatusDto),
        pipelines: await loadPipelines(tx),
      };
    });
  }

  /** Directorio para elegir responsables: sólo nombre y foto. */
  members(q: string | undefined): Promise<{ items: MemberRef[] }> {
    if (!this.access.current().role) throw new AppError(ErrorCode.roleRequired);
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.member.findMany({
        where: {
          status: 'active',
          ...(q ? { displayName: { contains: q, mode: 'insensitive' as const } } : {}),
        },
        select: MEMBER_SELECT,
        orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
        take: 50,
      });
      return { items: rows.map(toMemberRef) };
    });
  }

  /** Referencias a usuarios por id, también los desactivados. */
  async memberRefs(
    tx: Tx,
    ids: Iterable<string | null | undefined>,
  ): Promise<Map<string, MemberRef>> {
    const wanted = [...new Set([...ids].filter((id): id is string => Boolean(id)))];
    if (wanted.length === 0) return new Map();
    const rows = await tx.member.findMany({
      where: { id: { in: wanted } },
      select: MEMBER_SELECT,
    });
    return new Map(rows.map((m) => [m.id, toMemberRef(m)]));
  }
}
