import { Injectable, Logger } from '@nestjs/common';

export interface Denial {
  organizationId: string;
  memberId: string;
  method: string;
  path: string;
}

/**
 * Avisa de cada acceso denegado (403) a quien se registre, sin que el núcleo dependa de los
 * módulos. Lo usa la auditoría para detectar denegaciones reiteradas (evento de seguridad, M17).
 */
@Injectable()
export class DenialHub {
  private readonly logger = new Logger(DenialHub.name);
  private readonly listeners: ((d: Denial) => Promise<void>)[] = [];

  register(listener: (d: Denial) => Promise<void>): void {
    this.listeners.push(listener);
  }

  emit(denial: Denial): void {
    for (const l of this.listeners) {
      l(denial).catch((error: unknown) =>
        this.logger.warn({ err: error }, 'No se pudo registrar la denegación'),
      );
    }
  }
}
