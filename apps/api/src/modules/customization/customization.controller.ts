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
  CreateCustomFieldSchema,
  CreateSavedViewSchema,
  CreateTagSchema,
  FieldEntity,
  SaveFormLayoutSchema,
  SetRequirementsSchema,
  SetViewRoleDefaultSchema,
  ReorderListSchema,
  UpdateCustomFieldSchema,
  UpdateSavedViewSchema,
  UpdateTagSchema,
  ViewEntity,
  type CreateCustomField,
  type CreateSavedView,
  type CreateTag,
  type ReorderList,
  type SaveFormLayout,
  type SetRequirements,
  type SetViewRoleDefault,
  type UpdateCustomField,
  type UpdateSavedView,
  type UpdateTag,
} from '@crm/contracts';
import { z } from 'zod';
import { AnyMember, RequirePermission, ForApiClients } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { CustomFieldsService } from './custom-fields.service';
import { FormLayoutsService } from './form-layouts.service';
import { LookupsService } from './lookups.service';
import { RequirementsService } from './requirements.service';
import { TagsService } from './tags.service';
import { SavedViewsService } from './views.service';

const Id = new ZodPipe(z.string().uuid());
const Entity = new ZodPipe(FieldEntity);
const MembersQuery = z.object({ q: z.string().trim().max(100).optional() });
const VariantQuery = z.object({ variant: z.string().max(40).default('') });

@Controller()
export class CustomizationController {
  constructor(
    private readonly fields: CustomFieldsService,
    private readonly tags: TagsService,
    private readonly lookups: LookupsService,
    private readonly savedViews: SavedViewsService,
    private readonly requirementRules: RequirementsService,
    private readonly forms: FormLayoutsService,
  ) {}

  /** El servicio exige un rol del CRM. */
  @Get('lookups')
  @AnyMember()
  @ForApiClients()
  all() {
    return this.lookups.lookups();
  }

  /** El servicio exige un rol del CRM. */
  @Get('directory/members')
  @AnyMember()
  @ForApiClients()
  members(@Query(new ZodPipe(MembersQuery)) query: z.infer<typeof MembersQuery>) {
    return this.lookups.members(query.q);
  }

  // ── Vistas guardadas: privadas, de equipo y de organización ──
  @Get('views/:entity')
  @AnyMember()
  views(@Param('entity', new ZodPipe(ViewEntity)) entity: ViewEntity) {
    return this.savedViews.list(entity);
  }

  @Get('pinned-views')
  @AnyMember()
  pinnedViews() {
    return this.savedViews.pinned();
  }

  @Post('views')
  @AnyMember()
  createView(@Body(new ZodPipe(CreateSavedViewSchema)) body: CreateSavedView) {
    return this.savedViews.create(body);
  }

