import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ErrorCode } from '@crm/contracts';
import { ACCESS_RULE, type AccessRule } from '../../core/auth/access.decorators';
import { IS_PUBLIC } from '../../core/auth/public.decorator';
import { AppError } from '../../core/errors/app-error';
import { AccessService } from './access.service';

/** Autorización de rutas, después de AuthGuard. Deniega toda ruta que no declare su regla. */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly access: AccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const rule = this.reflector.getAllAndOverride<AccessRule | undefined>(ACCESS_RULE, targets);
    if (!rule) throw new AppError(ErrorCode.forbidden, 'La ruta no declara su regla de acceso');
    const ctx = await this.access.prepare();
    if (rule === 'any-member') return true;
    const granted = this.access.granted(ctx);
    // Sin ninguno, `assert` lanza el error que corresponde (sin rol, plan o permiso).
    if (!rule.anyOf.some((key) => granted[key])) this.access.assert(ctx, rule.anyOf[0]!);
    return true;
  }
}
