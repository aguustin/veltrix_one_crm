import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { requestContext } from './request-context';

type RawRequest = IncomingMessage & { id?: string };

@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  use(req: RawRequest, res: ServerResponse, next: () => void): void {
    const requestId = String(req.id ?? req.headers['x-request-id'] ?? '');
    res.setHeader('x-request-id', requestId);
    const ua = req.headers['user-agent'];
    requestContext.run(
      {
        requestId,
        actorType: 'member',
        ip: req.socket.remoteAddress,
        userAgent: typeof ua === 'string' ? ua.slice(0, 500) : undefined,
      },
      next,
    );
  }
}
