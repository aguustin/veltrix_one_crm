'use client';

import type { ActivityRow } from '@crm/contracts';
import { addDays } from '@crm/shared/time';
import { cn, IconButton, Menu, MenuItem, MenuSeparator } from '@crm/ui';
import { CalendarClock, Ellipsis, Trash2, UsersRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  shownAt,
  toInstant,
  toLocal,
  useActivityActions,
  useTimezone,
  zoneOf,
} from '@/lib/activities';
import { useFormat } from '@/lib/use-format';
import {
  ActivityLink,
  ActivityRecords,
  CompleteCheckbox,
  PriorityBadge,
  RecurringIcon,
  TypeIcon,
  useActivityWhen,
} from './bits';
import { useActivityUi } from './ui-context';

/** Una actividad pendiente: completar, abrir o reprogramar sin salir de la lista. */
export function ActivityItem({
  activity: a,
  timeOnly = false,
  showRecords = true,
  showOwner = false,
}: {
  activity: ActivityRow;
  timeOnly?: boolean;
  showRecords?: boolean;
  showOwner?: boolean;
}) {
  const when = useActivityWhen();
  return (
    <li className="flex items-start gap-3 px-3 py-2.5">
      <span className="pt-0.5">
        <CompleteCheckbox activity={a} />
      </span>
      <div className="min-w-0 flex-1 text-sm">
        <p className="flex min-w-0 items-center gap-2">
          <TypeIcon type={a.type} />
          <ActivityLink
            id={a.id}
            className={cn(
              'min-w-0 truncate font-medium',
              a.status === 'completed' && 'text-ink-3 line-through',
            )}
          >
            {a.subject}
          </ActivityLink>
          {a.recurring ? <RecurringIcon /> : null}
          <PriorityBadge activity={a} />
        </p>
        <p className="text-ink-2 mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5">
          <span className={cn('tabular-nums', a.overdue && 'text-danger')}>
            {when(a, { timeOnly })}
          </span>
          {showRecords ? <ActivityRecords activity={a} /> : null}
          {showOwner ? <span className="text-ink-3">{a.owner.name}</span> : null}
        </p>
      </div>
      <ItemMenu activity={a} />
    </li>
  );
}

const MOVES = [
  { id: 'today', days: 0 },
  { id: 'tomorrow', days: 1 },
  { id: 'nextWeek', days: 7 },
] as const;

function ItemMenu({ activity: a }: { activity: ActivityRow }) {
  const t = useTranslations();
  const ui = useActivityUi();
  const { now } = useFormat();
  const timezone = useTimezone();
  const { reschedule } = useActivityActions();
  const hasContext = a.type !== 'task' && a.customers.some((c) => !c.restricted);
  const canMove = a.can.edit && a.status === 'planned';
  if (!canMove && !a.can.delete && !hasContext) return null;

  const zone = zoneOf(a, timezone);
  const at = shownAt(a);
  const today = toLocal(now.toISOString(), zone).date;
  /** Cambia el día y conserva la hora. Una tarea sin fecha pasa a ser de día completo. */
  const move = (days: number) =>
    reschedule.mutate({
      activity: a,
      scope: 'this',
      at: toInstant(addDays(today, days), at ? toLocal(at, zone).time : '00:00', zone),
      allDay: a.allDay || !at,
    });
  return (
    <Menu
      trigger={
        <IconButton
          icon={Ellipsis}
          size="sm"
          label={t('common.moreActions', { name: a.subject })}
          tooltip={false}
        />
      }
    >
      {hasContext ? (
        <MenuItem icon={UsersRound} onSelect={() => ui.open(a.id, 'context')}>
          {t('activities.seeContext')}
        </MenuItem>
      ) : null}
      {canMove
        ? MOVES.map(({ id, days }) => (
            <MenuItem key={id} icon={CalendarClock} onSelect={() => move(days)}>
              {t(`activities.moveTo.${id}`)}
            </MenuItem>
          ))
        : null}
      {a.can.delete ? (
        <>
          <MenuSeparator />
          <MenuItem icon={Trash2} danger onSelect={() => ui.remove(a)}>
            {t('common.delete')}
          </MenuItem>
        </>
      ) : null}
    </Menu>
  );
}
