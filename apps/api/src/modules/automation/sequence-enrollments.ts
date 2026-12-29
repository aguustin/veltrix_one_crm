import { Inject, Injectable } from '@nestjs/common';
import { ErrorCode, type SendWindow, type SequenceEntity } from '@crm/contracts';
import { Prisma } from '@crm/db';
import { addDays, localDate, localTime, newId, zonedTime, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { AppError } from '../../core/errors/app-error';

const isoWeekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay() || 7;

/**
 * Cuándo corre un paso: `waitDays` días (hábiles = lunes a viernes; los feriados no están
 * modelados) después de `from`, ajustado a la ventana de envío en la zona de la organización.
 */
export function nextSendAt(
  from: Date,
  waitDays: number,
  businessDays: boolean,
  window: SendWindow,
  timeZone: string,
): Date {
  let day = localDate(from, timeZone);
  let left = waitDays;
  while (left > 0) {
    day = addDays(day, 1);
    if (!businessDays || isoWeekday(day) <= 5) left--;
  }
  let at = waitDays === 0 ? from : zonedTime(day, window.from, timeZone);
  for (let i = 0; i < 8; i++) {
    const time = localTime(at, timeZone);
    if (window.days.includes(isoWeekday(day)) && time < window.to) {
      return time < window.from ? zonedTime(day, window.from, timeZone) : at;
    }
    day = addDays(day, 1);
    at = zonedTime(day, window.from, timeZone);
  }
  return at;
}

export interface EnrollInput {
  sequenceId: string;
  entity: SequenceEntity;
  recordId: string;
  enrolledBy?: string | null;
  ruleId?: string | null;
}

const RECORD_COLUMN = { lead: 'leadId', person: 'partyId', opportunity: 'opportunityId' } as const;

/** Altas y bajas de inscripciones; las usan las reglas, la ficha del registro y el ejecutor. */
@Injectable()
export class SequenceEnrollments {
  constructor(@Inject(CLOCK) private readonly clock: Clock) {}

  recordWhere(entity: SequenceEntity, recordId: string): Prisma.SequenceEnrollmentWhereInput {
    return { [RECORD_COLUMN[entity]]: recordId };
  }

  /** Inscribe; null si el registro ya está en curso en esa secuencia. */
  async enrollIn(tx: Tx, input: EnrollInput): Promise<string | null> {
    const sequence = await tx.sequence.findFirst({
      where: { id: input.sequenceId, deletedAt: null },
      include: { steps: { orderBy: { stepIndex: 'asc' }, take: 1 } },
    });
    if (!sequence) throw new AppError(ErrorCode.notFound);
    if (sequence.status !== 'active') {
      throw new AppError(ErrorCode.conflict, undefined, [
        { path: 'sequenceId', code: 'sequence_inactive' },
      ]);
    }
    if (sequence.entityType !== input.entity) {
      throw new AppError(ErrorCode.validationFailed, undefined, [
        { path: 'recordId', code: 'wrong_entity' },
      ]);
    }
    const live = await tx.sequenceEnrollment.findFirst({
      where: {
        sequenceId: sequence.id,
        status: { in: ['active', 'paused'] },
        ...this.recordWhere(input.entity, input.recordId),
      },
      select: { id: true },
    });
    if (live) return null;
    const first = sequence.steps[0];
    if (!first)
      throw new AppError(ErrorCode.conflict, undefined, [{ path: 'steps', code: 'empty' }]);
    const settings = await tx.orgSettings.findFirstOrThrow({ select: { timezone: true } });
    const id = newId();
    try {
      await tx.sequenceEnrollment.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          sequenceId: sequence.id,
          [RECORD_COLUMN[input.entity]]: input.recordId,
          status: 'active',
          currentStep: 0,
          nextRunAt: nextSendAt(
            this.clock.now(),
            first.waitDays,
            first.businessDays,
            sequence.sendWindow as unknown as SendWindow,
            settings.timezone,
          ),
          enrolledBy: input.enrolledBy ?? null,
          enrolledByRule: input.ruleId ?? null,
        },
      });
    } catch (e) {
      // Una inscripción simultánea ganó la carrera (índice único de inscripción en curso).
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return null;
      throw e;
    }
    return id;
  }

  /** Da de baja las inscripciones en curso del registro (en una secuencia o en todas). */
  async exitIn(
    tx: Tx,
    entity: SequenceEntity,
    recordId: string,
    reason: string,
    sequenceId?: string,
  ): Promise<number> {
    const { count } = await tx.sequenceEnrollment.updateMany({
      where: {
        status: { in: ['active', 'paused'] },
        ...(sequenceId ? { sequenceId } : {}),
        ...this.recordWhere(entity, recordId),
      },
      data: {
        status: 'exited',
        exitReason: reason,
        nextRunAt: null,
        finishedAt: this.clock.now(),
      },
    });
    return count;
  }
}
