import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  BulkPriceChangeSchema,
  PageQuerySchema,
  type PageQuery,
  CreateCategorySchema,
  CreateDiscountRuleSchema,
  CreatePriceListSchema,
  CreatePriceSchema,
  CreateProductSchema,
  PriceListAssignmentsSchema,
  ProductQuerySchema,
  UpdateCategorySchema,
  UpdateDiscountRuleSchema,
  UpdatePriceListSchema,
  UpdatePriceSchema,
  UpdateProductSchema,
  type BulkPriceChange,
  type CreateCategory,
  type CreateDiscountRule,
  type CreatePrice,
  type CreatePriceList,
  type CreateProduct,
  type PriceListAssignments,
  type ProductQuery,
  type UpdateCategory,
  type UpdateDiscountRule,
  type UpdatePrice,
  type UpdatePriceList,
  type UpdateProduct,
} from '@crm/contracts';
import { z } from 'zod';
import { RequirePermission } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { CatalogService } from './catalog.service';
import { PriceListsService } from './price-lists.service';

const Id = new ZodPipe(z.string().uuid());

/** Catálogo comercial (M06). Las rutas fijas van antes que las de `:id`. */
@Controller('catalog')
export class CatalogController {
  constructor(
    private readonly catalog: CatalogService,
    private readonly lists: PriceListsService,
  ) {}

  // ── Categorías ───────────────────────────────────────────────
  @Get('categories')
  @RequirePermission('catalog.view')
  categories() {
    return this.catalog.categories();
  }

  @Post('categories')
  @RequirePermission('catalog.create')
  createCategory(@Body(new ZodPipe(CreateCategorySchema)) body: CreateCategory) {
    return this.catalog.createCategory(body);
  }

  @Patch('categories/:id')
  @RequirePermission('catalog.edit')
  updateCategory(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(UpdateCategorySchema)) body: UpdateCategory,
  ) {
    return this.catalog.updateCategory(id, body);
  }

  @Delete('categories/:id')
  @HttpCode(204)
  @RequirePermission('catalog.delete')
  deleteCategory(@Param('id', Id) id: string) {
    return this.catalog.deleteCategory(id);
  }

  // ── Listas de precios ────────────────────────────────────────
  @Get('price-lists')
  @RequirePermission('catalog.view')
  priceLists() {
    return this.lists.list();
  }

  @Post('price-lists')
  @RequirePermission('catalog.create')
  createPriceList(@Body(new ZodPipe(CreatePriceListSchema)) body: CreatePriceList) {
    return this.lists.create(body);
  }

  @Get('price-lists/:id/items')
  @RequirePermission('catalog.view')
  priceListItems(@Param('id', Id) id: string) {
    return this.lists.items(id);
  }

  @Put('price-lists/:id/assignments')
  @RequirePermission('catalog.edit')
  assign(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(PriceListAssignmentsSchema)) body: PriceListAssignments,
  ) {
    return this.lists.assign(id, body);
  }

  @Post('price-lists/:id/bulk')
  @HttpCode(200)
  @RequirePermission('catalog.edit')
  bulk(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(BulkPriceChangeSchema)) body: BulkPriceChange,
  ) {
    return this.lists.bulk(id, body);
  }

  @Patch('price-lists/:id')
  @RequirePermission('catalog.edit')
  updatePriceList(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(UpdatePriceListSchema)) body: UpdatePriceList,
  ) {
    return this.lists.update(id, body);
  }

  @Delete('price-lists/:id')
  @HttpCode(204)
  @RequirePermission('catalog.delete')
  deletePriceList(@Param('id', Id) id: string) {
    return this.lists.delete(id);
  }

  // ── Reglas de descuento ──────────────────────────────────────
  @Get('discount-rules')
  @RequirePermission('catalog.view')
  rules() {
    return this.lists.rules();
  }

  @Post('discount-rules')
  @RequirePermission('catalog.create')
  createRule(@Body(new ZodPipe(CreateDiscountRuleSchema)) body: CreateDiscountRule) {
    return this.lists.createRule(body);
  }

  @Patch('discount-rules/:id')
  @RequirePermission('catalog.edit')
  updateRule(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(UpdateDiscountRuleSchema)) body: UpdateDiscountRule,
  ) {
    return this.lists.updateRule(id, body);
  }

  @Delete('discount-rules/:id')
  @HttpCode(204)
  @RequirePermission('catalog.delete')
  deleteRule(@Param('id', Id) id: string) {
    return this.lists.deleteRule(id);
  }

  // ── Precios ──────────────────────────────────────────────────
  @Post('prices')
  @RequirePermission('catalog.edit')
  createPrice(@Body(new ZodPipe(CreatePriceSchema)) body: CreatePrice) {
    return this.catalog.createPrice(body);
  }

  @Patch('prices/:id')
  @RequirePermission('catalog.edit')
  updatePrice(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(UpdatePriceSchema)) body: UpdatePrice,
  ) {
    return this.catalog.updatePrice(id, body);
  }

  @Delete('prices/:id')
  @RequirePermission('catalog.edit')
  deletePrice(@Param('id', Id) id: string) {
    return this.catalog.deletePrice(id);
  }

  // ── Productos ────────────────────────────────────────────────
  @Get('products')
  @RequirePermission('catalog.view')
  products(@Query(new ZodPipe(ProductQuerySchema)) query: ProductQuery) {
    return this.catalog.query(query);
  }

  @Post('products')
  @RequirePermission('catalog.create')
  create(@Body(new ZodPipe(CreateProductSchema)) body: CreateProduct) {
    return this.catalog.create(body);
  }

  @Get('products/:id')
  @RequirePermission('catalog.view')
  get(@Param('id', Id) id: string) {
    return this.catalog.get(id);
  }

  @Get('products/:id/history')
  @RequirePermission('audit.view')
  history(@Param('id', Id) id: string, @Query(new ZodPipe(PageQuerySchema)) query: PageQuery) {
    return this.catalog.history(id, query.cursor, query.limit);
  }

  @Patch('products/:id')
  @RequirePermission('catalog.edit')
  update(@Param('id', Id) id: string, @Body(new ZodPipe(UpdateProductSchema)) body: UpdateProduct) {
    return this.catalog.update(id, body);
  }

  @Delete('products/:id')
  @HttpCode(204)
  @RequirePermission('catalog.delete')
  delete(@Param('id', Id) id: string) {
    return this.catalog.delete(id);
  }
}
