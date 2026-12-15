import { Controller, Get, Module, Query } from '@nestjs/common';
import { z } from 'zod';
import { AnyMember } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { AccessModule } from '../access/access.module';
import { SearchService } from './search.service';

const SearchQuery = z.object({ q: z.string().trim().min(2).max(200) });

@Controller('search')
export class SearchController {
  constructor(private readonly service: SearchService) {}

  /** Cada tipo de registro aplica su propio permiso de lectura. */
  @Get()
  @AnyMember()
  search(@Query(new ZodPipe(SearchQuery)) query: z.infer<typeof SearchQuery>) {
    return this.service.search(query.q);
  }
}

@Module({
  imports: [AccessModule],
  controllers: [SearchController],
  providers: [SearchService],
  exports: [SearchService],
})
export class SearchModule {}