  @Patch('views/:id')
  @AnyMember()
  updateView(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(UpdateSavedViewSchema)) body: UpdateSavedView,
  ) {
    return this.savedViews.update(id, body);
  }

  @Delete('views/:id')
  @HttpCode(204)
  @AnyMember()
  deleteView(@Param('id', Id) id: string) {
    return this.savedViews.delete(id);
  }

  @Put('views/:id/pin')
  @HttpCode(204)
  @AnyMember()
  pinView(@Param('id', Id) id: string) {
    return this.savedViews.pin(id, true);
  }

  @Delete('views/:id/pin')
  @HttpCode(204)
  @AnyMember()
  unpinView(@Param('id', Id) id: string) {
    return this.savedViews.pin(id, false);
  }

  @Get('settings/views')
  @RequirePermission('settings.views.manage')
  sharedViews() {
    return this.savedViews.shared();
  }

  @Get('settings/views/defaults')
  @RequirePermission('settings.views.manage')
  viewDefaults() {
    return this.savedViews.roleDefaults();
  }

  @Put('settings/views/defaults')
  @HttpCode(204)
  @RequirePermission('settings.views.manage')
  setViewDefault(@Body(new ZodPipe(SetViewRoleDefaultSchema)) body: SetViewRoleDefault) {
    return this.savedViews.setRoleDefault(body);
  }

  // ── Campos obligatorios por etapa, estado o tipo ─────────────
  /** Los formularios marcan y piden los campos exigidos. */
  @Get('requirements')
  @AnyMember()
  @ForApiClients()
  requirements() {
    return this.requirementRules.list();
  }

  @Put('settings/requirements')
  @RequirePermission('settings.fields.manage')
  setRequirements(@Body(new ZodPipe(SetRequirementsSchema)) body: SetRequirements) {
    return this.requirementRules.set(body);
  }

  // ── Formularios configurables ────────────────────────────────
  @Get('forms/:entity')
  @AnyMember()
  @ForApiClients()
  form(
    @Param('entity', Entity) entity: FieldEntity,
    @Query(new ZodPipe(VariantQuery)) query: z.infer<typeof VariantQuery>,
  ) {
    return this.forms.get(entity, query.variant);
  }

  @Put('settings/forms/:entity')
  @RequirePermission('settings.fields.manage')
  saveForm(
    @Param('entity', Entity) entity: FieldEntity,
    @Query(new ZodPipe(VariantQuery)) query: z.infer<typeof VariantQuery>,
    @Body(new ZodPipe(SaveFormLayoutSchema)) body: SaveFormLayout,
  ) {
    return this.forms.save(entity, query.variant, body);
  }

  @Delete('settings/forms/:entity')
  @RequirePermission('settings.fields.manage')
  resetForm(
    @Param('entity', Entity) entity: FieldEntity,
    @Query(new ZodPipe(VariantQuery)) query: z.infer<typeof VariantQuery>,
  ) {
    return this.forms.reset(entity, query.variant);
  }

  // ── Campos personalizados ────────────────────────────────────
  @Get('settings/fields/:entity')
  @RequirePermission('settings.fields.manage')
  listFields(@Param('entity', Entity) entity: FieldEntity) {
    return this.fields.list(entity);
  }

  @Post('settings/fields/:entity')
  @RequirePermission('settings.fields.manage')
  createField(
    @Param('entity', Entity) entity: FieldEntity,
    @Body(new ZodPipe(CreateCustomFieldSchema)) body: CreateCustomField,
  ) {
    return this.fields.create(entity, body);
  }

  @Put('settings/fields/:entity/order')
  @RequirePermission('settings.fields.manage')
  reorderFields(
    @Param('entity', Entity) entity: FieldEntity,
    @Body(new ZodPipe(ReorderListSchema)) body: ReorderList,
  ) {
    return this.fields.reorder(entity, body.ids);
  }

  @Patch('settings/fields/:entity/:id')
  @RequirePermission('settings.fields.manage')
  updateField(
    @Param('entity', Entity) entity: FieldEntity,
    @Param('id', Id) id: string,
    @Body(new ZodPipe(UpdateCustomFieldSchema)) body: UpdateCustomField,
  ) {
    return this.fields.update(entity, id, body);
  }

  @Delete('settings/fields/:entity/:id')
  @HttpCode(204)
  @RequirePermission('settings.fields.manage')
  deleteField(@Param('entity', Entity) entity: FieldEntity, @Param('id', Id) id: string) {
    return this.fields.delete(entity, id);
  }

  // ── Etiquetas ────────────────────────────────────────────────
  @Get('settings/tags')
  @RequirePermission('settings.lists.manage')
  listTags() {
    return this.tags.list();
  }

  @Post('settings/tags')
  @RequirePermission('settings.lists.manage')
  createTag(@Body(new ZodPipe(CreateTagSchema)) body: CreateTag) {
    return this.tags.create(body);
  }

  @Patch('settings/tags/:id')
  @RequirePermission('settings.lists.manage')
  updateTag(@Param('id', Id) id: string, @Body(new ZodPipe(UpdateTagSchema)) body: UpdateTag) {
    return this.tags.update(id, body);
  }

  @Delete('settings/tags/:id')
  @HttpCode(204)
  @RequirePermission('settings.lists.manage')
  deleteTag(@Param('id', Id) id: string) {
    return this.tags.delete(id);
  }
}
