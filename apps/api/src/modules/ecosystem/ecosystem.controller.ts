import { Body, Controller, Delete, Get, Header, Param, Post, Query } from '@nestjs/common';
import {
  CreateHandoffSchema,
  LinkSubjectSchema,
  SubjectSearchQuerySchema,
  type CreateHandoff,
  type LinkSubject,
} from '@crm/contracts';
import { z } from 'zod';
import { AnyMember, ForApiClients, RequirePermission } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { EcosystemService } from './ecosystem.service';

const Id = new ZodPipe(z.string().uuid());

/** E17: vínculo con la identidad global y datos de otros productos en la ficha del cliente. */
@Controller('customers/:id/ecosystem')
export class CustomerEcosystemController {
  constructor(private readonly ecosystem: EcosystemService) {}

  @Get()
  @RequirePermission('customers.view')
  get(@Param('id', Id) id: string) {
    return this.ecosystem.customer(id);
  }

  @Get('candidates')
  @RequirePermission('identity.link')
  candidates(
    @Param('id', Id) id: string,
    @Query(new ZodPipe(SubjectSearchQuerySchema)) query: { q: string },
  ) {
    return this.ecosystem.candidates(id, query.q);
  }

  @Post('link')
  @RequirePermission('identity.link')
  link(@Param('id', Id) id: string, @Body(new ZodPipe(LinkSubjectSchema)) body: LinkSubject) {
    return this.ecosystem.link(id, body.subjectId);
  }

  @Delete('link')
  @RequirePermission('identity.unlink')
  unlink(@Param('id', Id) id: string) {
    return this.ecosystem.unlink(id);
  }

  @Get('support')
  // Consulta en vivo: no se guarda en el CRM ni en el dispositivo (E17; caché sin conexión, E19).
  @Header('cache-control', 'no-store')
  @RequirePermission('customers.view_linked_support')
  support(@Param('id', Id) id: string) {
    return this.ecosystem.support(id);
  }

  @Get('purchases')
  @Header('cache-control', 'no-store')
  @RequirePermission('customers.view_linked_purchases')
  purchases(@Param('id', Id) id: string) {
    return this.ecosystem.purchases(id);
  }
}

/** E17: creación dirigida a Projects y Commerce desde una oportunidad ganada. */
@Controller('opportunities/:id/handoffs')
export class OpportunityHandoffsController {
  constructor(private readonly ecosystem: EcosystemService) {}

  @Get()
  @RequirePermission('opportunities.view')
  list(@Param('id', Id) id: string) {
    return this.ecosystem.handoffs(id);
  }

  @Post()
  @RequirePermission('opportunities.edit')
  create(@Param('id', Id) id: string, @Body(new ZodPipe(CreateHandoffSchema)) body: CreateHandoff) {
    return this.ecosystem.handoff(id, body.target);
  }
}

/** E17 (DP11): catálogo de disparadores y acciones para Flow, que entra como cliente de la API. */
@Controller('flow')
export class FlowCatalogController {
  constructor(private readonly ecosystem: EcosystemService) {}

  @Get('catalog')
  @AnyMember()
  @ForApiClients()
  catalog() {
    return this.ecosystem.flowCatalog();
  }
}
