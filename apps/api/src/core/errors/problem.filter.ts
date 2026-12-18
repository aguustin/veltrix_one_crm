import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { ErrorCode, problemType, type FieldError, type ProblemDetails } from '@crm/contracts';
import { InvalidCursorError } from '@crm/shared';
import { Prisma } from '@crm/db';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import { requestContext } from '../context/request-context';
import { AppError, statusFor, titles } from './app-error';
import { DenialHub } from './denials';
import { ErrorReporter } from './error-reporter';

const HTTP_TO_CODE: Partial<Record<number, ErrorCode>> = {
  400: ErrorCode.validationFailed,
  401: ErrorCode.unauthenticated,
  403: ErrorCode.forbidden,
  404: ErrorCode.notFound,
  409: ErrorCode.conflict,
  413: ErrorCode.validationFailed,
  415: ErrorCode.validationFailed,
  429: ErrorCode.rateLimited,
  503: ErrorCode.serviceUnavailable,
};

export function zodFieldErrors(error: ZodError): FieldError[] {
  return error.issues.map((i) => ({
    path: i.path.join('.'),
    // Los refinamientos pueden indicar un código propio en `params.code`.
    code: i.code === 'custom' ? String(i.params?.code ?? 'invalid') : i.code,
    message: i.message,
  }));
}

/** Convierte cualquier error en application/problem+json (RFC 9457). */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  constructor(
    private readonly reporter: ErrorReporter,
    private readonly denials: DenialHub,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const reply = http.getResponse<FastifyReply>();
    const request = http.getRequest<FastifyRequest>();
    const problem = this.toProblem(exception, String(request.id));

    const ctx = requestContext.get();
    if (problem.status === 403 && ctx?.organizationId && ctx.memberId) {
      this.denials.emit({
        organizationId: ctx.organizationId,
        memberId: ctx.memberId,
        method: request.method,
        path: request.routeOptions.url ?? request.url,
      });
    }

    if (problem.status >= 500) {
      this.reporter.report(exception, { requestId: problem.requestId, url: request.url });
    }

    void reply
      .status(problem.status)
      .header('content-type', 'application/problem+json')
      .send(problem);
  }

  private toProblem(exception: unknown, requestId: string): ProblemDetails {
    const build = (
      code: ErrorCode,
      detail?: string,
      fieldErrors?: FieldError[],
    ): ProblemDetails => ({
      type: problemType(code),
      title: titles[code],
      status: statusFor(code),
      code,
      ...(detail ? { detail } : {}),
      requestId,
      ...(fieldErrors?.length ? { fieldErrors } : {}),
    });

    if (exception instanceof AppError) {
      return build(
        exception.code,
        exception.message !== exception.code ? exception.message : undefined,
        exception.fieldErrors,
      );
    }
    if (exception instanceof ZodError) {
      return build(ErrorCode.validationFailed, undefined, zodFieldErrors(exception));
    }
    if (exception instanceof InvalidCursorError) {
      return build(ErrorCode.invalidCursor);
    }
    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002') return build(ErrorCode.conflict);
      if (exception.code === 'P2025') return build(ErrorCode.notFound);
    }
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const code =
        HTTP_TO_CODE[status] ?? (status >= 500 ? ErrorCode.internal : ErrorCode.validationFailed);
      return { ...build(code), status: status >= 500 ? HttpStatus.INTERNAL_SERVER_ERROR : status };
    }
    // Errores de Fastify (p. ej. JSON malformado) traen statusCode.
    if (typeof exception === 'object' && exception !== null && 'statusCode' in exception) {
      const status = Number((exception as { statusCode: unknown }).statusCode);
      if (status >= 400 && status < 500)
        return { ...build(HTTP_TO_CODE[status] ?? ErrorCode.validationFailed), status };
    }
    return build(ErrorCode.internal);
  }
}
