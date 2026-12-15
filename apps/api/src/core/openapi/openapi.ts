import {
  extendZodWithOpenApi,
  OpenAPIRegistry,
  OpenApiGeneratorV31,
} from '@asteasolutions/zod-to-openapi';
import {
  AccessMemberSchema,
  BulkCustomersSchema,
  BulkResultSchema,
  CheckDuplicatesSchema,
  CreateCustomFieldSchema,
  CreateCustomerSchema,
  CreateFileSchema,
  CreateNoteSchema,
  CreateSavedViewSchema,
  CreateShareSchema,
  CreateTagSchema,
  CustomFieldSchema,
  CustomerPageSchema,
  CustomerQuerySchema,
  CustomerSchema,
  DuplicateMatchSchema,
  DuplicatePairSchema,
  FileDownloadSchema,
  FileSchema,
  FileUploadSchema,
  HistoryEntrySchema,
  LinkCustomerSchema,
  LookupsSchema,
  MemberRefSchema,
  MergeCustomersSchema,
  MergeRecordSchema,
  NoteSchema,
  RelationshipSchema,
  SavedViewSchema,
  SearchResultSchema,
  ShareSchema,
  StructureNodeSchema,
  TagSchema,
  TagUsageSchema,
  TimelinePageSchema,
  TransferCustomerSchema,
  TrashItemSchema,
  UpdateCustomFieldSchema,
  UpdateCustomerSchema,
  UpdateNoteSchema,
  UpdateRelationshipSchema,
  UpdateSavedViewSchema,
  UpdateTagSchema,
  AssignRoleSchema,
  CreateListValueSchema,
  CurrenciesSchema,
  EnableCurrencySchema,
  ExchangeRateSchema,
  ListValueSchema,
  OrganizationSettingsSchema,
  ReorderListSchema,
  UpdateListValueSchema,
  UpdateOrganizationSettingsSchema,
  UpsertRateSchema,
  CreateOverrideSchema,
  CreateRoleSchema,
  CreateTeamSchema,
  EffectivePermissionsSchema,
  MyPermissionsSchema,
  OverrideSchema,
  pageSchema,
  RecoverAdminSchema,
  RoleSchema,
  SetTeamMembersSchema,
  TeamSchema,
  UpdateRoleSchema,
  UpdateTeamSchema,
  MeResponseSchema,
  PlatformEventEnvelopeSchema,
  PreferencesSchema,
  ProblemDetailsSchema,
  UpdatePreferencesSchema,
} from '@crm/contracts';
import { z, type ZodTypeAny } from 'zod';

extendZodWithOpenApi(z);

/**
 * Documento OpenAPI generado desde los esquemas Zod de @crm/contracts (fuente única).
 * Cada módulo nuevo registra sus rutas acá.
 */
