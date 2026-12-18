import type { PipelineDto, PipelineStageDto, StageCategory } from '@crm/contracts';
import type { Pipeline, PipelineStage } from '@crm/db';
import { newId } from '@crm/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';

/** Pipeline inicial, aprobado el 2026-12-17. También lo crea la migración de E5. */
export const DEFAULT_STAGES: {
  name: { es: string; en: string };
  category: StageCategory;
  probability: number;
  stallAfterDays: number | null;
  isCommit: boolean;
  color: string;
}[] = [
  {
    name: { es: 'Calificación', en: 'Qualification' },
    category: 'open',
    probability: 10,
    stallAfterDays: 14,
    isCommit: false,
    color: 'blue',
  },
  {
    name: { es: 'Necesidad confirmada', en: 'Needs confirmed' },
    category: 'open',
    probability: 30,
    stallAfterDays: 21,
    isCommit: false,
    color: 'cyan',
  },
  {
    name: { es: 'Propuesta enviada', en: 'Proposal sent' },
    category: 'open',
    probability: 60,
    stallAfterDays: 21,
    isCommit: false,
    color: 'violet',
  },
  {
    name: { es: 'Negociación', en: 'Negotiation' },
    category: 'open',
    probability: 80,
    stallAfterDays: 14,
    isCommit: true,
    color: 'orange',
  },
  {
    name: { es: 'Ganada', en: 'Won' },
    category: 'won',
    probability: 100,
    stallAfterDays: null,
    isCommit: false,
    color: 'teal',
  },
  {
    name: { es: 'Perdida', en: 'Lost' },
    category: 'lost',
    probability: 0,
    stallAfterDays: null,
    isCommit: false,
    color: 'gray',
  },
];

export const toStageDto = (s: PipelineStage): PipelineStageDto => ({
  id: s.id,
  name: s.name as PipelineStageDto['name'],
  sort: s.sort,
  category: s.category,
  probability: s.probability,
  stallAfterDays: s.stallAfterDays,
  isCommit: s.isCommit,
  color: s.color as PipelineStageDto['color'],
  isArchived: s.archivedAt !== null,
  version: s.version,
});

export const toPipelineDto = (
  p: Pipeline & { stages: PipelineStage[]; teams: { teamId: string }[] },
): PipelineDto => ({
  id: p.id,
  name: p.name as PipelineDto['name'],
  sort: p.sort,
  isDefault: p.isDefault,
  isArchived: p.archivedAt !== null,
  teamIds: p.teams.map((t) => t.teamId).sort(),
  stages: [...p.stages].sort((a, b) => a.sort - b.sort).map(toStageDto),
  version: p.version,
});

/** Todos los pipelines, en orden, con sus etapas y equipos. */
export async function loadPipelines(tx: Tx): Promise<PipelineDto[]> {
  const rows = await tx.pipeline.findMany({
    orderBy: [{ sort: 'asc' }, { id: 'asc' }],
    include: { stages: true, teams: { select: { teamId: true } } },
  });
  return rows.map(toPipelineDto);
}

/** Crea el pipeline inicial si la organización no tiene ninguno. Idempotente. */
export async function ensurePipeline(tx: Tx): Promise<void> {
  if ((await tx.pipeline.count()) > 0) return;
  const organizationId = currentOrganizationId();
  const pipelineId = newId();
  await tx.pipeline.create({
    data: {
      id: pipelineId,
      organizationId,
      name: { es: 'Ventas', en: 'Sales' },
      isDefault: true,
      sort: 1,
    },
  });
  await tx.pipelineStage.createMany({
    data: DEFAULT_STAGES.map((s, i) => ({
      id: newId(),
      organizationId,
      pipelineId,
      ...s,
      sort: i + 1,
    })),
  });
}
