import { Inject, Injectable } from '@nestjs/common';
import {
  DomainEventType,
  ErrorCode,
  type CreateCategory,
  type CreatePrice,
  type CreateProduct,
  type HistoryEntry,
  type ProductCategory,
  type ProductDto,
  type ProductPage,
  type ProductQuery,
  type ProductRef,
  type ProductRow,
  type UpdateCategory,
  type UpdatePrice,
  type UpdateProduct,
} from '@crm/contracts';
import { Prisma, type Product } from '@crm/db';
import { localDate, newId, normalizeText, type Clock } from '@crm/shared';
import { priceOn } from '@crm/shared/commerce';
import { CLOCK } from '../../core/clock/clock';
import { keyset } from '../../core/db/keyset';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { Outbox } from '../../core/outbox/outbox';
import { AccessService, type AccessContext } from '../access/access.service';
import { AuditService, diff } from '../audit/audit.service';
import { LookupsService } from '../customization/lookups.service';
import { invalid } from '../customers/party-writer';
import { dayOf, isoDay } from './pricing';

const OPEN_PROPOSAL = ['draft', 'pending_approval', 'approved', 'sent'] as const;
const conflict = (path: string, code: string) =>
  new AppError(ErrorCode.conflict, undefined, [{ path, code }]);
type Fields = Record<string, unknown>;

const productRef = (
  p: Pick<Product, 'id' | 'kind' | 'code' | 'name' | 'isActive'>,
): ProductRef => ({
  id: p.id,
  kind: p.kind,
  code: p.code,
  name: p.name,
  isActive: p.isActive,
});

