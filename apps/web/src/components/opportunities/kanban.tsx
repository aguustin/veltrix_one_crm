'use client';

import type {
  OpportunityBoard,
  OpportunityPage,
  OpportunityRow,
  PipelineDto,
  PipelineStageDto,
} from '@crm/contracts';
import {
  Button,
  IconButton,
  Menu,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  Skeleton,
  cn,
} from '@crm/ui';
import { useQueryClient } from '@tanstack/react-query';
import { MoreHorizontal, ThumbsDown, Trophy } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { Member } from '@/components/customers/bits';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import {
  boardKey,
  openStages,
  opportunityHref,
  refreshOpportunities,
  useBoard,
  type BoardQuery,
} from '@/lib/opportunities';
import { useWithRequirements } from '@/components/requirements-gate';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';
import { useLabel } from '@/lib/use-label';
import { Amount, Signals, TotalsLine } from './bits';
import { LoseDialog, WinDialog } from './dialogs';

const PER_STAGE = 30;

/** Columna de destino: una etapa abierta o una de las zonas de cierre. */
type Target = { kind: 'stage'; stage: PipelineStageDto } | { kind: 'won' } | { kind: 'lost' };

/**
 * Kanban por etapa abierta (docs/ux-ui.md §7.4). Se arrastra con el mouse o con el teclado (Espacio
 * toma la tarjeta, flechas eligen la columna, Enter suelta, Escape cancela); el menú de cada
 * tarjeta hace lo mismo. Soltar en Ganada o Perdida abre su diálogo.
 */
