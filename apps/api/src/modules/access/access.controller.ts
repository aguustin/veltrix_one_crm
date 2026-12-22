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
  AssignRoleSchema,
  CreateOverrideSchema,
  CreateRoleSchema,
  CreateTeamSchema,
  PageQuerySchema,
  RecoverAdminSchema,
  SetTeamMembersSchema,
  UpdateRoleSchema,
  UpdateTeamSchema,
  type AssignRole,
  type CreateOverride,
  type CreateRole,
  type CreateTeam,
  type RecoverAdmin,
  type SetTeamMembers,
  type UpdateRole,
  type UpdateTeam,
} from '@crm/contracts';
import { z } from 'zod';
import { AnyMember, RequirePermission } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { AccessAdminService } from './access-admin.service';

const Id = new ZodPipe(z.string().uuid());
const MembersQuery = PageQuerySchema.extend({
  cursor: z.string().uuid().optional(),
  /** Nombre o correo. */
  q: z.string().trim().max(100).optional(),
  filter: z.enum(['active', 'pending_role', 'no_access']).optional(),
});

@Controller()
export class AccessController {
  constructor(private readonly admin: AccessAdminService) {}

  @Get('me/permissions')
  @AnyMember()
  mine() {
    return this.admin.mine();
  }

  /** El servicio exige un rol global de administración y que no haya administradores activos. */
  @Post('access/recover-admin')
  @HttpCode(204)
  @AnyMember()
  recover(@Body(new ZodPipe(RecoverAdminSchema)) body: RecoverAdmin) {
    return this.admin.recoverAdmin(body.memberId);
  }

  // Quien asigna roles necesita verlos, y quien los edita necesita elegir usuarios. Las vistas
  // predeterminadas son por rol (E8).
  @Get('roles')
  @RequirePermission('users_teams.manage', 'roles.manage', 'settings.views.manage')
  roles() {
    return this.admin.listRoles();
  }

  @Post('roles')
  @RequirePermission('roles.manage')
  createRole(@Body(new ZodPipe(CreateRoleSchema)) body: CreateRole) {
    return this.admin.createRole(body);
  }

  @Patch('roles/:id')
  @RequirePermission('roles.manage')
  updateRole(@Param('id', Id) id: string, @Body(new ZodPipe(UpdateRoleSchema)) body: UpdateRole) {
    return this.admin.updateRole(id, body);
  }

  @Delete('roles/:id')
  @HttpCode(204)
  @RequirePermission('roles.manage')
  deleteRole(@Param('id', Id) id: string) {
    return this.admin.deleteRole(id);
  }

  @Get('members')
  @RequirePermission('users_teams.manage', 'roles.manage')
  members(@Query(new ZodPipe(MembersQuery)) query: z.infer<typeof MembersQuery>) {
    return this.admin.listMembers(query);
  }

  @Put('members/:id/role')
  @HttpCode(204)
  @RequirePermission('users_teams.manage')
  assignRole(@Param('id', Id) id: string, @Body(new ZodPipe(AssignRoleSchema)) body: AssignRole) {
    return this.admin.assignRole(id, body);
  }

  @Get('members/:id/permissions')
  @RequirePermission('roles.manage')
  effective(@Param('id', Id) id: string) {
    return this.admin.effective(id);
  }

  @Get('members/:id/overrides')
  @RequirePermission('roles.manage')
  overrides(@Param('id', Id) id: string) {
    return this.admin.listOverrides(id);
  }

  @Post('members/:id/overrides')
  @HttpCode(204)
  @RequirePermission('roles.manage')
  addOverride(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(CreateOverrideSchema)) body: CreateOverride,
  ) {
    return this.admin.addOverride(id, body);
  }

  @Delete('members/:id/overrides/:overrideId')
  @HttpCode(204)
  @RequirePermission('roles.manage')
  removeOverride(@Param('id', Id) id: string, @Param('overrideId', Id) overrideId: string) {
    return this.admin.removeOverride(id, overrideId);
  }

  @Get('teams')
  @RequirePermission('users_teams.manage')
  teams() {
    return this.admin.listTeams();
  }

  @Post('teams')
  @RequirePermission('users_teams.manage')
  createTeam(@Body(new ZodPipe(CreateTeamSchema)) body: CreateTeam) {
    return this.admin.createTeam(body);
  }

  @Patch('teams/:id')
  @RequirePermission('users_teams.manage')
  updateTeam(@Param('id', Id) id: string, @Body(new ZodPipe(UpdateTeamSchema)) body: UpdateTeam) {
    return this.admin.updateTeam(id, body);
  }

  @Put('teams/:id/members')
  @RequirePermission('users_teams.manage')
  setTeamMembers(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(SetTeamMembersSchema)) body: SetTeamMembers,
  ) {
    return this.admin.setTeamMembers(id, body);
  }
}
