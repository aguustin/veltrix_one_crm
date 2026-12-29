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
  Res,
} from '@nestjs/common';
import {
  AcceptProposalSchema,
  ApprovalDecisionSchema,
  BrandingSchema,
  CreateApprovalRuleSchema,
  CreateProposalSchema,
  CreateProposalTemplateSchema,
  CreateTermsTemplateSchema,
  DeclineProposalSchema,
  NewVersionSchema,
  PageQuerySchema,
  ProposalQuerySchema,
  QuoteRequestSchema,
  RejectApprovalSchema,
  RenewProposalSchema,
  ReorderSchema,
  SaveProposalSchema,
  SendProposalSchema,
  SubmitProposalSchema,
  TemplateBlockSchema,
  UpdateApprovalRuleSchema,
  UpdateProposalSettingsSchema,
  UpdateProposalTemplateSchema,
  UpdateTermsTemplateSchema,
  WithdrawProposalSchema,
  type AcceptProposal,
  type ApprovalDecision,
  type CreateApprovalRule,
  type CreateProposal,
  type CreateProposalTemplate,
  type CreateTermsTemplate,
  type DeclineProposal,
  type PageQuery,
  type ProposalQuery,
  type QuoteRequest,
  type RejectApproval,
  type RenewProposal,
  type SaveProposal,
  type SendProposal,
  type SubmitProposal,
  type UpdateApprovalRule,
  type UpdateProposalSettings,
  type UpdateProposalTemplate,
  type UpdateTermsTemplate,
  type WithdrawProposal,
} from '@crm/contracts';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { RequirePermission, ReadOnlyAction } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { ProposalSettingsService } from './proposal-settings.service';
import { ProposalsJobs } from './proposals.jobs';
import { ProposalsService } from './proposals.service';

const Id = new ZodPipe(z.string().uuid());
const VersionBody = new ZodPipe(NewVersionSchema);

const TemplatePreviewSchema = z
  .object({
    blocks: z.array(TemplateBlockSchema).min(1).max(30),
    branding: BrandingSchema,
    pageSize: z.enum(['A4', 'Letter']),
    locale: z.enum(['es', 'en']),
  })
  .strict();
type TemplatePreview = z.infer<typeof TemplatePreviewSchema>;

/**
 * El documento se muestra en un iframe aislado: sin scripts ni recursos externos, igual que al
 * imprimirlo.
 */
function html(reply: FastifyReply, body: string): string {
  reply
    .header('content-type', 'text/html; charset=utf-8')
    .header(
      'content-security-policy',
      "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; sandbox",
    )
    .header('cache-control', 'no-store');
  return body;
}

/** Las rutas fijas van antes que las de `:id`. */
@Controller('proposals')
export class ProposalsController {
  constructor(
    private readonly proposals: ProposalsService,
    private readonly jobs: ProposalsJobs,
  ) {}

  @Post('query')
  @ReadOnlyAction()
  @HttpCode(200)
  @RequirePermission('proposals.view')
  query(@Body(new ZodPipe(ProposalQuerySchema)) body: ProposalQuery) {
    return this.proposals.query(body);
  }

  @Get('counts')
  @RequirePermission('proposals.view')
  counts() {
    return this.proposals.counts();
  }

  @Post()
  @RequirePermission('proposals.create')
  create(@Body(new ZodPipe(CreateProposalSchema)) body: CreateProposal) {
    return this.proposals.create(body);
  }

  @Get('trash')
  @RequirePermission('proposals.delete')
  trash() {
    return this.jobs.trash();
  }

  @Delete('trash/:id')
  @HttpCode(204)
  @RequirePermission('proposals.delete')
  purge(@Param('id', Id) id: string) {
    return this.jobs.purgeOne(id);
  }

  @Get(':id')
  @RequirePermission('proposals.view')
  get(@Param('id', Id) id: string) {
    return this.proposals.get(id);
  }

  /** Guarda el borrador completo (cabecera, secciones y líneas). */
  @Put(':id')
  @RequirePermission('proposals.edit')
  save(@Param('id', Id) id: string, @Body(new ZodPipe(SaveProposalSchema)) body: SaveProposal) {
    return this.proposals.save(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('proposals.delete')
  delete(@Param('id', Id) id: string) {
    return this.proposals.delete(id);
  }

  @Post(':id/restore')
  @HttpCode(204)
  @RequirePermission('proposals.delete')
  restore(@Param('id', Id) id: string) {
    return this.proposals.restore(id);
  }

  @Post(':id/quote')
  @HttpCode(200)
  @RequirePermission('proposals.edit')
  quote(@Param('id', Id) id: string, @Body(new ZodPipe(QuoteRequestSchema)) body: QuoteRequest) {
    return this.proposals.quote(id, body);
  }

  @Post(':id/duplicate')
  @RequirePermission('proposals.create')
  duplicate(@Param('id', Id) id: string) {
    return this.proposals.duplicate(id);
  }

  @Post(':id/versions')
  @RequirePermission('proposals.edit')
  newVersion(@Param('id', Id) id: string, @Body(VersionBody) body: { version: number }) {
    return this.proposals.newVersion(id, body.version);
  }

  @Post(':id/renew')
  @HttpCode(200)
  @RequirePermission('proposals.edit')
  renew(@Param('id', Id) id: string, @Body(new ZodPipe(RenewProposalSchema)) body: RenewProposal) {
    return this.proposals.newVersion(id, body.version, body);
  }

  @Get(':id/versions/:versionId')
  @RequirePermission('proposals.view')
  version(@Param('id', Id) id: string, @Param('versionId', Id) versionId: string) {
    return this.proposals.version(id, versionId);
  }

  @Get(':id/versions/:versionId/preview')
  @RequirePermission('proposals.view')
  async preview(
    @Param('id', Id) id: string,
    @Param('versionId', Id) versionId: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return html(reply, await this.proposals.preview(id, versionId));
  }

  @Get(':id/versions/:versionId/pdf')
  @RequirePermission('proposals.view')
  pdf(@Param('id', Id) id: string, @Param('versionId', Id) versionId: string) {
    return this.proposals.pdfDownload(id, versionId);
  }

  @Post(':id/pdf')
  @HttpCode(200)
  @RequirePermission('proposals.view')
  requestPdf(@Param('id', Id) id: string) {
    return this.proposals.requestPdf(id);
  }

  @Post(':id/submit')
  @HttpCode(200)
  @RequirePermission('proposals.edit')
  submit(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(SubmitProposalSchema)) body: SubmitProposal,
  ) {
    return this.proposals.submit(id, body);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @RequirePermission('proposals.approve')
  approve(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(ApprovalDecisionSchema)) body: ApprovalDecision,
  ) {
    return this.proposals.approve(id, body);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @RequirePermission('proposals.approve')
  reject(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(RejectApprovalSchema)) body: RejectApproval,
  ) {
    return this.proposals.reject(id, body);
  }

  @Post(':id/send')
  @HttpCode(200)
  @RequirePermission('proposals.edit')
  send(@Param('id', Id) id: string, @Body(new ZodPipe(SendProposalSchema)) body: SendProposal) {
    return this.proposals.send(id, body);
  }

  @Post(':id/accept')
  @HttpCode(200)
  @RequirePermission('proposals.edit')
  accept(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(AcceptProposalSchema)) body: AcceptProposal,
  ) {
    return this.proposals.accept(id, body);
  }

