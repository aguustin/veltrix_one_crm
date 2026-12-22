import type { Tx } from '../../core/db/prisma.service';
import { labelOf } from '../catalog/pricing';

/** Nombres para las filas de los reportes, ya en el idioma pedido. */
export class Labels {
  private members = new Map<string, { name: string; active: boolean }>();
  private teams = new Map<string, { name: string; active: boolean }>();
  private stages = new Map<
    string,
    { name: string; pipelineId: string; sort: number; category: string }
  >();
  private pipelines = new Map<string, { name: string; sort: number }>();
  private values = new Map<string, string>();

  constructor(
    private readonly tx: Tx,
    private readonly locale: string,
  ) {}

  async load(ids: {
    members?: Iterable<string | null>;
    teams?: Iterable<string | null>;
    values?: Iterable<string | null>;
  }): Promise<this> {
    const clean = (v?: Iterable<string | null>) => [
      ...new Set([...(v ?? [])].filter((x): x is string => !!x)),
    ];
    const [members, teams, values, stages] = await Promise.all([
      this.tx.member.findMany({
        where: { id: { in: clean(ids.members) } },
        select: { id: true, displayName: true, status: true },
      }),
      this.tx.team.findMany({
        where: { id: { in: clean(ids.teams) } },
        select: { id: true, name: true, isActive: true },
      }),
      this.tx.listValue.findMany({
        where: { id: { in: clean(ids.values) } },
        select: { id: true, label: true },
      }),
      this.stages.size
        ? Promise.resolve(null)
        : this.tx.pipelineStage.findMany({
            select: {
              id: true,
              name: true,
              pipelineId: true,
              sort: true,
              category: true,
              pipeline: { select: { name: true, sort: true } },
            },
          }),
    ]);
    for (const m of members)
      this.members.set(m.id, { name: m.displayName, active: m.status === 'active' });
    for (const t of teams) this.teams.set(t.id, { name: t.name, active: t.isActive });
    for (const v of values) this.values.set(v.id, labelOf(v.label, this.locale));
    for (const s of stages ?? []) {
      this.stages.set(s.id, {
        name: labelOf(s.name, this.locale),
        pipelineId: s.pipelineId,
        sort: s.sort,
        category: s.category,
      });
      this.pipelines.set(s.pipelineId, {
        name: labelOf(s.pipeline.name, this.locale),
        sort: s.pipeline.sort,
      });
    }
    return this;
  }

  member = (id: string | null) => (id ? this.members.get(id) : undefined);
  team = (id: string | null) => (id ? this.teams.get(id) : undefined);
  value = (id: string | null) => (id ? (this.values.get(id) ?? null) : null);
  stage = (id: string) => this.stages.get(id);
  pipeline = (id: string) => this.pipelines.get(id);

  /** Etapa con su pipeline delante cuando el reporte mezcla pipelines. */
  stageLabel(id: string, withPipeline: boolean): string | null {
    const s = this.stages.get(id);
    if (!s) return null;
    return withPipeline ? `${this.pipelines.get(s.pipelineId)?.name ?? ''} · ${s.name}` : s.name;
  }

  /** Orden de pipeline y etapa. */
  stageOrder(id: string): [number, number] {
    const s = this.stages.get(id);
    return s ? [this.pipelines.get(s.pipelineId)?.sort ?? 0, s.sort] : [0, 0];
  }
}
