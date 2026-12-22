'use client';

import {
  CreateStageSchema,
  type CategoryColor,
  type PipelineDto,
  type PipelineStageDto,
} from '@crm/contracts';
import {
  Badge,
  Button,
  CategoryBadge,
  Checkbox,
  Dialog,
  Field,
  IconButton,
  Input,
  Menu,
  MenuItem,
  MenuSeparator,
  MultiSelect,
  PageHeader,
  Select,
  Skeleton,
  cn,
  toast,
  type Category,
} from '@crm/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  Archive,
  ArchiveRestore,
  Copy,
  Ellipsis,
  Pencil,
  Plus,
  Star,
  Trash2,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { LoadError } from '@/components/load-error';
import { api } from '@/lib/client-api';
import { useLookups } from '@/lib/customers';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';
import { useFormErrors } from '@/lib/use-form-errors';
import { useLabel } from '@/lib/use-label';
import { ColorPicker } from './color-picker';
import { FieldHelp } from '@/components/help/help';

type Usage = { pipelines: Record<string, number>; stages: Record<string, number> };
type List = { items: PipelineDto[]; open: Usage };
type Editing =
  | { kind: 'pipeline'; pipeline: PipelineDto | null; copyFrom?: PipelineDto }
  | { kind: 'stage'; pipeline: PipelineDto; stage: PipelineStageDto | null }
  | { kind: 'deleteStage'; pipeline: PipelineDto; stage: PipelineStageDto }
  | { kind: 'archive'; pipeline: PipelineDto }
  | null;

const open = (p: PipelineDto | undefined) =>
  (p?.stages ?? []).filter((s) => s.category === 'open' && !s.isArchived);

/**
 * Pipelines y etapas (Configuración › Pipelines). Las etapas abiertas se ordenan y tienen
 * probabilidad, días para estancarse y si cuentan como compromiso; Ganada y Perdida son fijas.
 */
