import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import {
  BulkCustomersSchema,
  CheckDuplicatesSchema,
  CreateCustomerSchema,
  CreateShareSchema,
  CustomerGroupQuerySchema,
  CustomerQuerySchema,
  LinkCustomerSchema,
  MergeCustomersSchema,
  PageQuerySchema,
  TransferCustomerSchema,
  UpdateCustomerSchema,
  UpdateRelationshipSchema,
  type BulkCustomers,
  type CheckDuplicates,
  type CreateCustomer,
  type CreateShare,
  type CustomerGroupQuery,
  type CustomerQuery,
  type LinkCustomer,
  type MergeCustomers,
  type PageQuery,
  type TransferCustomer,
  type UpdateCustomer,
  type UpdateRelationship,
} from '@crm/contracts';
import { z } from 'zod';
import { RequirePermission, ReadOnlyAction } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { CustomersJobs } from './customers.jobs';
import { CustomersService } from './customers.service';
import { DuplicatesService } from './duplicates.service';
import { MergeService } from './merge.service';
import { RelationsService } from './relations.service';

const Id = new ZodPipe(z.string().uuid());

/** Las rutas fijas van antes que las de `:id`. */
@Controller('customers')
export class CustomersController {
  constructor(
    private readonly customers: CustomersService,
    private readonly relations: RelationsService,
    private readonly duplicates: DuplicatesService,
    private readonly merges: MergeService,
    private readonly jobs: CustomersJobs,
  ) {}

  @Post('query')
  @ReadOnlyAction()
  @HttpCode(200)
  @RequirePermission('customers.view')
  query(@Body(new ZodPipe(CustomerQuerySchema)) body: CustomerQuery) {
    return this.customers.query(body);
  }

  /** Agrupación de la tabla (E8). */
  @Post('groups')
  @HttpCode(200)
  @RequirePermission('customers.view')
  groups(@Body(new ZodPipe(CustomerGroupQuerySchema)) body: CustomerGroupQuery) {
    return this.customers.groups(body);
  }

  @Post()
  @RequirePermission('customers.create')
  create(@Body(new ZodPipe(CreateCustomerSchema)) body: CreateCustomer) {
    return this.customers.create(body);
  }

  /** Cada acción comprueba su permiso registro por registro. */
  @Post('bulk')
  @HttpCode(200)
  @RequirePermission('customers.edit', 'customers.assign', 'customers.delete')
  bulk(@Body(new ZodPipe(BulkCustomersSchema)) body: BulkCustomers) {
    return this.customers.bulk(body);
  }

  @Get('trash')
  @RequirePermission('customers.delete')
  trash() {
    return this.jobs.trash();
  }

  @Delete('trash/:id')
  @HttpCode(204)
  @RequirePermission('customers.delete')
  purge(@Param('id', Id) id: string) {
    return this.jobs.purgeOne(id);
  }

  // ── Duplicados y fusión ──────────────────────────────────────
  @Post('duplicates/check')
  @HttpCode(200)
  @RequirePermission('customers.create', 'customers.edit')
  check(@Body(new ZodPipe(CheckDuplicatesSchema)) body: CheckDuplicates) {
    return this.duplicates.check(body);
  }

  @Get('duplicates')
  @RequirePermission('customers.merge')
  listDuplicates() {
    return this.duplicates.list();
  }

  @Post('duplicates/:id/dismiss')
  @HttpCode(204)
  @RequirePermission('customers.merge')
  dismiss(@Param('id', Id) id: string) {
    return this.duplicates.dismiss(id);
  }

  @Post('merge')
  @HttpCode(200)
  @RequirePermission('customers.merge')
  merge(@Body(new ZodPipe(MergeCustomersSchema)) body: MergeCustomers) {
    return this.merges.merge(body);
  }

  @Get('merges')
  @RequirePermission('customers.merge')
  listMerges() {
    return this.merges.list();
  }

  @Post('merges/:id/undo')
  @HttpCode(204)
  @RequirePermission('customers.merge')
  undoMerge(@Param('id', Id) id: string) {
    return this.merges.undo(id);
  }

  // ── Registro ─────────────────────────────────────────────────
  @Get(':id')
  @RequirePermission('customers.view')
  get(@Param('id', Id) id: string) {
    return this.customers.get(id);
  }

  @Patch(':id')
  @RequirePermission('customers.edit')
  update(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(UpdateCustomerSchema)) body: UpdateCustomer,
  ) {
    return this.customers.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('customers.delete')
  delete(@Param('id', Id) id: string) {
    return this.customers.delete(id);
  }

  @Post(':id/restore')
  @HttpCode(204)
  @RequirePermission('customers.delete')
  restore(@Param('id', Id) id: string) {
    return this.customers.restore(id);
  }

  @Post(':id/transfer')
  @HttpCode(204)
  @RequirePermission('customers.assign')
  transfer(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(TransferCustomerSchema)) body: TransferCustomer,
  ) {
    return this.customers.transfer(id, body);
  }

  @Get(':id/history')
  @RequirePermission('audit.view')
  history(@Param('id', Id) id: string, @Query(new ZodPipe(PageQuerySchema)) query: PageQuery) {
    return this.customers.history(id, query.cursor, query.limit);
  }

  // ── Vínculos y estructura ────────────────────────────────────
  @Get(':id/relationships')
  @RequirePermission('customers.view')
  relationships(@Param('id', Id) id: string) {
    return this.relations.list(id);
  }

  @Post(':id/relationships')
  @RequirePermission('customers.edit')
  link(@Param('id', Id) id: string, @Body(new ZodPipe(LinkCustomerSchema)) body: LinkCustomer) {
    return this.relations.add(id, body);
  }

  @Patch(':id/relationships/:relationshipId')
  @RequirePermission('customers.edit')
  updateLink(
    @Param('id', Id) id: string,
    @Param('relationshipId', Id) relationshipId: string,
    @Body(new ZodPipe(UpdateRelationshipSchema)) body: UpdateRelationship,
  ) {
    return this.relations.update(id, relationshipId, body);
  }

  @Delete(':id/relationships/:relationshipId')
  @HttpCode(204)
  @RequirePermission('customers.edit')
  unlink(@Param('id', Id) id: string, @Param('relationshipId', Id) relationshipId: string) {
    return this.relations.remove(id, relationshipId);
  }

  @Get(':id/structure')
  @RequirePermission('customers.view')
  structure(@Param('id', Id) id: string) {
    return this.relations.structure(id);
  }

  // ── Compartidos ──────────────────────────────────────────────
  @Get(':id/shares')
  @RequirePermission('customers.view')
  shares(@Param('id', Id) id: string) {
    return this.relations.shares(id);
  }

  /** El servicio exige poder asignar el registro o ser su responsable. */
  @Post(':id/shares')
  @RequirePermission('customers.edit', 'customers.assign')
  share(@Param('id', Id) id: string, @Body(new ZodPipe(CreateShareSchema)) body: CreateShare) {
    return this.relations.share(id, body);
  }

  @Delete(':id/shares/:shareId')
  @HttpCode(204)
  @RequirePermission('customers.edit', 'customers.assign')
  unshare(@Param('id', Id) id: string, @Param('shareId', Id) shareId: string) {
    return this.relations.unshare(id, shareId);
  }
}