export function OpportunityKanban({
  pipeline,
  query,
}: {
  pipeline: PipelineDto;
  query: BoardQuery;
}) {
  const t = useTranslations('opportunities');
  const label = useLabel();
  const client = useQueryClient();
  const { can } = useSession();
  const { showError } = useErrors();
  const withRequirements = useWithRequirements();
  const board = useBoard(query);
  const stages = openStages(pipeline);
  const targets: Target[] = useMemo(
    () => [
      ...stages.map((stage) => ({ kind: 'stage' as const, stage })),
      { kind: 'won' as const },
      { kind: 'lost' as const },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pipeline],
  );
  const [over, setOver] = useState<string | null>(null);
  const [grabbed, setGrabbed] = useState<{ row: OpportunityRow; index: number } | null>(null);
  const [announce, setAnnounce] = useState('');
  const [closing, setClosing] = useState<{ row: OpportunityRow; as: 'won' | 'lost' } | null>(null);
  const editable = can('opportunities.edit');
  const targetName = (target: Target) =>
    target.kind === 'stage' ? label(target.stage.name) : t(target.kind === 'won' ? 'won' : 'lost');
  const targetId = (target: Target) => (target.kind === 'stage' ? target.stage.id : target.kind);

  /** Mueve en el tablero en caché y vuelve atrás si la API lo rechaza. */
  const moveTo = async (row: OpportunityRow, target: Target) => {
    if (target.kind !== 'stage') {
      setClosing({ row, as: target.kind });
      return;
    }
    if (row.stageId === target.stage.id) return;
    const key = boardKey(query);
    const before = client.getQueryData<OpportunityBoard>(key);
    if (before)
      client.setQueryData<OpportunityBoard>(key, {
        ...before,
        stages: before.stages.map((s) => {
          if (s.stageId === row.stageId)
            return {
              ...s,
              items: s.items.filter((x) => x.id !== row.id),
              totals: { ...s.totals, count: s.totals.count - 1 },
            };
          if (s.stageId === target.stage.id)
            return {
              ...s,
              items: [{ ...row, stageId: target.stage.id }, ...s.items],
              totals: { ...s.totals, count: s.totals.count + 1 },
            };
          return s;
        }),
      });
    try {
      await withRequirements('opportunity', row.id, (version) =>
        api(`opportunities/${row.id}/stage`, {
          method: 'POST',
          body: { stageId: target.stage.id, version: version ?? row.version },
        }),
      );
      setAnnounce(t('kanban.moved', { name: row.name, stage: label(target.stage.name) }));
    } catch (error) {
      if (before) client.setQueryData(key, before);
      setAnnounce(t('kanban.moveFailed', { name: row.name }));
      showError(error);
    } finally {
      void refreshOpportunities(client, row.id);
    }
  };

  const onKey = (row: OpportunityRow, e: React.KeyboardEvent) => {
    // Las teclas del menú de la tarjeta no la toman.
    if (!editable || e.target !== e.currentTarget) return;
    if (!grabbed) {
      if (e.key === ' ') {
        e.preventDefault();
        const index = targets.findIndex((x) => x.kind === 'stage' && x.stage.id === row.stageId);
        setGrabbed({ row, index });
        setAnnounce(t('kanban.grabbed', { name: row.name, stage: targetName(targets[index]!) }));
      }
      return;
    }
    if (grabbed.row.id !== row.id) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const index = Math.min(
        targets.length - 1,
        Math.max(0, grabbed.index + (e.key === 'ArrowRight' ? 1 : -1)),
      );
      setGrabbed({ row, index });
      setAnnounce(t('kanban.over', { stage: targetName(targets[index]!) }));
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const target = targets[grabbed.index]!;
      setGrabbed(null);
      void moveTo(row, target);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setGrabbed(null);
      setAnnounce(t('kanban.cancelled', { name: row.name }));
    }
  };

  const dropProps = (target: Target) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!editable) return;
      e.preventDefault();
      setOver(targetId(target));
    },
    onDragLeave: () => setOver((x) => (x === targetId(target) ? null : x)),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      setOver(null);
      const id = e.dataTransfer.getData('text/plain');
      const row = board.data?.stages.flatMap((s) => s.items).find((x) => x.id === id);
      if (row) void moveTo(row, target);
    },
  });
  const highlighted = (target: Target, i: number) =>
    over === targetId(target) || grabbed?.index === i;

  return (
    <>
      <p className="sr-only" aria-live="assertive">
        {announce}
      </p>
      <p className="sr-only" id="kanban-help">
        {t('kanban.help')}
      </p>
      <div
        className="flex min-h-0 flex-1 gap-3 overflow-x-auto pb-2"
        role="list"
        aria-label={t('board')}
      >
        {targets.map((target, i) => {
          // Ganada y Perdida, apiladas en una sola columna para que ambas queden a la vista.
          if (target.kind === 'lost') return null;
          if (target.kind === 'won')
            return (
              <div key="closing" role="listitem" className="flex w-40 shrink-0 flex-col gap-3">
                {[target, targets[i + 1]!].map((zone, j) => (
                  <section
                    key={zone.kind}
                    aria-label={targetName(zone)}
                    {...dropProps(zone)}
                    className={cn(
                      'border-line-strong flex min-h-32 flex-1 flex-col items-center justify-center gap-2 rounded-md border-2 border-dashed p-2 text-center text-sm',
                      highlighted(zone, i + j) && 'ring-accent ring-2',
                      zone.kind === 'won' ? 'text-ok' : 'text-danger',
                    )}
                  >
                    {zone.kind === 'won' ? (
                      <Trophy size={20} aria-hidden />
                    ) : (
                      <ThumbsDown size={20} aria-hidden />
                    )}
                    <span>{t('kanban.dropTo', { stage: targetName(zone) })}</span>
                  </section>
                ))}
              </div>
            );
          const column = board.data?.stages.find((s) => s.stageId === target.stage.id);
          return (
            <section
              key={target.stage.id}
              role="listitem"
              aria-label={label(target.stage.name)}
              {...dropProps(target)}
              className={cn(
                'bg-sunken flex w-72 shrink-0 flex-col gap-2 rounded-md p-2',
                highlighted(target, i) && 'ring-accent ring-2',
              )}
            >
              <header className="flex flex-col gap-0.5 px-1">
                <h3 className="flex items-center justify-between text-sm font-semibold">
                  <span className="truncate">{label(target.stage.name)}</span>
                  <span className="text-ink-3 text-xs font-normal">
                    {column ? column.totals.count : null}
                  </span>
                </h3>
                {column ? <TotalsLine totals={column.totals} /> : null}
              </header>
              {board.isPending ? (
                <Skeleton className="h-20" />
              ) : column ? (
                <Column
                  key={board.dataUpdatedAt}
                  query={query}
                  stageId={target.stage.id}
                  items={column.items}
                  nextCursor={column.nextCursor}
                  render={(row) => (
                    <Card
                      key={row.id}
                      row={row}
                      editable={editable}
                      grabbed={grabbed?.row.id === row.id}
                      targets={targets}
                      targetName={targetName}
                      onMove={(x) => void moveTo(row, x)}
                      onKeyDown={(e) => onKey(row, e)}
                    />
                  )}
                />
              ) : null}
            </section>
          );
        })}
      </div>
      {closing?.as === 'won' ? (
        <WinDialog opportunity={closing.row} onClose={() => setClosing(null)} />
      ) : closing?.as === 'lost' ? (
        <LoseDialog opportunity={closing.row} onClose={() => setClosing(null)} />
      ) : null}
    </>
  );
}