export function PipelinesPage() {
  const t = useTranslations();
  const label = useLabel();
  const client = useQueryClient();
  const { showError } = useErrors();
  const list = useQuery({
    queryKey: ['settings', 'pipelines'],
    queryFn: () => api<List>('settings/pipelines'),
  });
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing>(null);
  const refresh = () =>
    Promise.all(
      [['settings', 'pipelines'], ['lookups'], ['opportunities']].map((queryKey) =>
        client.invalidateQueries({ queryKey }),
      ),
    );
  const mutate = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) =>
      api(`settings/pipelines/${path}`, {
        method: path.includes('/') || path === 'reorder' ? 'POST' : 'PATCH',
        body,
      }),
    onSuccess: () => toast({ title: t('pipelines.saved') }),
    onError: showError,
    onSettled: refresh,
  });

  const items = list.data?.items ?? [];
  const usage = list.data?.open ?? { pipelines: {}, stages: {} };
  const pipeline = items.find((p) => p.id === selected) ?? items.find((p) => !p.isArchived);
  const swap = <T extends { id: string }>(arr: T[], i: number, delta: number) => {
    const next = [...arr];
    const j = i + delta;
    if (j < 0 || j >= next.length) return null;
    [next[i], next[j]] = [next[j]!, next[i]!];
    return next.map((x) => x.id);
  };

  return (
    <>
      <PageHeader
        title={t('settings.pipelines')}
        description={t('pipelines.description')}
        actions={
          <Button
            variant="primary"
            icon={Plus}
            onClick={() => setEditing({ kind: 'pipeline', pipeline: null })}
          >
            {t('pipelines.new')}
          </Button>
        }
      />
      {list.error ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : list.isPending ? (
        <Skeleton className="h-64" />
      ) : (
        <div className="grid max-w-5xl gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
          <nav aria-label={t('settings.pipelines')}>
            <ul className="border-line-strong divide-line divide-y rounded-md border">
              {items.map((p, i) => (
                <li key={p.id} className="flex items-center gap-1 pr-1">
                  <button
                    type="button"
                    aria-current={p.id === pipeline?.id ? 'true' : undefined}
                    onClick={() => setSelected(p.id)}
                    className={cn(
                      'flex min-w-0 flex-1 flex-col items-start px-3 py-2 text-left text-sm',
                      p.id === pipeline?.id && 'bg-selected font-medium',
                    )}
                  >
                    <span className="flex items-center gap-1.5">
                      <span className="truncate">{label(p.name)}</span>
                      {p.isDefault ? <Star size={12} aria-label={t('pipelines.default')} /> : null}
                    </span>
                    <span className="text-ink-3 text-xs">
                      {p.isArchived
                        ? t('pipelines.archived')
                        : t('pipelines.openCount', { count: usage.pipelines[p.id] ?? 0 })}
                    </span>
                  </button>
                  <IconButton
                    icon={ArrowUp}
                    size="sm"
                    label={t('pipelines.up', { name: label(p.name) })}
                    disabled={i === 0 || mutate.isPending}
                    onClick={() => {
                      const ids = swap(items, i, -1);
                      if (ids) mutate.mutate({ path: 'reorder', body: { ids } });
                    }}
                  />
                  <IconButton
                    icon={ArrowDown}
                    size="sm"
                    label={t('pipelines.down', { name: label(p.name) })}
                    disabled={i === items.length - 1 || mutate.isPending}
                    onClick={() => {
                      const ids = swap(items, i, 1);
                      if (ids) mutate.mutate({ path: 'reorder', body: { ids } });
                    }}
                  />
                </li>
              ))}
            </ul>
          </nav>
          {pipeline ? (
            <PipelineEditor
              pipeline={pipeline}
              usage={usage}
              busy={mutate.isPending}
              onEdit={setEditing}
              onMutate={(path, body) => mutate.mutate({ path, body })}
              swap={swap}
            />
          ) : null}
        </div>
      )}
      {editing?.kind === 'pipeline' ? (
        <PipelineDialog
          pipeline={editing.pipeline}
          copyFrom={editing.copyFrom}
          onClose={() => setEditing(null)}
          onSaved={async (p) => {
            await refresh();
            setSelected(p.id);
          }}
        />
      ) : editing?.kind === 'stage' ? (
        <StageDialog
          pipeline={editing.pipeline}
          stage={editing.stage}
          onClose={() => setEditing(null)}
          onSaved={refresh}
        />
      ) : editing?.kind === 'deleteStage' ? (
        <DeleteStageDialog
          pipeline={editing.pipeline}
          stage={editing.stage}
          openCount={usage.stages[editing.stage.id] ?? 0}
          onClose={() => setEditing(null)}
          onSaved={refresh}
        />
      ) : editing?.kind === 'archive' ? (
        <ArchiveDialog
          pipeline={editing.pipeline}
          pipelines={items}
          openCount={usage.pipelines[editing.pipeline.id] ?? 0}
          onClose={() => setEditing(null)}
          onSaved={refresh}
        />
      ) : null}
    </>
  );
}

