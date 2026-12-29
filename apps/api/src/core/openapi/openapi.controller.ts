import { Controller, Get, Inject } from '@nestjs/common';
import { Public } from '../auth/public.decorator';
import { ENV } from '../config/config.module';
import type { Env } from '../config/env';
import { buildOpenApiDocument } from './openapi';

@Public()
@Controller()
export class OpenApiController {
  private readonly document: object;

  constructor(@Inject(ENV) env: Env) {
    this.document = buildOpenApiDocument({ tokenUrl: env.PUBLIC_API_TOKEN_URL });
  }

  @Get('openapi.json')
  get(): object {
    return this.document;
  }
}
