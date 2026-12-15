import { type PipeTransform } from '@nestjs/common';
import { ErrorCode } from '@crm/contracts';
import type { ZodTypeAny, z } from 'zod';
import { AppError } from '../errors/app-error';
import { zodFieldErrors } from '../errors/problem.filter';

/** Valida body/query/params con un esquema de @crm/contracts. Uso: `@Body(new ZodPipe(Schema))`. */
export class ZodPipe<S extends ZodTypeAny> implements PipeTransform<unknown, z.infer<S>> {
  constructor(private readonly schema: S) {}

  transform(value: unknown): z.infer<S> {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new AppError(ErrorCode.validationFailed, undefined, zodFieldErrors(result.error));
    }
    return result.data;
  }
}