function PipelineEditor({
  pipeline: p,
  usage,
  busy,
  onEdit,
  onMutate,
  swap,
}: {
  pipeline: PipelineDto;
  usage: Usage;
  busy: boolean;
  onEdit: (e: Editing) => void;
  onMutate: (path: string, body?: unknown) => void;
  swap: <T extends { id: string }>(arr: T[], i: number, delta: number) => string[] | null;
}) {
  const t = useTranslations();
  const label = useLabel();
  const format = useFormat();
  const { data: lookups } = useLookups();
  const stages = open(p);
  const closing = p.stages.filter((s) => s.category !== 'open');
  const teams = (lookups?.teams ?? []).filter((x) => p.teamIds.includes(x.id));
  return (
    <section aria-labelledby="pipeline-title" className="flex min-w-0 flex-col gap-4">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="pipeline-title" className="flex items-center gap-2 text-lg font-semibold">
            {label(p.name)}
            {p.isDefault ? <Badge tone="accent">{t('pipelines.default')}</Badge> : null}
            {p.isArchived ? <Badge>{t('pipelines.archived')}</Badge> : null}
          </h2>
          <p className="text-ink-2 text-sm">
            {teams.length > 0
              ? t('pipelines.teams', { teams: teams.map((x) => x.name).join(', ') })
              : t('pipelines.allTeams')}
          </p>
        </div>
        <Menu trigger={<IconButton icon={Ellipsis} label={t('ui.more')} />}>
          <MenuItem icon={Pencil} onSelect={() => onEdit({ kind: 'pipeline', pipeline: p })}>
            {t('common.edit')}
          </MenuItem>
          <MenuItem
            icon={Copy}
            onSelect={() => onEdit({ kind: 'pipeline', pipeline: null, copyFrom: p })}
          >
            {t('pipelines.duplicate')}
          </MenuItem>
          {!p.isDefault && !p.isArchived ? (
            <MenuItem
              icon={Star}
              onSelect={() => onMutate(p.id, { isDefault: true, version: p.version })}
            >
              {t('pipelines.makeDefault')}
            </MenuItem>
          ) : null}
          {!p.isDefault ? <MenuSeparator /> : null}
          {p.isArchived ? (
            <MenuItem icon={ArchiveRestore} onSelect={() => onMutate(`${p.id}/unarchive`)}>
              {t('pipelines.unarchive')}
            </MenuItem>
          ) : !p.isDefault ? (
            <MenuItem icon={Archive} onSelect={() => onEdit({ kind: 'archive', pipeline: p })}>
              {t('pipelines.archive')}
            </MenuItem>
          ) : null}
        </Menu>
      </header>

      <div>
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">{t('pipelines.openStages')}</h3>
          <Button
            size="sm"
            variant="tertiary"
            icon={Plus}
            onClick={() => onEdit({ kind: 'stage', pipeline: p, stage: null })}
          >
            {t('pipelines.addStage')}
          </Button>
        </div>
        <ul className="border-line-strong divide-line divide-y rounded-md border">
          {stages.map((s, i) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
              <CategoryBadge color={(s.color ?? 'gray') as Category}>{label(s.name)}</CategoryBadge>
              <span className="text-ink-2 text-sm tabular-nums">
                {format.percent(s.probability)}
              </span>
              {s.stallAfterDays ? (
                <span className="text-ink-3 text-xs">
                  {t('pipelines.stallAfter', { days: s.stallAfterDays })}
                </span>
              ) : null}
              {s.isCommit ? <Badge tone="accent">{t('pipelines.commit')}</Badge> : null}
              <span className="text-ink-3 text-xs">
                {t('pipelines.openCount', { count: usage.stages[s.id] ?? 0 })}
              </span>
              <span className="flex-1" />
              <IconButton
                icon={ArrowUp}
                size="sm"
                label={t('pipelines.up', { name: label(s.name) })}
                disabled={i === 0 || busy}
                onClick={() => {
                  const ids = swap(stages, i, -1);
                  if (ids) onMutate(`${p.id}/stages/reorder`, { ids });
                }}
              />
              <IconButton
                icon={ArrowDown}
                size="sm"
                label={t('pipelines.down', { name: label(s.name) })}
                disabled={i === stages.length - 1 || busy}
                onClick={() => {
                  const ids = swap(stages, i, 1);
                  if (ids) onMutate(`${p.id}/stages/reorder`, { ids });
                }}
              />
              <Menu trigger={<IconButton icon={Ellipsis} size="sm" label={t('ui.more')} />}>
                <MenuItem
                  icon={Pencil}
                  onSelect={() => onEdit({ kind: 'stage', pipeline: p, stage: s })}
                >
                  {t('common.edit')}
                </MenuItem>
                {stages.length > 1 ? (
                  <MenuItem
                    icon={Trash2}
                    danger
                    onSelect={() => onEdit({ kind: 'deleteStage', pipeline: p, stage: s })}
                  >
                    {t('pipelines.deleteStage')}
                  </MenuItem>
                ) : null}
              </Menu>
            </li>
          ))}
        </ul>
      </div>

      <div>
        <h3 className="mb-2 text-sm font-semibold">{t('pipelines.closingStages')}</h3>
        <ul className="border-line-strong divide-line divide-y rounded-md border">
          {closing.map((s) => (
            <li key={s.id} className="flex items-center gap-3 px-3 py-2">
              <Badge tone={s.category === 'won' ? 'ok' : 'danger'}>{label(s.name)}</Badge>
              <span className="text-ink-2 text-sm tabular-nums">
                {format.percent(s.probability)}
              </span>
              <span className="flex-1" />
              <IconButton
                icon={Pencil}
                size="sm"
                label={`${t('common.edit')}: ${label(s.name)}`}
                onClick={() => onEdit({ kind: 'stage', pipeline: p, stage: s })}
              />
            </li>
          ))}
        </ul>
      </div>

      <Preview pipeline={p} />
    </section>
  );
}

