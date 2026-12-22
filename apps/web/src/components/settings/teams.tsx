'use client';

import { CreateTeamSchema, type CreateTeam, type TeamDto } from '@crm/contracts';
import {
  Badge,
  Button,
  DataTable,
  Dialog,
  Drawer,
  EmptyState,
  Field,
  IconButton,
  Input,
  PageHeader,
  Select,
  Switch,
  Textarea,
  toast,
  UserChip,
  type ColumnDef,
} from '@crm/ui';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Users, X } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { LoadError } from '@/components/load-error';
import { api } from '@/lib/client-api';
import { useTeams } from '@/lib/queries';
import { useErrors } from '@/lib/use-errors';
import { MemberPicker } from './member-picker';

type TeamMember = TeamDto['members'][number];

export function TeamsPage() {
  const t = useTranslations();
  const router = useRouter();
  const teams = useTeams();
  const [editing, setEditing] = useState<string | null>(null);
  // El menú Crear del encabezado abre esta página con ?new=1.
  const creating = useSearchParams().get('new') === '1';
  const setCreating = (open: boolean) =>
    router.replace(open ? '/settings/teams?new=1' : '/settings/teams');

  const columns = useMemo<ColumnDef<TeamDto>[]>(
    () => [
      {
        accessorKey: 'name',
        header: t('common.name'),
        meta: { label: t('common.name') },
        cell: ({ row: { original: team } }) => (
          <button
            type="button"
            onClick={() => setEditing(team.id)}
            className="hover:text-accent-ink text-left hover:underline"
          >
            {team.name}
          </button>
        ),
      },
      {
        id: 'supervisors',
        accessorFn: (team) =>
          team.members
            .filter((m) => m.teamRole === 'supervisor')
            .map((m) => m.displayName)
            .join(', '),
        header: t('teams.supervisors'),
        meta: { label: t('teams.supervisors') },
        cell: ({ getValue }) =>
          getValue<string>() || <span className="text-ink-3">{t('common.none')}</span>,
      },
      {
        id: 'members',
        accessorFn: (team) => team.members.length,
        header: t('teams.members'),
        meta: { label: t('teams.members'), align: 'right' },
      },
      {
        accessorKey: 'isActive',
        header: t('common.status'),
        meta: { label: t('common.status') },
        cell: ({ row: { original: team } }) => (
          <Badge tone={team.isActive ? 'ok' : 'neutral'}>
            {t(team.isActive ? 'common.active' : 'common.inactive')}
          </Badge>
        ),
      },
    ],
    [t],
  );

  const create = (
    <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>
      {t('teams.create')}
    </Button>
  );
  const current = teams.data?.find((x) => x.id === editing);

  return (
    <>
      <PageHeader
        title={t('settings.teams')}
        description={t('teams.description')}
        actions={teams.data?.length ? create : null}
      />
      {teams.error ? (
        <LoadError error={teams.error} retry={teams.refetch} />
      ) : (
        <DataTable
          caption={t('settings.teams')}
          columns={columns}
          data={teams.data ?? []}
          getRowId={(x) => x.id}
          loading={teams.isPending}
          onRowClick={(x) => setEditing(x.id)}
          empty={
            <EmptyState
              icon={Users}
              title={t('teams.empty')}
              description={t('teams.emptyBody')}
              actions={create}
            />
          }
        />
      )}
      {creating ? (
        <CreateTeamDialog
          onClose={() => setCreating(false)}
          onCreated={(team) => {
            setCreating(false);
            setEditing(team.id);
          }}
        />
      ) : null}
      {current ? (
        <TeamDrawer key={current.id} team={current} onClose={() => setEditing(null)} />
      ) : null}
    </>
  );
}

export function CreateTeamDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (team: TeamDto) => void;
}) {
  const t = useTranslations();
  const queryClient = useQueryClient();
  const { showError, fieldError } = useErrors();
  const { register, handleSubmit, formState } = useForm({
    resolver: zodResolver(CreateTeamSchema),
    defaultValues: { name: '', description: '' },
  });
  const create = useMutation({
    mutationFn: (body: CreateTeam) =>
      api<TeamDto>('teams', {
        method: 'POST',
        body: { ...body, description: body.description || null },
      }),
    onSuccess: async (team) => {
      await queryClient.invalidateQueries({ queryKey: ['teams'] });
      toast({ title: t('teams.created') });
      onCreated(team);
    },
    onError: showError,
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('teams.create')}
      dirty={formState.isDirty && !create.isSuccess}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button type="submit" form="create-team" variant="primary" loading={create.isPending}>
            {t('teams.create')}
          </Button>
        </>
      }
    >
      <form
        id="create-team"
        noValidate
        className="flex flex-col gap-4"
        onSubmit={handleSubmit((v) => create.mutate(v))}
      >
        <Field label={t('common.name')} required error={fieldError(formState.errors.name)}>
          <Input autoFocus {...register('name')} />
        </Field>
        <Field label={t('common.description')} error={fieldError(formState.errors.description)}>
          <Textarea {...register('description')} />
        </Field>
      </form>
    </Dialog>
  );
}

