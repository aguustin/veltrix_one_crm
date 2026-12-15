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
  ReorderListSchema,
  UpdateCustomFieldSchema,
  UpdateSavedViewSchema,
  UpdateTagSchema,
  ViewEntity,
  type CreateCustomField,
  type CreateSavedView,
  type CreateTag,
  type ReorderList,
  type UpdateCustomField,
  type UpdateSavedView,
  type UpdateTag,
} from '@crm/contracts';
import { z } from 'zod';
import { AnyMember, RequirePermission } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { CustomFieldsService } from './custom-fields.service';
import { LookupsService } from './lookups.service';
import { TagsService } from './tags.service';

const Id = new ZodPipe(z.string().uuid());
const Entity = new ZodPipe(FieldEntity);
const MembersQuery = z.object({ q: z.string().trim().max(100).optional() });

@Controller()
export class CustomizationController {
  constructor(
    private readonly fields: CustomFieldsService,
    private readonly tags: TagsService,
    private readonly lookups: LookupsService,
  ) {}

  /** El servicio exige un rol del CRM. */
  @Get('lookups')
  @AnyMember()
  all() {
    return this.lookups.lookups();
  }

  /** El servicio exige un rol del CRM. */
  @Get('directory/members')
  @AnyMember()
  members(@Query(new ZodPipe(MembersQuery)) query: z.infer<typeof MembersQuery>) {
    return this.lookups.members(query.q);
  }

  // ── Vistas personales: cada quien ve y cambia sólo las suyas ──
  @Get('views/:entity')
  @AnyMember()
  views(@Param('entity', new ZodPipe(ViewEntity)) entity: ViewEntity) {
    return this.lookups.views(entity);
  }

  @Post('views')
  @AnyMember()
  createView(@Body(new ZodPipe(CreateSavedViewSchema)) body: CreateSavedView) {
    return this.lookups.createView(body);
  }

  @Patch('views/:id')
  @AnyMember()
  updateView(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(UpdateSavedViewSchema)) body: UpdateSavedView,
  ) {
    return this.lookups.updateView(id, body);
  }

  @Delete('views/:id')
  @HttpCode(204)
  @AnyMember()
  deleteView(@Param('id', Id) id: string) {
    return this.lookups.deleteView(id);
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