/** Así se verán las columnas del tablero. */
function Preview({ pipeline }: { pipeline: PipelineDto }) {
  const t = useTranslations('pipelines');
  const label = useLabel();
  const format = useFormat();
  return (
    <div>
      <h3 className="mb-2 text-sm font-semibold">{t('preview')}</h3>
      <div className="flex gap-2 overflow-x-auto pb-1" aria-hidden>
        {open(pipeline).map((s) => (
          <div key={s.id} className="bg-sunken flex w-36 shrink-0 flex-col gap-1 rounded-md p-2">
            <span className="truncate text-xs font-semibold">{label(s.name)}</span>
            <span className="text-ink-3 text-xs">{format.percent(s.probability)}</span>
            <span className="bg-raised border-line h-8 rounded-sm border" />
            <span className="bg-raised border-line h-8 rounded-sm border opacity-60" />
          </div>
        ))}
        {pipeline.stages
          .filter((s) => s.category !== 'open')
          .map((s) => (
            <div
              key={s.id}
              className={cn(
                'border-line-strong flex w-24 shrink-0 items-center justify-center rounded-md border-2 border-dashed p-2 text-xs',
                s.category === 'won' ? 'text-ok' : 'text-danger',
              )}
            >
              {label(s.name)}
            </div>
          ))}
      </div>
    </div>
  );
}

function NameFields({
  es,
  en,
  setEs,
  setEn,
  errorOf,
}: {
  es: string;
  en: string;
  setEs: (v: string) => void;
  setEn: (v: string) => void;
  errorOf: (path: string) => string | undefined;
}) {
  const t = useTranslations('pipelines');
  return (
    <>
      <Field label={t('nameEs')} required error={errorOf('name.es')}>
        <Input autoFocus maxLength={80} value={es} onChange={(e) => setEs(e.target.value)} />
      </Field>
      <Field label={t('nameEn')} error={errorOf('name.en')}>
        <Input maxLength={80} value={en} onChange={(e) => setEn(e.target.value)} />
      </Field>
    </>
  );
}

function PipelineDialog({
  pipeline,
  copyFrom,
  onClose,
  onSaved,
}: {
  pipeline: PipelineDto | null;
  copyFrom?: PipelineDto | undefined;
  onClose: () => void;
  onSaved: (p: PipelineDto) => Promise<unknown>;
}) {
  const t = useTranslations();
  const label = useLabel();
  const errors = useFormErrors();
  const { data: lookups } = useLookups();
  const [es, setEs] = useState(
    pipeline?.name.es ?? (copyFrom ? t('pipelines.copyOf', { name: label(copyFrom.name) }) : ''),
  );
  const [en, setEn] = useState(pipeline?.name.en ?? '');
  const [teamIds, setTeamIds] = useState(pipeline?.teamIds ?? copyFrom?.teamIds ?? []);
  const name = { es: es.trim(), ...(en.trim() ? { en: en.trim() } : {}) };
  const save = useMutation({
    mutationFn: () =>
      pipeline
        ? api<PipelineDto>(`settings/pipelines/${pipeline.id}`, {
            method: 'PATCH',
            body: { name, teamIds, version: pipeline.version },
          })
        : api<PipelineDto>('settings/pipelines', {
            method: 'POST',
            body: { name, teamIds, ...(copyFrom ? { copyFromId: copyFrom.id } : {}) },
          }),
    onSuccess: async (p) => {
      toast({ title: t('pipelines.saved') });
      await onSaved(p);
      onClose();
    },
    onError: errors.fromApi,
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t(pipeline ? 'pipelines.editTitle' : 'pipelines.newTitle')}
      description={pipeline ? undefined : copyFrom ? undefined : t('pipelines.newBody')}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant="primary"
            loading={save.isPending}
            disabled={!es.trim()}
            onClick={() => save.mutate()}
          >
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <NameFields es={es} en={en} setEs={setEs} setEn={setEn} errorOf={errors.errorOf} />
        <Field label={t('pipelines.teamIds')} hint={t('pipelines.teamIdsHint')}>
          <MultiSelect
            options={(lookups?.teams ?? [])
              .filter((x) => x.isActive || teamIds.includes(x.id))
              .map((x) => ({ value: x.id, label: x.name }))}
            value={teamIds}
            onChange={setTeamIds}
          />
        </Field>
      </div>
    </Dialog>
  );
}

