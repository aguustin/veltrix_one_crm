import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ErrorCode } from '@crm/contracts';
import type { FastifyRequest } from 'fastify';
import { IS_PUBLIC } from '../../../core/auth/public.decorator';
import { requestContext } from '../../../core/context/request-context';
import { AppError } from '../../../core/errors/app-error';
import { ApiClientAuth } from '../../integrations/api-client-auth';
import { MemberSyncService } from '../members/member-sync.service';
import { IDENTITY_PROVIDER, type IdentityProvider, type VerifiedIdentity } from '../ports';
import { TenantResolver } from '../tenancy/tenant-resolver';

export type AuthenticatedRequest = FastifyRequest & { identity?: VerifiedIdentity };

/**
 * Autenticación de cada request (C01): token de la plataforma → organización activa → miembro.
 * No evalúa permisos sobre datos (eso es del CRM, E1) y los roles globales no otorgan acceso (D37).
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(IDENTITY_PROVIDER) private readonly identityProvider: IdentityProvider,
    private readonly tenants: TenantResolver,
    private readonly members: MemberSyncService,
    private readonly apiClients: ApiClientAuth,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const [scheme, token] = (req.headers.authorization ?? '').split(' ');
    if (scheme?.toLowerCase() !== 'bearer' || !token) throw new AppError(ErrorCode.unauthenticated);

    const identity = await this.identityProvider.verifyAccessToken(token);
    if (!identity.platformOrgId) throw new AppError(ErrorCode.organizationRequired);
    if (identity.client) {
      // E14 (D24): cliente de API. Actúa con su cuenta técnica, su rol y sus alcances.
      const org = await this.tenants.resolveActive(identity.platformOrgId);
      await this.apiClients.authenticate(
        org.id,
        identity.platformOrgId,
        identity.client.clientId,
        context.switchToHttp().getResponse(),
      );
      req.identity = identity;
      return true;
    }
    if (identity.productAccess === false) throw new AppError(ErrorCode.crmAccessRequired);

    const org = await this.tenants.resolveActive(identity.platformOrgId);
    const member = await this.members.resolveForLogin(org.id, identity.platformOrgId, identity);
    if (member.status !== 'active') throw new AppError(ErrorCode.crmAccessRequired);

    const ctx = requestContext.require();
    ctx.organizationId = org.id;
    ctx.platformOrgId = identity.platformOrgId;
    ctx.memberId = member.id;
    ctx.platformUserId = identity.subject;
    ctx.actorType = 'member';
    ctx.actorId = member.id;
    req.identity = identity;
    return true;
  }
}
