import { createHash } from 'node:crypto';
import {
  type CallHandler,
  type ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { ErrorCode } from '@crm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Redis } from 'ioredis';
import { catchError, from, type Observable, of, switchMap, tap, throwError } from 'rxjs';
import { requestContext } from '../context/request-context';
import { AppError } from '../errors/app-error';
import { REDIS } from '../redis/redis.module';

const TTL_SECONDS = 24 * 3600;
/** Respuestas más grandes no se guardan: el pedido se puede repetir, pero no se reproduce. */
const MAX_STORED_BYTES = 512 * 1024;
const KEY_FORMAT = /^[\x21-\x7e]{1,255}$/;

type Stored =
  { fp: string; state: 'pending' } | { fp: string; state: 'done'; status: number; body: unknown };

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

/**
 * `Idempotency-Key` en creaciones y acciones (docs/arquitectura.md §10, E14). Si un POST se repite
 * con la misma clave y el mismo contenido en 24 h, se devuelve la respuesta guardada sin volver a
 * ejecutarlo; con otro contenido, `idempotency_key_reused`; si el primero sigue en curso,
 * `idempotency_in_progress`. Un error no se guarda: el pedido se puede reintentar.
 * La clave es por organización y actor, así que nadie reproduce la respuesta de otro.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    private readonly reflector: Reflector,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const http = context.switchToHttp();
    const req = http.getRequest<FastifyRequest>();
    const header = req.headers['idempotency-key'];
    if (req.method !== 'POST' || header === undefined) return next.handle();
    const value = Array.isArray(header) ? header[0] : header;
    if (!value || !KEY_FORMAT.test(value)) {
      throw new AppError(ErrorCode.validationFailed, undefined, [
        { path: 'Idempotency-Key', code: 'invalid' },
      ]);
    }
    const ctx = requestContext.get();
    if (!ctx?.organizationId || !ctx.actorId) return next.handle();

    const key = `crm:idem:${ctx.organizationId}:${ctx.actorId}:${sha256(value)}`;
    const fp = sha256(`${req.method} ${req.url}\n${JSON.stringify(req.body ?? null)}`);
    const status =
      this.reflector.get<number | undefined>(HTTP_CODE_METADATA, context.getHandler()) ??
      HttpStatus.CREATED;
    const reply = http.getResponse<FastifyReply>();

    return from(this.claim(key, fp)).pipe(
      switchMap((previous) => {
        if (previous) {
          reply.header('Idempotent-Replayed', 'true');
          reply.status(previous.status);
          return of(previous.body);
        }
        return next.handle().pipe(
          tap((body) => void this.store(key, fp, status, body)),
          catchError((err: unknown) =>
            from(this.redis.del(key)).pipe(switchMap(() => throwError(() => err))),
          ),
        );
      }),
    );
  }

  /** null: este pedido queda a cargo. Si no, la respuesta anterior (o el error correspondiente). */
  private async claim(key: string, fp: string): Promise<{ status: number; body: unknown } | null> {
    const pending: Stored = { fp, state: 'pending' };
    const ok = await this.redis.set(key, JSON.stringify(pending), 'EX', TTL_SECONDS, 'NX');
    if (ok === 'OK') return null;
    const raw = await this.redis.get(key);
    // Venció o se borró entre los dos pasos: se toma de nuevo.
    if (!raw) return this.claim(key, fp);
    const stored = JSON.parse(raw) as Stored;
    if (stored.fp !== fp) throw new AppError(ErrorCode.idempotencyKeyReused);
    if (stored.state === 'pending') throw new AppError(ErrorCode.idempotencyInProgress);
    return { status: stored.status, body: stored.body };
  }

  private async store(key: string, fp: string, status: number, body: unknown): Promise<void> {
    const done: Stored = { fp, state: 'done', status, body: body ?? null };
    let json: string | null;
    try {
      json = JSON.stringify(done);
    } catch {
      json = null; // p. ej. un archivo o un stream: no se reproduce
    }
    if (json === null || Buffer.byteLength(json) > MAX_STORED_BYTES) {
      await this.redis.del(key);
      return;
    }
    await this.redis.set(key, json, 'KEEPTTL');
  }
}