function StageDialog({
  pipeline,
  stage,
  onClose,
  onSaved,
}: {
  pipeline: PipelineDto;
  stage: PipelineStageDto | null;
  onClose: () => void;
  onSaved: () => Promise<unknown>;
}) {
  const t = useTranslations();
  const errors = useFormErrors();
  const isOpen = !stage || stage.category === 'open';
  const [es, setEs] = useState(stage?.name.es ?? '');
  const [en, setEn] = useState(stage?.name.en ?? '');
  const [probability, setProbability] = useState(String(stage?.probability ?? 50));
  const [stall, setStall] = useState(stage?.stallAfterDays ? String(stage.stallAfterDays) : '');
  const [isCommit, setIsCommit] = useState(stage?.isCommit ?? false);
  const [color, setColor] = useState<CategoryColor | null>(stage?.color ?? 'blue');
  const name = { es: es.trim(), ...(en.trim() ? { en: en.trim() } : {}) };
  const body = isOpen
    ? {
        name,
        probability: Number(probability),
        stallAfterDays: stall.trim() ? Number(stall) : null,
        isCommit,
        color,
      }
    : { name };
  const save = useMutation({
    mutationFn: () =>
      stage
        ? api(`settings/pipelines/stages/${stage.id}`, {
            method: 'PATCH',
            body: { ...body, version: stage.version },
          })
        : api(`settings/pipelines/${pipeline.id}/stages`, { method: 'POST', body }),
    onSuccess: async () => {
      toast({ title: t('pipelines.saved') });
      await onSaved();
      onClose();
    },
    onError: errors.fromApi,
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t(stage ? 'pipelines.editStageTitle' : 'pipelines.newStageTitle')}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant="primary"
            loading={save.isPending}
            onClick={() => {
              if (stage || errors.check(CreateStageSchema, body)) save.mutate();
            }}
          >
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <NameFields es={es} en={en} setEs={setEs} setEn={setEn} errorOf={errors.errorOf} />
        {isOpen ? (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label={t('pipelines.probability')}
                help={<FieldHelp field="probability" />}
                hint={t('pipelines.probabilityHint')}
                error={errors.errorOf('probability')}
              >
                <Input
                  type="number"
                  min={0}
                  max={100}
                  value={probability}
                  onChange={(e) => setProbability(e.target.value)}
                />
              </Field>
              <Field
                label={t('pipelines.stallAfterDays')}
                help={<FieldHelp field="stalled" />}
                hint={t('pipelines.stallAfterDaysHint')}
                error={errors.errorOf('stallAfterDays')}
              >
                <Input
                  type="number"
                  min={1}
                  max={3650}
                  value={stall}
                  onChange={(e) => setStall(e.target.value)}
                />
              </Field>
            </div>
            <label className="flex items-start gap-2 text-sm">
              <Checkbox checked={isCommit} onCheckedChange={(v) => setIsCommit(v === true)} />
              <span>
                <span className="block">{t('pipelines.isCommit')}</span>
                <span className="text-ink-2 block text-xs">{t('pipelines.isCommitHint')}</span>
              </span>
            </label>
            <Field label={t('pipelines.color')}>
              <ColorPicker value={color} onChange={setColor} allowNone />
            </Field>
          </>
        ) : null}
      </div>
    </Dialog>
  );
}

