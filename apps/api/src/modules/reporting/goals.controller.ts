import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import {
  CreateGoalSchema,
  GoalListQuerySchema,
  UpdateGoalSchema,
  type GoalListQuery,
} from '@crm/contracts';
import { z } from 'zod';
import { RequirePermission } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { GoalsService } from './goals.service';

const Id = new ZodPipe(z.string().uuid());

/** Objetivos (M09, E12). El alcance de `goals.view` decide qué objetivos se ven. */
@Controller('goals')
export class GoalsController {
  constructor(private readonly goals: GoalsService) {}

  @Get()
  @RequirePermission('goals.view')
  list(@Query(new ZodPipe(GoalListQuerySchema)) query: GoalListQuery) {
    return this.goals.list(query);
  }

  @Get(':id')
  @RequirePermission('goals.view')
  get(@Param('id', Id) id: string) {
    return this.goals.get(id);
  }

  @Post()
  @RequirePermission('goals.create')
  async create(@Body(new ZodPipe(CreateGoalSchema)) body: z.output<typeof CreateGoalSchema>) {
    return { items: await this.goals.create(body) };
  }

  @Put(':id')
  @RequirePermission('goals.edit')
  update(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(UpdateGoalSchema)) body: z.output<typeof UpdateGoalSchema>,
  ) {
    return this.goals.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('goals.delete')
  delete(@Param('id', Id) id: string) {
    return this.goals.delete(id);
  }
}