export function buildOpenApiDocument(): object {
  const registry = new OpenAPIRegistry();
  const problem = { 'application/problem+json': { schema: ProblemDetailsSchema } };
  const bearer = registry.registerComponent('securitySchemes', 'bearer', {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'JWT',
  });
  const security = [{ [bearer.name]: [] }];

  registry.registerPath({
    method: 'get',
    path: '/api/v1/me',
    summary: 'Usuario actual, organización, preferencias y habilitaciones',
    security,
    responses: {
      200: { description: 'OK', content: { 'application/json': { schema: MeResponseSchema } } },
      401: { description: 'No autenticado', content: problem },
      403: { description: 'Sin acceso al CRM u organización no disponible', content: problem },
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/v1/me/preferences',
    summary: 'Actualizar preferencias personales',
    security,
    request: { body: { content: { 'application/json': { schema: UpdatePreferencesSchema } } } },
    responses: {
      200: { description: 'OK', content: { 'application/json': { schema: PreferencesSchema } } },
      400: { description: 'Validación', content: problem },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/integrations/platform/events',
    summary: 'Entrada de eventos de la plataforma (C08, firma HMAC conceptual)',
    request: { body: { content: { 'application/json': { schema: PlatformEventEnvelopeSchema } } } },
    responses: {
      202: { description: 'Aceptado' },
      200: { description: 'Duplicado ya procesado' },
      401: { description: 'Firma inválida', content: problem },
    },
  });

  const list = (item: ZodTypeAny) => z.object({ items: z.array(item) });
  type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
  const routes: [Method, string, string, ZodTypeAny | null, ZodTypeAny | null][] = [
    ['get', '/me/permissions', 'Permisos efectivos propios', null, MyPermissionsSchema],
    ['post', '/access/recover-admin', 'Recuperar el administrador (D37)', RecoverAdminSchema, null],
    ['get', '/roles', 'Roles del CRM', null, list(RoleSchema)],
    ['post', '/roles', 'Crear rol', CreateRoleSchema, RoleSchema],
    ['patch', '/roles/{id}', 'Editar rol', UpdateRoleSchema, RoleSchema],
    ['delete', '/roles/{id}', 'Eliminar rol sin usuarios', null, null],
    ['get', '/members', 'Usuarios del CRM', null, pageSchema(AccessMemberSchema)],
    ['put', '/members/{id}/role', 'Asignar rol', AssignRoleSchema, null],
    ['get', '/members/{id}/permissions', 'Permisos efectivos', null, EffectivePermissionsSchema],
    ['get', '/members/{id}/overrides', 'Excepciones', null, list(OverrideSchema)],
    ['post', '/members/{id}/overrides', 'Agregar excepción', CreateOverrideSchema, null],
    ['delete', '/members/{id}/overrides/{overrideId}', 'Quitar excepción', null, null],
    ['get', '/teams', 'Equipos', null, list(TeamSchema)],
    ['post', '/teams', 'Crear equipo', CreateTeamSchema, TeamSchema],
    ['patch', '/teams/{id}', 'Editar equipo', UpdateTeamSchema, TeamSchema],
    ['put', '/teams/{id}/members', 'Reemplazar miembros', SetTeamMembersSchema, TeamSchema],
    ['get', '/settings/organization', 'Datos generales', null, OrganizationSettingsSchema],
    [
      'patch',
      '/settings/organization',
      'Editar datos generales',
      UpdateOrganizationSettingsSchema,
      OrganizationSettingsSchema,
    ],
    ['get', '/settings/lists/{list}', 'Valores de una lista', null, list(ListValueSchema)],
    ['post', '/settings/lists/{list}', 'Crear valor', CreateListValueSchema, ListValueSchema],
    [
      'put',
      '/settings/lists/{list}/order',
      'Ordenar lista',
      ReorderListSchema,
      list(ListValueSchema),
    ],
    [
      'patch',
      '/settings/lists/{list}/{id}',
      'Editar valor',
      UpdateListValueSchema,
      ListValueSchema,
    ],
    ['delete', '/settings/lists/{list}/{id}', 'Eliminar valor', null, null],
    ['get', '/settings/currencies', 'Monedas habilitadas', null, CurrenciesSchema],
    ['post', '/settings/currencies', 'Habilitar moneda', EnableCurrencySchema, CurrenciesSchema],
    ['delete', '/settings/currencies/{currency}', 'Deshabilitar moneda', null, CurrenciesSchema],
    ['get', '/settings/currencies/{currency}/rates', 'Tasas', null, list(ExchangeRateSchema)],
    [
      'put',
      '/settings/currencies/{currency}/rates',
      'Guardar tasa',
      UpsertRateSchema,
      ExchangeRateSchema,
    ],
    ['delete', '/settings/currencies/{currency}/rates/{id}', 'Eliminar tasa', null, null],
    ['get', '/lookups', 'Datos de referencia para formularios', null, LookupsSchema],
    ['get', '/directory/members', 'Usuarios activos', null, list(MemberRefSchema)],
    ['get', '/search', 'Búsqueda global', null, list(SearchResultSchema)],
    ['get', '/views/{entity}', 'Vistas propias', null, list(SavedViewSchema)],
    ['post', '/views', 'Guardar vista', CreateSavedViewSchema, SavedViewSchema],
    ['patch', '/views/{id}', 'Editar vista', UpdateSavedViewSchema, SavedViewSchema],
    ['delete', '/views/{id}', 'Eliminar vista', null, null],
    ['get', '/settings/fields/{entity}', 'Campos personalizados', null, list(CustomFieldSchema)],
    [
      'post',
      '/settings/fields/{entity}',
      'Crear campo',
      CreateCustomFieldSchema,
      CustomFieldSchema,
    ],
    [
      'put',
      '/settings/fields/{entity}/order',
      'Ordenar campos',
      ReorderListSchema,
      list(CustomFieldSchema),
    ],
    [
      'patch',
      '/settings/fields/{entity}/{id}',
      'Editar o archivar campo',
      UpdateCustomFieldSchema,
      CustomFieldSchema,
    ],
    ['delete', '/settings/fields/{entity}/{id}', 'Eliminar campo sin uso', null, null],
    ['get', '/settings/tags', 'Etiquetas y su uso', null, list(TagUsageSchema)],
    ['post', '/settings/tags', 'Crear etiqueta', CreateTagSchema, TagSchema],
    ['patch', '/settings/tags/{id}', 'Editar etiqueta', UpdateTagSchema, TagSchema],
    ['delete', '/settings/tags/{id}', 'Eliminar etiqueta', null, null],
    ['post', '/customers/query', 'Listado con filtros', CustomerQuerySchema, CustomerPageSchema],
    ['post', '/customers', 'Crear empresa o persona', CreateCustomerSchema, CustomerSchema],
    ['post', '/customers/bulk', 'Acción masiva', BulkCustomersSchema, BulkResultSchema],
    ['get', '/customers/trash', 'Papelera', null, list(TrashItemSchema)],
    ['delete', '/customers/trash/{id}', 'Eliminar definitivamente', null, null],
    [
      'post',
      '/customers/duplicates/check',
      'Coincidencias al crear',
      CheckDuplicatesSchema,
      list(DuplicateMatchSchema),
    ],
    ['get', '/customers/duplicates', 'Pares sospechosos', null, list(DuplicatePairSchema)],
    ['post', '/customers/duplicates/{id}/dismiss', 'No son duplicados', null, null],
    ['post', '/customers/merge', 'Fusionar', MergeCustomersSchema, CustomerSchema],
    ['get', '/customers/merges', 'Fusiones que pueden deshacerse', null, list(MergeRecordSchema)],
    ['post', '/customers/merges/{id}/undo', 'Deshacer fusión', null, null],
    ['get', '/customers/{id}', 'Ficha', null, CustomerSchema],
    ['patch', '/customers/{id}', 'Editar', UpdateCustomerSchema, CustomerSchema],
    ['delete', '/customers/{id}', 'Enviar a la papelera', null, null],
    ['post', '/customers/{id}/restore', 'Restaurar', null, null],
    [
      'post',
      '/customers/{id}/transfer',
      'Cambiar responsable o equipo',
      TransferCustomerSchema,
      null,
    ],
    [
      'get',
      '/customers/{id}/history',
      'Auditoría del registro',
      null,
      pageSchema(HistoryEntrySchema),
    ],
    ['get', '/customers/{id}/relationships', 'Vínculos', null, list(RelationshipSchema)],
    [
      'post',
      '/customers/{id}/relationships',
      'Vincular',
      LinkCustomerSchema,
      list(RelationshipSchema),
    ],
    [
      'patch',
      '/customers/{id}/relationships/{relationshipId}',
      'Editar vínculo',
      UpdateRelationshipSchema,
      list(RelationshipSchema),
    ],
    ['delete', '/customers/{id}/relationships/{relationshipId}', 'Quitar vínculo', null, null],
    ['get', '/customers/{id}/structure', 'Grupo empresarial', null, list(StructureNodeSchema)],
    ['get', '/customers/{id}/shares', 'Compartido con', null, list(ShareSchema)],
    ['post', '/customers/{id}/shares', 'Compartir', CreateShareSchema, list(ShareSchema)],
    ['delete', '/customers/{id}/shares/{shareId}', 'Dejar de compartir', null, null],
    ['get', '/customers/{id}/timeline', 'Línea de tiempo', null, TimelinePageSchema],
    ['get', '/customers/{id}/notes/pinned', 'Notas fijadas', null, list(NoteSchema)],
    ['post', '/customers/{id}/notes', 'Agregar nota', CreateNoteSchema, NoteSchema],
    ['patch', '/notes/{id}', 'Editar nota', UpdateNoteSchema, NoteSchema],
    ['delete', '/notes/{id}', 'Eliminar nota', null, null],
    ['post', '/notes/{id}/restore', 'Restaurar nota', null, null],
    ['get', '/customers/{id}/files', 'Documentos', null, list(FileSchema)],
    ['post', '/customers/{id}/files', 'Iniciar subida', CreateFileSchema, FileUploadSchema],
    ['post', '/files/{id}/complete', 'Confirmar subida', null, FileSchema],
    ['get', '/files/{id}/download', 'URL de descarga', null, FileDownloadSchema],
    ['delete', '/files/{id}', 'Eliminar archivo', null, null],
    ['post', '/files/{id}/restore', 'Restaurar archivo', null, null],
  ];
  for (const [method, path, summary, body, response] of routes) {
    const params = [...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1] as string);
    const ok = method === 'post' && response ? 201 : response ? 200 : 204;
    registry.registerPath({
      method,
      path: `/api/v1${path}`,
      summary,
      security,
      request: {
        ...(params.length
          ? {
              params: z.object(
                Object.fromEntries(
                  params.map((p) => [p, /id$/i.test(p) ? z.string().uuid() : z.string()]),
                ),
              ),
            }
          : {}),
        ...(body ? { body: { content: { 'application/json': { schema: body } } } } : {}),
      },
      responses: {
        [ok]: response
          ? { description: 'OK', content: { 'application/json': { schema: response } } }
          : { description: 'Sin contenido' },
        403: { description: 'Sin permiso', content: problem },
      },
    });
  }

  for (const path of ['/health/live', '/health/ready']) {
    registry.registerPath({
      method: 'get',
      path,
      responses: { 200: { description: 'OK' }, 503: { description: 'No disponible' } },
    });
  }

  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: '3.1.0',
    info: { title: 'Veltrix One · CRM API', version: '0.0.0' },
  });
}