/** Primera página del tablero y, a pedido, las siguientes de esa etapa. */
function Column({
  query,
  stageId,
  items,
  nextCursor,
  render,
}: {
  query: BoardQuery;
  stageId: string;
  items: OpportunityRow[];
  nextCursor: string | null;
  render: (row: OpportunityRow) => React.ReactNode;
}) {
  const t = useTranslations('opportunities');
  const { showError } = useErrors();
  const [more, setMore] = useState<OpportunityRow[]>([]);
  const [cursor, setCursor] = useState(nextCursor);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    setMore([]);
    setCursor(nextCursor);
  }, [nextCursor]);
  const load = async () => {
    if (!cursor) return;
    setLoading(true);
    try {
      const page = await api<OpportunityPage>('opportunities/query', {
        method: 'POST',
        body: {
          ...query,
          filters: [...query.filters, { field: 'stageId', op: 'eq', value: [stageId] }],
          cursor,
          limit: PER_STAGE,
        },
      });
      setMore((x) => [...x, ...page.items]);
      setCursor(page.nextCursor);
    } catch (error) {
      showError(error);
    } finally {
      setLoading(false);
    }
  };
  const seen = new Set(items.map((x) => x.id));
  return (
    <>
      {items.map(render)}
      {more.filter((x) => !seen.has(x.id)).map(render)}
      {cursor ? (
        <Button size="sm" variant="tertiary" loading={loading} onClick={() => void load()}>
          {t('kanban.loadMore')}
        </Button>
      ) : null}
    </>
  );
}

function Card({
  row,
  editable,
  grabbed,
  targets,
  targetName,
  onMove,
  onKeyDown,
}: {
  row: OpportunityRow;
  editable: boolean;
  grabbed: boolean;
  targets: Target[];
  targetName: (t: Target) => string;
  onMove: (target: Target) => void;
  onKeyDown: (e: React.KeyboardEvent) => void;
}) {
  const t = useTranslations('opportunities');
  const format = useFormat();
  return (
    <article
      draggable={editable}
      tabIndex={0}
      aria-describedby="kanban-help"
      aria-label={row.name}
      onKeyDown={onKeyDown}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', row.id);
        e.dataTransfer.effectAllowed = 'move';
      }}
      className={cn(
        'bg-raised border-line focus-visible:ring-accent flex flex-col gap-1.5 rounded-md border p-2.5 text-sm shadow-xs outline-none focus-visible:ring-2',
        editable && 'cursor-grab active:cursor-grabbing',
        grabbed && 'ring-accent rotate-1 ring-2',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <Link
          href={opportunityHref(row.id)}
          tabIndex={-1}
          className="hover:text-accent-ink min-w-0 font-medium hover:underline"
        >
          <span className="line-clamp-2">{row.name}</span>
        </Link>
        {editable ? (
          <Menu
            trigger={
              <IconButton icon={MoreHorizontal} size="sm" label={t('moveTo', { name: row.name })} />
            }
          >
            <MenuLabel>{t('moveToLabel')}</MenuLabel>
            {targets
              .filter((x) => x.kind === 'stage' && x.stage.id !== row.stageId)
              .map((x) => (
                <MenuItem key={x.kind === 'stage' ? x.stage.id : x.kind} onSelect={() => onMove(x)}>
                  {targetName(x)}
                </MenuItem>
              ))}
            <MenuSeparator />
            <MenuItem icon={Trophy} onSelect={() => onMove({ kind: 'won' })}>
              {t('win')}
            </MenuItem>
            <MenuItem icon={ThumbsDown} onSelect={() => onMove({ kind: 'lost' })}>
              {t('lose')}
            </MenuItem>
          </Menu>
        ) : null}
      </div>
      <span className="text-ink-2 truncate">{row.party.name}</span>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Amount row={row} />
        {row.expectedCloseDate ? (
          <span className="text-ink-2 text-xs">{format.day(row.expectedCloseDate)}</span>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Member member={row.owner} />
        <Signals row={row} />
      </div>
    </article>
  );
}
