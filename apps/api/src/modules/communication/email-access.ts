import { Injectable } from '@nestjs/common';
import { ErrorCode, type PermissionKey } from '@crm/contracts';
import type { EmailThread, Prisma } from '@crm/db';
import type { Tx } from '../../core/db/prisma.service';
import { AppError } from '../../core/errors/app-error';
import { AccessService, type AccessContext } from '../access/access.service';

/**
 * Acceso a los hilos de correo: el alcance de `communication.view` sobre quien inició el hilo y el
 * equipo del primer registro vinculado. Que el correo aparezca en la ficha de un cliente (como
 * actividad) no da acceso a su contenido: el asunto se ve; el cuerpo, sólo con este permiso.
 */
@Injectable()
export class EmailAccess {
  constructor(private readonly access: AccessService) {}

  current(): AccessContext {
    return this.access.current();
  }

  where(ctx: AccessContext): Prisma.EmailThreadWhereInput {
    return this.access.predicate(ctx, 'communication.view') as Prisma.EmailThreadWhereInput;
  }

  async load(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    options: { lock?: boolean } = {},
  ): Promise<EmailThread> {
    if (options.lock) {
      await tx.$queryRaw`SELECT id FROM email_thread WHERE id = ${id}::uuid FOR UPDATE`;
    }
    const thread = await tx.emailThread.findFirst({ where: { id } });
    if (!thread || !this.access.allows(ctx, 'communication.view', thread)) {
      throw new AppError(ErrorCode.notFound);
    }
    return thread;
  }

  has(ctx: AccessContext, permission: PermissionKey): boolean {
    return this.access.has(ctx, permission);
  }

  allows(ctx: AccessContext, thread: Pick<EmailThread, 'ownerId' | 'teamId'>): boolean {
    return this.access.allows(ctx, 'communication.view', thread);
  }
}