  @Post(':id/decline')
  @HttpCode(200)
  @RequirePermission('proposals.edit')
  decline(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(DeclineProposalSchema)) body: DeclineProposal,
  ) {
    return this.proposals.decline(id, body);
  }

  @Post(':id/withdraw')
  @HttpCode(200)
  @RequirePermission('proposals.edit')
  withdraw(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(WithdrawProposalSchema)) body: WithdrawProposal,
  ) {
    return this.proposals.withdraw(id, body);
  }

  @Get(':id/history')
  @RequirePermission('audit.view')
  history(@Param('id', Id) id: string, @Query(new ZodPipe(PageQuerySchema)) query: PageQuery) {
    return this.proposals.history(id, query.cursor, query.limit);
  }
}

/** Configuración de propuestas: numeración, plantillas, condiciones y reglas de aprobación. */
@Controller('settings/proposals')
export class ProposalSettingsController {
  constructor(private readonly settings: ProposalSettingsService) {}

  @Get()
  @RequirePermission('settings.proposals.manage')
  get() {
    return this.settings.settings();
  }

  @Patch()
  @RequirePermission('settings.proposals.manage')
  update(@Body(new ZodPipe(UpdateProposalSettingsSchema)) body: UpdateProposalSettings) {
    return this.settings.update(body);
  }

  /** Quien crea propuestas elige plantilla y condiciones. */
  @Get('templates')
  @RequirePermission('settings.proposals.manage', 'proposals.create', 'proposals.edit')
  templates() {
    return this.settings.templates();
  }

  @Post('templates')
  @RequirePermission('settings.proposals.manage')
  createTemplate(@Body(new ZodPipe(CreateProposalTemplateSchema)) body: CreateProposalTemplate) {
    return this.settings.createTemplate(body);
  }

  @Post('templates/preview')
  @HttpCode(200)
  @RequirePermission('settings.proposals.manage')
  previewTemplate(
    @Body(new ZodPipe(TemplatePreviewSchema)) body: TemplatePreview,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return html(reply, this.settings.preview(body));
  }

  @Patch('templates/:id')
  @RequirePermission('settings.proposals.manage')
  updateTemplate(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(UpdateProposalTemplateSchema)) body: UpdateProposalTemplate,
  ) {
    return this.settings.updateTemplate(id, body);
  }

  @Get('terms')
  @RequirePermission('settings.proposals.manage', 'proposals.create', 'proposals.edit')
  terms() {
    return this.settings.terms();
  }

  @Post('terms')
  @RequirePermission('settings.proposals.manage')
  createTerms(@Body(new ZodPipe(CreateTermsTemplateSchema)) body: CreateTermsTemplate) {
    return this.settings.createTerms(body);
  }

  @Patch('terms/:id')
  @RequirePermission('settings.proposals.manage')
  updateTerms(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(UpdateTermsTemplateSchema)) body: UpdateTermsTemplate,
  ) {
    return this.settings.updateTerms(id, body);
  }

  @Get('approval-rules')
  @RequirePermission('settings.proposals.manage')
  rules() {
    return this.settings.rules();
  }

  @Post('approval-rules')
  @RequirePermission('settings.proposals.manage')
  createRule(@Body(new ZodPipe(CreateApprovalRuleSchema)) body: CreateApprovalRule) {
    return this.settings.createRule(body);
  }

  @Post('approval-rules/reorder')
  @HttpCode(204)
  @RequirePermission('settings.proposals.manage')
  reorderRules(@Body(new ZodPipe(ReorderSchema)) body: { ids: string[] }) {
    return this.settings.reorderRules(body.ids);
  }

  @Patch('approval-rules/:id')
  @HttpCode(204)
  @RequirePermission('settings.proposals.manage')
  updateRule(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(UpdateApprovalRuleSchema)) body: UpdateApprovalRule,
  ) {
    return this.settings.updateRule(id, body);
  }

  @Delete('approval-rules/:id')
  @HttpCode(204)
  @RequirePermission('settings.proposals.manage')
  deleteRule(@Param('id', Id) id: string) {
    return this.settings.deleteRule(id);
  }
}