/** Con oportunidades abiertas en la etapa, hay que elegir adónde pasan. */
function DeleteStageDialog({
  pipeline,
  stage,
  openCount,
  onClose,
  onSaved,
}: {
  pipeline: PipelineDto;
  stage: PipelineStageDto;
  openCount: number;
  onClose: () => void;
  onSaved: () => Promise<unknown>;
}) {
  const t = useTranslations();
  const label = useLabel();
  const { showError } = useErrors();
  const others = open(pipeline).filter((s) => s.id !== stage.id);
  const [moveTo, setMoveTo] = useState(others[0]?.id ?? '');
  const remove = useMutation({
    mutationFn: () =>
      api(`settings/pipelines/stages/${stage.id}/delete`, {
        method: 'POST',
        body: openCount > 0 ? { moveToStageId: moveTo } : {},
      }),
    onSuccess: async () => {
      toast({ title: t('pipelines.stageDeleted') });
      await onSaved();
      onClose();
    },
    onError: showError,
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('pipelines.deleteStageTitle', { name: label(stage.name) })}
      description={
        openCount > 0
          ? t('pipelines.deleteStageMove', { count: openCount })
          : t('pipelines.deleteStageBody')
      }
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant="danger"
            loading={remove.isPending}
            disabled={openCount > 0 && !moveTo}
            onClick={() => remove.mutate()}
          >
            {t('pipelines.deleteStage')}
          </Button>
        </>
      }
    >
      {openCount > 0 ? (
        <Field label={t('pipelines.moveTo')}>
          <Select value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
            {others.map((s) => (
              <option key={s.id} value={s.id}>
                {label(s.name)}
              </option>
            ))}
          </Select>
        </Field>
      ) : (
        <span />
      )}
    </Dialog>
  );
}

/** Archivar: sin abiertas, o pasándolas a otro pipeline etapa por etapa. */
function ArchiveDialog({
  pipeline,
  pipelines,
  openCount,
  onClose,
  onSaved,
}: {
  pipeline: PipelineDto;
  pipelines: PipelineDto[];
  openCount: number;
  onClose: () => void;
  onSaved: () => Promise<unknown>;
}) {
  const t = useTranslations();
  const label = useLabel();
  const { showError } = useErrors();
  const targets = pipelines.filter((p) => !p.isArchived && p.id !== pipeline.id);
  const [targetId, setTargetId] = useState(targets[0]?.id ?? '');
  const target = targets.find((p) => p.id === targetId);
  const [map, setMap] = useState<Record<string, string>>({});
  const stageFor = (id: string) => map[id] ?? open(target)[0]?.id ?? '';
  const archive = useMutation({
    mutationFn: () =>
      api(`settings/pipelines/${pipeline.id}/archive`, {
        method: 'POST',
        body: {
          version: pipeline.version,
          ...(openCount > 0
            ? {
                moveTo: {
                  pipelineId: targetId,
                  stages: Object.fromEntries(open(pipeline).map((s) => [s.id, stageFor(s.id)])),
                },
              }
            : {}),
        },
      }),
    onSuccess: async () => {
      toast({ title: t('pipelines.archivedToast') });
      await onSaved();
      onClose();
    },
    onError: showError,
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('pipelines.archiveTitle', { name: label(pipeline.name) })}
      description={
        openCount > 0
          ? t('pipelines.archiveMove', { count: openCount })
          : t('pipelines.archiveBody')
      }
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant="primary"
            loading={archive.isPending}
            disabled={openCount > 0 && !target}
            onClick={() => archive.mutate()}
          >
            {t('pipelines.archive')}
          </Button>
        </>
      }
    >
      {openCount > 0 ? (
        <div className="flex flex-col gap-4">
          <Field label={t('pipelines.moveToPipeline')}>
            <Select
              value={targetId}
              onChange={(e) => {
                setTargetId(e.target.value);
                setMap({});
              }}
            >
              {targets.map((p) => (
                <option key={p.id} value={p.id}>
                  {label(p.name)}
                </option>
              ))}
            </Select>
          </Field>
          {target
            ? open(pipeline).map((s) => (
                <Field key={s.id} label={label(s.name)}>
                  <Select
                    value={stageFor(s.id)}
                    onChange={(e) => setMap({ ...map, [s.id]: e.target.value })}
                  >
                    {open(target).map((x) => (
                      <option key={x.id} value={x.id}>
                        {label(x.name)}
                      </option>
                    ))}
                  </Select>
                </Field>
              ))
            : null}
        </div>
      ) : (
        <span />
      )}
    </Dialog>
  );
}
