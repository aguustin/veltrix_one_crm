import { z } from 'zod';
import { CustomerRefSchema } from './customers';
import { pageSchema } from './pagination';
import { RichTextSchema } from './rich-text';

// Catálogo comercial (docs/modelo-datos.md §3.7, docs/ux-ui.md §7.7). Sin impuestos (D42).

const Id = z.string().uuid();
const Version = z.number().int().positive();
const text = (max: number) => z.string().trim().max(max);
const optionalText = (max: number) =>
  text(max)
    .nullish()
    .transform((v) => (v === '' ? null : v));
const Currency = z.string().regex(/^[A-Z]{3}$/);
/** Fecha sin hora (AAAA-MM-DD). */
export const DaySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Day = DaySchema;
/** Precio unitario con hasta 4 decimales, como texto. */
export const UnitPriceSchema = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => /^\d{1,14}(\.\d{1,4})?$/.test(v), { params: { code: 'invalid_amount' } });
/** Cantidad positiva con hasta 4 decimales. */
export const QuantitySchema = UnitPriceSchema.refine((v) => Number(v) > 0, {
  params: { code: 'not_positive' },
});
/** Porcentaje 0–100 con hasta 2 decimales. */
export const PercentSchema = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => /^\d{1,3}(\.\d{1,2})?$/.test(v) && Number(v) <= 100, {
    params: { code: 'invalid_percent' },
  });
const Label = z.object({
  es: z.string().trim().min(1).max(120),
  en: z.string().trim().min(1).max(120).optional(),
});

export const ProductKind = z.enum(['product', 'service', 'bundle']);
export type ProductKind = z.infer<typeof ProductKind>;
export const ProductRecurrence = z.enum([
  'one_time',
  'monthly',
  'quarterly',
  'semiannual',
  'yearly',
]);
export type ProductRecurrence = z.infer<typeof ProductRecurrence>;
export const BundlePricing = z.enum(['sum_of_items', 'fixed']);
export type BundlePricing = z.infer<typeof BundlePricing>;
export const DiscountKind = z.enum(['percent', 'amount']);
export type DiscountKind = z.infer<typeof DiscountKind>;
export const DiscountScope = z.enum([
  'all',
  'product',
  'category',
  'price_list',
  'segment',
  'party',
]);
export type DiscountScope = z.infer<typeof DiscountScope>;

// ── Categorías ─────────────────────────────────────────────────
export const ProductCategorySchema = z.object({
  id: Id,
  name: Label,
  parentId: Id.nullable(),
  sort: z.number().int(),
  productCount: z.number().int(),
  version: Version,
});
export const CreateCategorySchema = z.object({ name: Label, parentId: Id.nullish() }).strict();
export const UpdateCategorySchema = z
  .object({
    name: Label.optional(),
    parentId: Id.nullish(),
    sort: z.number().int().optional(),
    version: Version,
  })
  .strict();

// ── Productos, servicios y paquetes ────────────────────────────
const BundleItemInput = z.object({ productId: Id, quantity: QuantitySchema }).strict();

const productFields = {
  code: optionalText(60),
  name: text(300).min(1),
  nameI18n: z
    .object({ en: text(300).min(1).optional() })
    .strict()
    .nullish(),
  description: RichTextSchema.nullish(),
  categoryId: Id.nullish(),
  unitId: Id.nullish(),
  recurrence: ProductRecurrence,
  defaultTermMonths: z.number().int().min(1).max(600).nullish(),
};

export const CreateProductSchema = z
  .object(productFields)
  .partial()
  .required({ name: true })
  .extend({
    kind: ProductKind,
    /** Sólo paquetes. */
    bundlePricing: BundlePricing.optional(),
    items: z.array(BundleItemInput).max(100).optional(),
  })
  .strict();

export const UpdateProductSchema = z
  .object(productFields)
  .partial()
  .extend({
    isActive: z.boolean().optional(),
    bundlePricing: BundlePricing.optional(),
    /** Reemplaza los componentes del paquete. */
    items: z.array(BundleItemInput).max(100).optional(),
    version: Version,
  })
  .strict();

