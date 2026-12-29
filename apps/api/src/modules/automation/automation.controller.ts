import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ActivateRuleSchema,
  AutomationRuleQuerySchema,
  AutomationRunQuerySchema,
  EnrollmentQuerySchema,
  EnrollSchema,
  SaveAutomationRuleSchema,
  SavePoolSchema,
  SaveSequenceSchema,
  SequenceStatusInputSchema,
  TestRuleSchema,
  type SaveAutomationRule,
  type SavePool,
  type SaveSequence,
} from '@crm/contracts';
import { z } from 'zod';
import { AnyMember, RequirePermission } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { PoolsService } from './pools.service';
import { RulesService } from './rules.service';
import { RunsService } from './runs.service';
import { SequencesService } from './sequences.service';

const Id = new ZodPipe(z.string().uuid());

/** Automatizaciones (M13, E11). Las rutas fijas van antes que las de `:id`. */
@Controller('automations')
export class AutomationRulesController {
  constructor(private readonly rules: RulesService) {}

  @Get('rules')
  @RequirePermission('automations.view')
  list(
    @Query(new ZodPipe(AutomationRuleQuerySchema)) query: z.infer<typeof AutomationRuleQuerySchema>,
  ) {
    return this.rules.list(query);
  }

  @Post('rules')
  @RequirePermission('automations.manage')
  create(@Body(new ZodPipe(SaveAutomationRuleSchema)) body: SaveAutomationRule) {
    return this.rules.create(body);
  }

  @Post('rules/test')
  @HttpCode(200)
  @RequirePermission('automations.manage')
  test(@Body(new ZodPipe(TestRuleSchema)) body: z.infer<typeof TestRuleSchema>) {
    return this.rules.test(body.rule, body.recordId);
  }

  @Get('rules/:id')
  @RequirePermission('automations.view')
  get(@Param('id', Id) id: string) {
    return this.rules.get(id);
  }

  @Put('rules/:id')
  @RequirePermission('automations.manage')
  update(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(SaveAutomationRuleSchema)) body: SaveAutomationRule,
  ) {
    return this.rules.update(id, body);
  }

  @Delete('rules/:id')
  @HttpCode(204)
  @RequirePermission('automations.manage')
  delete(@Param('id', Id) id: string) {
    return this.rules.delete(id);
  }

  @Get('rules/:id/impact')
  @RequirePermission('automations.manage')
  impact(@Param('id', Id) id: string) {
    return this.rules.impact(id);
  }

  @Post('rules/:id/activate')
  @HttpCode(200)
  @RequirePermission('automations.manage')
  activate(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(ActivateRuleSchema)) body: { version: number },
  ) {
    return this.rules.activate(id, body.version);
  }

  @Post('rules/:id/pause')
  @HttpCode(200)
  @RequirePermission('automations.manage')
  pause(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(ActivateRuleSchema)) body: { version: number },
  ) {
    return this.rules.pause(id, body.version);
  }
}

@Controller('automations/runs')
export class AutomationRunsController {
  constructor(private readonly runs: RunsService) {}

  @Get()
  @RequirePermission('automations.view')
  list(
    @Query(new ZodPipe(AutomationRunQuerySchema)) query: z.infer<typeof AutomationRunQuerySchema>,
  ) {
    return this.runs.list(query);
  }

  @Get(':id')
  @RequirePermission('automations.view')
  get(@Param('id', Id) id: string) {
    return this.runs.get(id);
  }

  @Post(':id/retry')
  @HttpCode(200)
  @RequirePermission('automations.manage')
  retry(@Param('id', Id) id: string) {
    return this.runs.retry(id);
  }
}

@Controller('automations/sequences')
export class SequencesController {
  constructor(private readonly sequences: SequencesService) {}

  @Get()
  @RequirePermission('automations.view')
  list() {
    return this.sequences.list();
  }

  @Post()
  @RequirePermission('automations.manage')
  create(@Body(new ZodPipe(SaveSequenceSchema)) body: SaveSequence) {
    return this.sequences.save(null, body);
  }

  /** Inscripciones de una secuencia o de un registro (la ficha muestra las suyas). */
  @Get('enrollments')
  @AnyMember()
  enrollments(
    @Query(new ZodPipe(EnrollmentQuerySchema)) query: z.infer<typeof EnrollmentQuerySchema>,
  ) {
    return this.sequences.listEnrollments(query);
  }

  /** Inscribir desde la ficha: el servicio exige poder editar el registro. */
  @Post('enrollments')
  @AnyMember()
  enroll(@Body(new ZodPipe(EnrollSchema)) body: z.infer<typeof EnrollSchema>) {
    return this.sequences.enroll(body.sequenceId, body.recordId);
  }

  @Post('enrollments/:id/exit')
  @HttpCode(200)
  @AnyMember()
  exit(@Param('id', Id) id: string) {
    return this.sequences.exit(id);
  }

  @Get(':id')
  @RequirePermission('automations.view')
  get(@Param('id', Id) id: string) {
    return this.sequences.get(id);
  }

  @Put(':id')
  @RequirePermission('automations.manage')
  update(@Param('id', Id) id: string, @Body(new ZodPipe(SaveSequenceSchema)) body: SaveSequence) {
    return this.sequences.save(id, body);
  }

  @Patch(':id/status')
  @RequirePermission('automations.manage')
  status(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(SequenceStatusInputSchema)) body: z.infer<typeof SequenceStatusInputSchema>,
  ) {
    return this.sequences.setStatus(id, body.status, body.version);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('automations.manage')
  delete(@Param('id', Id) id: string) {
    return this.sequences.delete(id);
  }
}

@Controller('automations/pools')
export class AssignmentPoolsController {
  constructor(private readonly pools: PoolsService) {}

  @Get()
  @RequirePermission('automations.view')
  list() {
    return this.pools.list();
  }

  @Post()
  @RequirePermission('automations.manage')
  create(@Body(new ZodPipe(SavePoolSchema)) body: SavePool) {
    return this.pools.save(null, body);
  }

  @Put(':id')
  @RequirePermission('automations.manage')
  update(@Param('id', Id) id: string, @Body(new ZodPipe(SavePoolSchema)) body: SavePool) {
    return this.pools.save(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('automations.manage')
  delete(@Param('id', Id) id: string) {
    return this.pools.delete(id);
  }
}
