import { Injectable } from '@nestjs/common';
import { ErrorCode, type PermissionKey, type SearchResult } from '@crm/contracts';
import { normalizeText, searchWords } from '@crm/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { AccessService, type AccessContext } from '../access/access.service';

export interface SearchDoc {
  entityType: string;
  entityId: string;
  title: string;
  subtitle: string | null;
  /** Texto buscable sin normalizar. Nunca debe incluir campos sensibles. */
  text: string[];
  ownerId: string | null;
  teamId: string | null;
  updatedAt: Date;
}

/** Lo registra cada módulo con registros buscables. */
export interface SearchProvider {
  entityType: string;
  permission: PermissionKey;
  /** Convierte ids en resultados, en el mismo orden y sólo los que el miembro puede ver ahora. */
  hydrate(tx: Tx, ctx: AccessContext, ids: string[]): Promise<SearchResult[]>;
}

/** Índice de búsqueda global sobre PostgreSQL (docs/arquitectura.md §16). */
@Injectable()
export class SearchService {
  private readonly providers: SearchProvider[] = [];

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
  ) {}

  register(provider: SearchProvider): void {
    this.providers.push(provider);
  }

  async search(q: string, perType = 8): Promise<{ items: SearchResult[] }> {
    const ctx = this.access.current();
    if (!ctx.role) throw new AppError(ErrorCode.roleRequired);
    return this.tenantDb.run(async (tx) => {
      const items: SearchResult[] = [];
      for (const provider of this.providers) {
        const ids = await this.ids(tx, ctx, provider.entityType, provider.permission, q, perType);
        if (ids.length > 0) items.push(...(await provider.hydrate(tx, ctx, ids)));
      }
      return { items };
    });
  }

  /** Ids que coinciden, por relevancia y dentro del alcance del permiso. */
  async ids(
    tx: Tx,
    ctx: AccessContext,
    entityType: string,
    permission: PermissionKey,
    q: string,
    limit: number,
  ): Promise<string[]> {
    const { scope } = ctx.permissions[permission];
    const words = searchWords(q);
    if (scope === 'none' || words.length === 0) return [];
    const owners = [ctx.memberId, ...(scope === 'team' ? ctx.supervisedMemberIds : [])];
    const teams = scope === 'team' ? [...ctx.teamIds] : [];
    const rows = await tx.$queryRaw<{ entity_id: string }[]>`
      SELECT entity_id FROM app_search(
        ${entityType}, ${words}::text[], ${ctx.memberId}::uuid, ${scope === 'org'},
        ${owners}::uuid[], ${teams}::uuid[], ${[...ctx.teamIds]}::uuid[], ${limit}::int)`;
    return rows.map((r) => r.entity_id);
  }

  async index(tx: Tx, doc: SearchDoc): Promise<void> {
    const organizationId = currentOrganizationId();
    const data = {
      title: doc.title.slice(0, 300),
      subtitle: doc.subtitle?.slice(0, 400) ?? null,
      titleKey: normalizeText(doc.title).slice(0, 300),
      text: normalizeText([doc.title, ...doc.text].join(' ')),
      ownerId: doc.ownerId,
      teamId: doc.teamId,
      updatedAt: doc.updatedAt,
    };
    const { entityType, entityId } = doc;
    await tx.searchDocument.upsert({
      where: {
        organizationId_entityType_entityId: { organizationId, entityType, entityId },
      },
      create: { organizationId, entityType, entityId, ...data },
      update: data,
    });
  }

  async remove(tx: Tx, entityType: string, entityIds: string[]): Promise<void> {
    await tx.searchDocument.deleteMany({ where: { entityType, entityId: { in: entityIds } } });
  }
}