export const ProductTab = z.enum(['items', 'bundles']);
export const ProductQuerySchema = z
  .object({
    tab: ProductTab.default('items'),
    q: text(200).optional(),
    kind: ProductKind.optional(),
    categoryId: Id.optional(),
    status: z.enum(['active', 'inactive', 'all']).default('active'),
    cursor: z.string().max(2000).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();

const CategoryRef = z.object({ id: Id, name: Label });
const PriceListRef = z.object({ id: Id, name: z.string(), currency: z.string() });
export const ProductRefSchema = z.object({
  id: Id,
  kind: ProductKind,
  code: z.string().nullable(),
  name: z.string(),
  isActive: z.boolean(),
});

export const ProductRowSchema = ProductRefSchema.extend({
  category: CategoryRef.nullable(),
  unitId: Id.nullable(),
  recurrence: ProductRecurrence,
  bundlePricing: BundlePricing.nullable(),
  /** Precio vigente hoy en la lista predeterminada de la moneda base. */
  defaultPrice: z.object({ unitPrice: z.string(), currency: z.string() }).nullable(),
  /** Monedas con algún precio vigente. */
  currencies: z.array(z.string()),
  itemCount: z.number().int(),
  updatedAt: z.string(),
  version: Version,
});
export const ProductPageSchema = pageSchema(ProductRowSchema);

export const ProductPriceSchema = z.object({
  id: Id,
  priceList: PriceListRef,
  unitPrice: z.string(),
  validFrom: z.string(),
  /** null: precio habitual. */
  validTo: z.string().nullable(),
});

export const ProductSchema = ProductRowSchema.extend({
  nameI18n: z.object({ en: z.string().optional() }).nullable(),
  description: RichTextSchema.nullable(),
  defaultTermMonths: z.number().int().nullable(),
  items: z.array(
    z.object({ id: Id, product: ProductRefSchema, quantity: z.string(), sort: z.number().int() }),
  ),
  prices: z.array(ProductPriceSchema),
  inBundles: z.array(ProductRefSchema),
  usage: z.object({
    openProposals: z.number().int(),
    recentProposals: z.array(
      z.object({
        id: Id,
        number: z.string(),
        title: z.string(),
        status: z.string(),
        updatedAt: z.string(),
      }),
    ),
  }),
  createdAt: z.string(),
  can: z.object({ edit: z.boolean(), delete: z.boolean() }),
});

// ── Precios ────────────────────────────────────────────────────
/** D33: sin `validTo`, el precio habitual (uno por lista); con `validTo`, un temporal. */
export const CreatePriceSchema = z
  .object({
    priceListId: Id,
    productId: Id,
    unitPrice: UnitPriceSchema,
    validFrom: Day,
    validTo: Day.nullish(),
  })
  .strict();
export const UpdatePriceSchema = z
  .object({
    unitPrice: UnitPriceSchema.optional(),
    validFrom: Day.optional(),
    validTo: Day.nullish(),
  })
  .strict();

// ── Listas de precios ──────────────────────────────────────────
const priceListFields = {
  name: text(200).min(1),
  currency: Currency,
  isDefault: z.boolean(),
  validFrom: Day.nullish(),
  validTo: Day.nullish(),
  isActive: z.boolean(),
};
export const CreatePriceListSchema = z
  .object(priceListFields)
  .partial()
  .required({ name: true, currency: true })
  .strict();
export const UpdatePriceListSchema = z
  .object(priceListFields)
  .omit({ currency: true })
  .partial()
  .extend({ version: Version })
  .strict();

/** Asignación a clientes y segmentos (reemplaza la actual). */
export const PriceListAssignmentsSchema = z
  .object({ partyIds: z.array(Id).max(500), segmentIds: z.array(Id).max(100) })
  .strict();

/**
 * Carga masiva: precios de la lista base (o de la misma lista) por un porcentaje. Entre monedas
 * distintas convierte con las tasas del día. Con `temporary`, crea precios temporales.
 */
export const BulkPriceChangeSchema = z
  .object({
    sourcePriceListId: Id,
    /** −90 a +1000 %, hasta 2 decimales. */
    percent: z
      .union([z.string(), z.number()])
      .transform((v) => String(v).trim())
      .refine((v) => /^-?\d{1,4}(\.\d{1,2})?$/.test(v) && Number(v) >= -90 && Number(v) <= 1000, {
        params: { code: 'invalid_percent' },
      }),
    productIds: z.array(Id).max(5000).optional(),
    validFrom: Day,
    temporary: z.object({ validTo: Day }).strict().optional(),
  })
  .strict();

export const PriceListSchema = z.object({
  id: Id,
  name: z.string(),
  currency: z.string(),
  isDefault: z.boolean(),
  validFrom: z.string().nullable(),
  validTo: z.string().nullable(),
  isActive: z.boolean(),
  parties: z.array(CustomerRefSchema),
  segmentIds: z.array(Id),
  productCount: z.number().int(),
  version: Version,
});

/** Editor de la lista: cada producto con su precio habitual y los temporales. */
export const PriceListItemSchema = z.object({
  product: ProductRefSchema,
  regular: z.object({ id: Id, unitPrice: z.string(), validFrom: z.string() }).nullable(),
  temporary: z.array(
    z.object({ id: Id, unitPrice: z.string(), validFrom: z.string(), validTo: z.string() }),
  ),
});

// ── Reglas de descuento ────────────────────────────────────────
const discountRuleFields = {
  name: text(200).min(1),
  scopeType: DiscountScope,
  scopeId: Id.nullable(),
  discountType: DiscountKind,
  value: UnitPriceSchema,
  maxWithoutApprovalPct: PercentSchema.nullable(),
  validFrom: Day.nullable(),
  validTo: Day.nullable(),
  priority: z.number().int().min(-1000).max(1000),
  isStackable: z.boolean(),
  isActive: z.boolean(),
};
export const CreateDiscountRuleSchema = z
  .object(discountRuleFields)
  .partial()
  .required({ name: true, scopeType: true, discountType: true, value: true })
  .strict();
export const UpdateDiscountRuleSchema = z
  .object(discountRuleFields)
  .partial()
  .extend({ version: Version })
  .strict();
export const DiscountRuleSchema = z.object({
  id: Id,
  name: z.string(),
  scopeType: DiscountScope,
  scopeId: Id.nullable(),
  /** Nombre del producto, categoría, lista, segmento o cliente. */
  scopeLabel: z.string().nullable(),
  discountType: DiscountKind,
  value: z.string(),
  maxWithoutApprovalPct: z.string().nullable(),
  validFrom: z.string().nullable(),
  validTo: z.string().nullable(),
  priority: z.number().int(),
  isStackable: z.boolean(),
  isActive: z.boolean(),
  version: Version,
});

export type ProductCategory = z.infer<typeof ProductCategorySchema>;
export type CreateCategory = z.infer<typeof CreateCategorySchema>;
export type UpdateCategory = z.infer<typeof UpdateCategorySchema>;
export type CreateProduct = z.infer<typeof CreateProductSchema>;
export type UpdateProduct = z.infer<typeof UpdateProductSchema>;
export type ProductQuery = z.infer<typeof ProductQuerySchema>;
export type ProductRef = z.infer<typeof ProductRefSchema>;
export type ProductRow = z.infer<typeof ProductRowSchema>;
export type ProductPage = z.infer<typeof ProductPageSchema>;
export type ProductDto = z.infer<typeof ProductSchema>;
export type ProductPriceDto = z.infer<typeof ProductPriceSchema>;
export type CreatePrice = z.infer<typeof CreatePriceSchema>;
export type UpdatePrice = z.infer<typeof UpdatePriceSchema>;
export type CreatePriceList = z.infer<typeof CreatePriceListSchema>;
export type UpdatePriceList = z.infer<typeof UpdatePriceListSchema>;
export type PriceListAssignments = z.infer<typeof PriceListAssignmentsSchema>;
export type BulkPriceChange = z.infer<typeof BulkPriceChangeSchema>;
export type PriceListDto = z.infer<typeof PriceListSchema>;
export type PriceListItem = z.infer<typeof PriceListItemSchema>;
export type CreateDiscountRule = z.infer<typeof CreateDiscountRuleSchema>;
export type UpdateDiscountRule = z.infer<typeof UpdateDiscountRuleSchema>;
export type DiscountRuleDto = z.infer<typeof DiscountRuleSchema>;