const sameMembers = (a: TeamMember[], b: TeamMember[]) =>
  a.length === b.length &&
  a.every((m) => b.some((x) => x.memberId === m.memberId && x.teamRole === m.teamRole));

function TeamDrawer({ team, onClose }: { team: TeamDto; onClose: () => void }) {
  const t = useTranslations();
  const queryClient = useQueryClient();
  const { showError } = useErrors();
  const [name, setName] = useState(team.name);
  const [description, setDescription] = useState(team.description ?? '');
  const [isActive, setIsActive] = useState(team.isActive);
  const [members, setMembers] = useState(team.members);

  const detailsDirty =
    name.trim() !== team.name ||
    description.trim() !== (team.description ?? '') ||
    isActive !== team.isActive;
  const membersDirty = !sameMembers(members, team.members);

  const save = useMutation({
    mutationFn: async () => {
      let { version } = team;
      if (detailsDirty) {
        const saved = await api<TeamDto>(`teams/${team.id}`, {
          method: 'PATCH',
          body: {
            name: name.trim(),
            description: description.trim() || null,
            isActive,
            version,
          },
        });
        version = saved.version;
      }
      if (membersDirty) {
        await api(`teams/${team.id}/members`, {
          method: 'PUT',
          body: {
            members: members.map(({ memberId, teamRole }) => ({ memberId, teamRole })),
            version,
          },
        });
      }
    },
    onSuccess: () => {
      toast({ title: t('common.saved') });
      onClose();
    },
    onError: showError,
    onSettled: () => {
      for (const key of ['teams', 'members', 'me'])
        void queryClient.invalidateQueries({ queryKey: [key] });
    },
  });

  return (
    <Drawer
      open
      onOpenChange={(open) => !open && onClose()}
      title={team.name}
      dirty={(detailsDirty || membersDirty) && !save.isSuccess}
      footer={
        <Button
          variant="primary"
          disabled={!name.trim() || !(detailsDirty || membersDirty)}
          loading={save.isPending}
          onClick={() => save.mutate()}
        >
          {t('common.save')}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <Field
          label={t('common.name')}
          required
          error={name.trim() ? undefined : t('validation.required')}
        >
          <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('common.description')}>
          <Textarea
            value={description}
            maxLength={500}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>
        <Field label={t('common.active')} hint={t('teams.activeHint')}>
          <Switch checked={isActive} onCheckedChange={setIsActive} />
        </Field>
        <section className="border-line border-t pt-4">
          <h3 className="mb-2 font-semibold">{t('teams.members')}</h3>
          <MemberPicker
            aria-label={t('teams.addMember')}
            placeholder={t('teams.addMember')}
            value={null}
            exclude={members.map((m) => m.memberId)}
            onChange={(m) =>
              setMembers((all) => [
                ...all,
                { memberId: m.id, displayName: m.displayName, teamRole: 'member' },
              ])
            }
          />
          {members.length === 0 ? (
            <p className="text-ink-3 mt-3 text-sm">{t('teams.noMembers')}</p>
          ) : (
            <ul className="mt-3 flex flex-col gap-2">
              {members.map((m) => (
                <li key={m.memberId} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1">
                    <UserChip name={m.displayName} />
                  </span>
                  <Select
                    className="w-32"
                    aria-label={t('teams.teamRole', { name: m.displayName })}
                    value={m.teamRole}
                    onChange={(e) =>
                      setMembers((all) =>
                        all.map((x) =>
                          x.memberId === m.memberId
                            ? { ...x, teamRole: e.target.value as TeamMember['teamRole'] }
                            : x,
                        ),
                      )
                    }
                  >
                    <option value="member">{t('teams.roleMember')}</option>
                    <option value="supervisor">{t('teams.roleSupervisor')}</option>
                  </Select>
                  <IconButton
                    icon={X}
                    label={t('teams.removeMember', { name: m.displayName })}
                    onClick={() =>
                      setMembers((all) => all.filter((x) => x.memberId !== m.memberId))
                    }
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Drawer>
  );
}