/** Catálogo comercial: categorías, productos, servicios, paquetes y precios (E6). */
@Injectable()
export class CatalogService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    private readonly lookups: LookupsService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  // ── Categorías ───────────────────────────────────────────────
  categories(): Promise<{ items: ProductCategory[] }> {
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.productCategory.findMany({
        orderBy: [{ sort: 'asc' }, { id: 'asc' }],
        include: { _count: { select: { products: true } } },
      });
      return {
        items: rows.map((c) => ({
          id: c.id,
          name: c.name as ProductCategory['name'],
          parentId: c.parentId,
          sort: c.sort,
          productCount: c._count.products,
          version: c.version,
        })),
      };
    });
  }

  createCategory(input: CreateCategory): Promise<{ id: string }> {
    return this.tenantDb.run(async (tx) => {
      if (input.parentId) await this.assertCategory(tx, input.parentId, 'parentId');
      const sort = await tx.productCategory.count({ where: { parentId: input.parentId ?? null } });
      const id = newId();
      await tx.productCategory.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          name: input.name,
          parentId: input.parentId ?? null,
          sort,
        },
      });
      await this.record(tx, 'catalog.category_created', 'product_category', id, {
        name: input.name,
      });
      return { id };
    });
  }

  updateCategory(id: string, { version, ...input }: UpdateCategory): Promise<void> {
    return this.tenantDb.run(async (tx) => {
      const c = await tx.productCategory.findFirst({ where: { id } });
      if (!c) throw new AppError(ErrorCode.notFound);
      if (c.version !== version) throw new AppError(ErrorCode.versionConflict);
      if (input.parentId) {
        await this.assertCategory(tx, input.parentId, 'parentId');
        // Sin ciclos: el nuevo padre no puede ser la categoría ni una descendiente.
        const all = await tx.productCategory.findMany({ select: { id: true, parentId: true } });
        const parent = new Map(all.map((x) => [x.id, x.parentId]));
        for (let at: string | null | undefined = input.parentId; at; at = parent.get(at)) {
          if (at === id) throw invalid('parentId', 'cycle');
        }
      }
      await tx.productCategory.update({
        where: { id },
        data: {
          ...(input.name ? { name: input.name } : {}),
          ...(input.parentId !== undefined ? { parentId: input.parentId } : {}),
          ...(input.sort !== undefined ? { sort: input.sort } : {}),
          version: { increment: 1 },
        },
      });
      await this.record(tx, 'catalog.category_updated', 'product_category', id, input as Fields);
    });
  }

  /** Sólo vacías: sin subcategorías ni productos. */
  deleteCategory(id: string): Promise<void> {
    return this.tenantDb.run(async (tx) => {
      const c = await tx.productCategory.findFirst({
        where: { id },
        include: { _count: { select: { products: true, children: true } } },
      });
      if (!c) throw new AppError(ErrorCode.notFound);
      if (c._count.products > 0 || c._count.children > 0) throw conflict('id', 'in_use');
      await tx.discountRule.updateMany({
        where: { scopeType: 'category', scopeId: id },
        data: { isActive: false },
      });
      await tx.productCategory.delete({ where: { id } });
      await this.record(tx, 'catalog.category_deleted', 'product_category', id, { name: c.name });
    });
  }

  // ── Productos ────────────────────────────────────────────────
  query(query: ProductQuery): Promise<ProductPage> {
    return this.tenantDb.run(async (tx) => {
      const where: Prisma.ProductWhereInput = {
        AND: [
          query.tab === 'bundles' ? { kind: 'bundle' } : { kind: query.kind ?? { not: 'bundle' } },
          query.status === 'all' ? {} : { isActive: query.status === 'active' },
          query.categoryId
            ? { categoryId: { in: await this.descendants(tx, query.categoryId) } }
            : {},
          query.q
            ? {
                OR: [
                  { nameKey: { contains: normalizeText(query.q) } },
                  { code: { contains: query.q, mode: 'insensitive' } },
                ],
              }
            : {},
        ],
      };
      const page = keyset([{ field: 'nameKey', dir: 'asc' }], query.cursor, query.limit);
      const rows = await tx.product.findMany({
        where: page.where ? { AND: [where, page.where] } : where,
        orderBy: page.orderBy,
        take: page.take,
        include: { category: true, _count: { select: { items: true } } },
      });
      const result = page.page(rows);
      return { ...result, items: await this.rows(tx, result.items) };
    });
  }

  get(id: string): Promise<ProductDto> {
    const ctx = this.access.current();
    return this.tenantDb.run((tx) => this.detail(tx, ctx, id));
  }

  /** Historial del producto y de sus precios (auditoría). */
  history(id: string, cursor: string | undefined, limit: number) {
    const ctx = this.access.current();
    if (!this.access.has(ctx, 'audit.view')) throw new AppError(ErrorCode.forbidden);
    return this.tenantDb.run(async (tx) => {
      const exists = await tx.product.count({ where: { id } });
      if (exists === 0) throw new AppError(ErrorCode.notFound);
      const page = keyset([{ field: 'occurredAt', dir: 'desc', date: true }], cursor, limit);
      const rows = await tx.auditLog.findMany({
        where: {
          AND: [
            { entityType: 'product', entityId: id },
            (page.where ?? {}) as Prisma.AuditLogWhereInput,
          ],
        },
        orderBy: page.orderBy as Prisma.AuditLogOrderByWithRelationInput[],
        take: page.take,
      });
      const { items, nextCursor } = page.page(rows);
      const members = await this.lookups.memberRefs(
        tx,
        items.filter((r) => r.actorType === 'member').map((r) => r.actorId),
      );
      return {
        items: items.map((r): HistoryEntry => ({
          id: r.id,
          occurredAt: r.occurredAt.toISOString(),
          action: r.action,
          actorType: r.actorType,
          actor: members.get(r.actorId ?? '') ?? null,
          changes: (r.changes ?? {}) as Record<string, unknown>,
        })),
        nextCursor,
      };
    });
  }

  create(input: CreateProduct): Promise<ProductDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const isBundle = input.kind === 'bundle';
      if (!isBundle && (input.items?.length || input.bundlePricing))
        throw invalid('items', 'not_bundle');
      await this.assertRefs(tx, input);
      const id = newId();
      await tx.product.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          kind: input.kind,
          code: input.code ?? null,
          name: input.name,
          nameKey: normalizeText(input.name),
          nameI18n: input.nameI18n ?? Prisma.DbNull,
          description: (input.description as Prisma.InputJsonValue | undefined) ?? Prisma.DbNull,
          categoryId: input.categoryId ?? null,
          unitId: input.unitId ?? null,
          recurrence: input.recurrence ?? 'one_time',
          defaultTermMonths: input.defaultTermMonths ?? null,
          bundlePricing: isBundle ? (input.bundlePricing ?? 'sum_of_items') : null,
          createdBy: ctx.memberId,
          updatedBy: ctx.memberId,
        },
      });
      if (isBundle) await this.setItems(tx, id, input.items ?? []);
      await this.record(tx, 'catalog.product_created', 'product', id, {
        name: input.name,
        kind: input.kind,
      });
      return this.detail(tx, ctx, id);
    });
  }

  update(id: string, { version, items, ...input }: UpdateProduct): Promise<ProductDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const p = await this.load(tx, id, true);
      if (p.version !== version) throw new AppError(ErrorCode.versionConflict);
      if (p.kind !== 'bundle' && (items !== undefined || input.bundlePricing))
        throw invalid('items', 'not_bundle');
      await this.assertRefs(tx, input);
      // Un componente de paquetes activos no se desactiva sin quitarlo antes.
      if (input.isActive === false && p.isActive) {
        const bundles = await tx.bundleItem.count({
          where: { productId: id, bundle: { isActive: true } },
        });
        if (bundles > 0) throw conflict('isActive', 'in_active_bundle');
      }
      const data: Prisma.ProductUncheckedUpdateInput = {
        ...(input.code !== undefined ? { code: input.code } : {}),
        ...(input.name ? { name: input.name, nameKey: normalizeText(input.name) } : {}),
        ...(input.nameI18n !== undefined ? { nameI18n: input.nameI18n ?? Prisma.DbNull } : {}),
        ...(input.description !== undefined
          ? { description: (input.description as Prisma.InputJsonValue | null) ?? Prisma.DbNull }
          : {}),
        ...(input.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
        ...(input.unitId !== undefined ? { unitId: input.unitId } : {}),
        ...(input.recurrence ? { recurrence: input.recurrence } : {}),
        ...(input.defaultTermMonths !== undefined
          ? { defaultTermMonths: input.defaultTermMonths }
          : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.bundlePricing ? { bundlePricing: input.bundlePricing } : {}),
        updatedBy: ctx.memberId,
        version: { increment: 1 },
      };
      await tx.product.update({ where: { id }, data });
      if (items !== undefined) await this.setItems(tx, id, items);
      const changes = diff<Fields>(
        {
          name: p.name,
          code: p.code,
          isActive: p.isActive,
          categoryId: p.categoryId,
          recurrence: p.recurrence,
        },
        {
          name: input.name ?? p.name,
          code: input.code === undefined ? p.code : input.code,
          isActive: input.isActive ?? p.isActive,
          categoryId: input.categoryId === undefined ? p.categoryId : input.categoryId,
          recurrence: input.recurrence ?? p.recurrence,
        },
      );
      await this.audit.record(tx, {
        category: 'data',
        action:
          input.isActive === false && p.isActive
            ? 'catalog.product_deactivated'
            : 'catalog.product_updated',
        entityType: 'product',
        entityId: id,
        changes: {
          ...changes,
          ...(items !== undefined ? { items: items.length } : {}),
        } as Prisma.InputJsonObject,
      });
      return this.detail(tx, ctx, id);
    });
  }

  /** Sólo si nunca se usó: lo usado se desactiva (docs/ux-ui.md §7.7). */
  delete(id: string): Promise<void> {
    return this.tenantDb.run(async (tx) => {
      const p = await this.load(tx, id, true);
      const [lines, bundles] = await Promise.all([
        tx.proposalLine.count({ where: { productId: id } }),
        tx.bundleItem.count({ where: { productId: id } }),
      ]);
      if (lines > 0 || bundles > 0) throw conflict('id', 'in_use');
      await tx.discountRule.updateMany({
        where: { scopeType: 'product', scopeId: id },
        data: { isActive: false },
      });
      await tx.product.delete({ where: { id } });
      await this.record(tx, 'catalog.product_deleted', 'product', id, { name: p.name });
    });
  }

  // ── Precios (D33) ────────────────────────────────────────────
  createPrice(input: CreatePrice): Promise<ProductDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const p = await this.load(tx, input.productId, true);
      const list = await tx.priceList.findFirst({ where: { id: input.priceListId } });
      if (!list) throw invalid('priceListId', 'not_found');
      await this.assertPrice(
        tx,
        p,
        input.priceListId,
        input.validFrom,
        input.validTo ?? null,
        null,
      );
      const id = newId();
      await tx.productPrice.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          priceListId: input.priceListId,
          productId: p.id,
          unitPrice: new Prisma.Decimal(input.unitPrice),
          validFrom: dayOf(input.validFrom),
          validTo: input.validTo ? dayOf(input.validTo) : null,
        },
      });
      await this.record(tx, 'catalog.price_created', 'product', p.id, {
        priceList: list.name,
        unitPrice: input.unitPrice,
        validFrom: input.validFrom,
        validTo: input.validTo ?? null,
      });
      return this.detail(tx, ctx, p.id);
    });
  }

  updatePrice(priceId: string, input: UpdatePrice): Promise<ProductDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const price = await tx.productPrice.findFirst({ where: { id: priceId } });
      if (!price) throw new AppError(ErrorCode.notFound);
      const p = await this.load(tx, price.productId, true);
      const validFrom = input.validFrom ?? (isoDay(price.validFrom) as string);
      const validTo = input.validTo === undefined ? isoDay(price.validTo) : input.validTo;
      await this.assertPrice(tx, p, price.priceListId, validFrom, validTo, priceId);
      await tx.productPrice.update({
        where: { id: priceId },
        data: {
          ...(input.unitPrice !== undefined
            ? { unitPrice: new Prisma.Decimal(input.unitPrice) }
            : {}),
          validFrom: dayOf(validFrom),
          validTo: validTo ? dayOf(validTo) : null,
        },
      });
      await this.audit.record(tx, {
        category: 'data',
        action: 'catalog.price_updated',
        entityType: 'product',
        entityId: p.id,
        changes: diff<Fields>(
          {
            unitPrice: price.unitPrice.toFixed(4),
            validFrom: isoDay(price.validFrom),
            validTo: isoDay(price.validTo),
          },
          { unitPrice: input.unitPrice ?? price.unitPrice.toFixed(4), validFrom, validTo },
        ) as Prisma.InputJsonObject,
        context: { priceListId: price.priceListId },
      });
      return this.detail(tx, ctx, p.id);
    });
  }

  deletePrice(priceId: string): Promise<ProductDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const price = await tx.productPrice.findFirst({ where: { id: priceId } });
      if (!price) throw new AppError(ErrorCode.notFound);
      await tx.productPrice.delete({ where: { id: priceId } });
      await this.record(tx, 'catalog.price_deleted', 'product', price.productId, {
        priceListId: price.priceListId,
        unitPrice: price.unitPrice.toFixed(4),
      });
      return this.detail(tx, ctx, price.productId);
    });
  }

  // ── Compartido ───────────────────────────────────────────────
  async today(tx: Tx): Promise<string> {
    const { timezone } = await tx.orgSettings.findFirstOrThrow({ select: { timezone: true } });
    return localDate(this.clock.now(), timezone);
  }

  /** D33: un habitual por lista y temporales sin superposición. */
  async assertPrice(
    tx: Tx,
    p: Product,
    priceListId: string,
    validFrom: string,
    validTo: string | null,
    exceptId: string | null,
  ): Promise<void> {
    if (p.kind === 'bundle' && p.bundlePricing === 'sum_of_items') {
      throw invalid('productId', 'bundle_sum_of_items');
    }
    if (validTo !== null && validTo < validFrom) throw invalid('validTo', 'before_start');
    const others = await tx.productPrice.findMany({
      where: { priceListId, productId: p.id, ...(exceptId ? { id: { not: exceptId } } : {}) },
    });
    if (validTo === null) {
      if (others.some((o) => o.validTo === null)) throw conflict('validTo', 'regular_exists');
      return;
    }
    const overlaps = others.some(
      (o) =>
        o.validTo !== null &&
        (isoDay(o.validFrom) as string) <= validTo &&
        validFrom <= (isoDay(o.validTo) as string),
    );
    if (overlaps) throw conflict('validFrom', 'overlap');
  }

  private async detail(tx: Tx, ctx: AccessContext, id: string): Promise<ProductDto> {
    const p = await tx.product.findFirst({
      where: { id },
      include: {
        category: true,
        _count: { select: { items: true } },
        items: { orderBy: [{ sort: 'asc' }, { id: 'asc' }], include: { product: true } },
        prices: { include: { priceList: true }, orderBy: [{ validFrom: 'asc' }] },
        inBundles: { include: { bundle: true } },
      },
    });
    if (!p) throw new AppError(ErrorCode.notFound);
    const [row] = await this.rows(tx, [p]);
    const openProposals = await tx.proposal.count({
      where: {
        deletedAt: null,
        status: { in: [...OPEN_PROPOSAL] },
        versions: { some: { lines: { some: { productId: id } } } },
      },
    });
    const recent = await tx.proposal.findMany({
      where: {
        AND: [
          this.access.predicate(ctx, 'proposals.view') as Prisma.ProposalWhereInput,
          { deletedAt: null, versions: { some: { lines: { some: { productId: id } } } } },
        ],
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      take: 10,
    });
    return {
      ...(row as ProductRow),
      nameI18n: (p.nameI18n as { en?: string } | null) ?? null,
      description: (p.description as ProductDto['description']) ?? null,
      defaultTermMonths: p.defaultTermMonths,
      items: p.items.map((i) => ({
        id: i.id,
        product: productRef(i.product),
        quantity: i.quantity.toFixed(4),
        sort: i.sort,
      })),
      prices: p.prices
        .sort(
          (a, b) =>
            a.priceList.name.localeCompare(b.priceList.name) ||
            a.validFrom.getTime() - b.validFrom.getTime(),
        )
        .map((pr) => ({
          id: pr.id,
          priceList: {
            id: pr.priceList.id,
            name: pr.priceList.name,
            currency: pr.priceList.currency,
          },
          unitPrice: pr.unitPrice.toFixed(4),
          validFrom: isoDay(pr.validFrom) as string,
          validTo: isoDay(pr.validTo),
        })),
      inBundles: p.inBundles.map((b) => productRef(b.bundle)),
      usage: {
        openProposals,
        recentProposals: recent.map((r) => ({
          id: r.id,
          number: r.number,
          title: r.title,
          status: r.status,
          updatedAt: r.updatedAt.toISOString(),
        })),
      },
      createdAt: p.createdAt.toISOString(),
      can: {
        edit: this.access.has(ctx, 'catalog.edit'),
        delete: this.access.has(ctx, 'catalog.delete'),
      },
    };
  }

  /** Precio de hoy en la lista predeterminada de la moneda base y monedas con precio vigente. */
  private async rows(
    tx: Tx,
    products: (Product & {
      category: { id: string; name: Prisma.JsonValue } | null;
      _count: { items: number };
    })[],
  ): Promise<ProductRow[]> {
    const ids = products.map((p) => p.id);
    const [settings, prices, day] = await Promise.all([
      tx.orgSettings.findFirstOrThrow({ select: { baseCurrency: true } }),
      ids.length
        ? tx.productPrice.findMany({
            where: { productId: { in: ids } },
            include: { priceList: true },
          })
        : Promise.resolve([]),
      this.today(tx),
    ]);
    return products.map((p) => {
      const mine = prices.filter((x) => x.productId === p.id && x.priceList.isActive);
      const byList = new Map<string, typeof mine>();
      for (const x of mine) byList.set(x.priceListId, [...(byList.get(x.priceListId) ?? []), x]);
      let defaultPrice: ProductRow['defaultPrice'] = null;
      const currencies = new Set<string>();
      for (const list of byList.values()) {
        const pl = (list[0] as (typeof mine)[number]).priceList;
        const current = priceOn(
          list.map((x) => ({
            unitPrice: x.unitPrice.toFixed(4),
            validFrom: isoDay(x.validFrom) as string,
            validTo: isoDay(x.validTo),
          })),
          day,
        );
        if (!current) continue;
        currencies.add(pl.currency);
        if (pl.isDefault && pl.currency === settings.baseCurrency) {
          defaultPrice = { unitPrice: current.unitPrice, currency: pl.currency };
        }
      }
      return {
        ...productRef(p),
        category: p.category
          ? { id: p.category.id, name: p.category.name as { es: string; en?: string } }
          : null,
        unitId: p.unitId,
        recurrence: p.recurrence,
        bundlePricing: p.bundlePricing,
        defaultPrice,
        currencies: [...currencies].sort(),
        itemCount: p._count.items,
        updatedAt: p.updatedAt.toISOString(),
        version: p.version,
      };
    });
  }

  private async load(tx: Tx, id: string, lock = false): Promise<Product> {
    if (lock) await tx.$queryRaw`SELECT id FROM product WHERE id = ${id}::uuid FOR UPDATE`;
    const p = await tx.product.findFirst({ where: { id } });
    if (!p) throw new AppError(ErrorCode.notFound);
    return p;
  }

  /** Sin paquetes anidados ni componentes repetidos. */
  private async setItems(
    tx: Tx,
    bundleId: string,
    items: { productId: string; quantity: string }[],
  ): Promise<void> {
    const ids = items.map((i) => i.productId);
    if (new Set(ids).size !== ids.length) throw invalid('items', 'duplicate');
    if (ids.includes(bundleId)) throw invalid('items', 'self');
    const found = await tx.product.findMany({
      where: { id: { in: ids } },
      select: { id: true, kind: true },
    });
    if (found.length !== ids.length) throw invalid('items', 'not_found');
    if (found.some((f) => f.kind === 'bundle')) throw invalid('items', 'nested_bundle');
    await tx.bundleItem.deleteMany({ where: { bundleId } });
    await tx.bundleItem.createMany({
      data: items.map((i, sort) => ({
        id: newId(),
        organizationId: currentOrganizationId(),
        bundleId,
        productId: i.productId,
        quantity: new Prisma.Decimal(i.quantity),
        sort,
      })),
    });
  }

  private async assertRefs(
    tx: Tx,
    input: { categoryId?: string | null; unitId?: string | null; code?: string | null },
  ) {
    if (input.categoryId) await this.assertCategory(tx, input.categoryId, 'categoryId');
    if (input.unitId) {
      const unit = await tx.listValue.count({
        where: { id: input.unitId, listKey: 'unit', isActive: true },
      });
      if (unit === 0) throw invalid('unitId', 'not_found');
    }
  }

  private async assertCategory(tx: Tx, id: string, path: string): Promise<void> {
    if ((await tx.productCategory.count({ where: { id } })) === 0) throw invalid(path, 'not_found');
  }

  private async descendants(tx: Tx, id: string): Promise<string[]> {
    const all = await tx.productCategory.findMany({ select: { id: true, parentId: true } });
    const out = [id];
    for (let i = 0; i < out.length; i++) {
      for (const c of all) if (c.parentId === out[i] && !out.includes(c.id)) out.push(c.id);
    }
    return out;
  }

  private async record(
    tx: Tx,
    action: string,
    entityType: string,
    entityId: string,
    context: Fields,
  ) {
    await this.audit.record(tx, {
      category: 'data',
      action,
      entityType,
      entityId,
      context: context as Prisma.InputJsonObject,
    });
    await this.outbox.record(tx, {
      eventType: DomainEventType.catalogChanged,
      entityType,
      entityId,
      payload: { action },
    });
  }
}
