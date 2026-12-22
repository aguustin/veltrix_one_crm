'use client';

import type {
  AccessMemberDto,
  OrganizationSettings,
  SectorTemplate,
  SectorTemplateDto,
} from '@crm/contracts';
import { Badge, Banner, Button, Card, PageHeader, Skeleton, cn, toast } from '@crm/ui';
import { useQuery } from '@tanstack/react-query';
import { Database, FileUp, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { StepList } from '@/components/imports/bits';
import { LoadError } from '@/components/load-error';
import { OrganizationForm } from '@/components/settings/organization';
import { CreateTeamDialog } from '@/components/settings/teams';
import { AssignRoleDialog } from '@/components/settings/users';
import { api } from '@/lib/client-api';
import {
  useApplyTemplate,
  useCompleteOnboarding,
  useDemoData,
  useOnboarding,
  useSectorTemplates,
} from '@/lib/onboarding';
import { useMembers, useTeams } from '@/lib/queries';
import { useLabel } from '@/lib/use-label';

const STEPS = ['commercial', 'template', 'team', 'data'] as const;
type Step = (typeof STEPS)[number];

/** Asistente del administrador en su primer ingreso (docs/ux-ui.md §7.20). */
export function OnboardingWizard() {
  const t = useTranslations('onboarding');
  const router = useRouter();
  const params = useSearchParams();
  const raw = params.get('step');
  const step: Step = STEPS.includes(raw as Step) ? (raw as Step) : 'commercial';
  const go = (next: Step) => router.replace(`/onboarding?step=${next}`);
  const next = () => {
    const i = STEPS.indexOf(step);
    if (i < STEPS.length - 1) go(STEPS[i + 1] as Step);
  };
  const complete = useCompleteOnboarding();
  const finish = (href = '/home') =>
    complete.mutate(undefined, { onSuccess: () => router.push(href) });

  return (
    <div className="flex max-w-200 flex-col gap-5">
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          <Button variant="tertiary" onClick={() => finish()} loading={complete.isPending}>
            {t('skip')}
          </Button>
        }
      />
      <StepList steps={STEPS} current={step} label={(s) => t(`steps.${s}`)} />
      {step === 'commercial' ? <Commercial onDone={next} /> : null}
      {step === 'template' ? <Template onDone={next} /> : null}
      {step === 'team' ? <Team onDone={next} /> : null}
      {step === 'data' ? <Data finish={finish} finishing={complete.isPending} /> : null}
      {step !== 'commercial' ? (
        <div>
          <Button variant="tertiary" onClick={() => go(STEPS[STEPS.indexOf(step) - 1] as Step)}>
            {t('back')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function Commercial({ onDone }: { onDone: () => void }) {
  const t = useTranslations('onboarding');
  const query = useQuery({
    queryKey: ['settings', 'organization'],
    queryFn: () => api<OrganizationSettings>('settings/organization'),
    refetchOnWindowFocus: false,
  });
  return (
    <section aria-labelledby="step-commercial" className="flex flex-col gap-3">
      <h2 id="step-commercial" className="text-md font-semibold">
        {t('commercial.title')}
      </h2>
      <p className="text-ink-2 text-sm">{t('commercial.description')}</p>
      {query.error ? (
        <LoadError error={query.error} retry={query.refetch} />
      ) : query.data ? (
        <OrganizationForm key={query.data.version} settings={query.data} onSaved={onDone} />
      ) : (
        <Skeleton className="h-60 w-full max-w-160" />
      )}
    </section>
  );
}

function Template({ onDone }: { onDone: () => void }) {
  const t = useTranslations('onboarding');
  const label = useLabel();
  const templates = useSectorTemplates();
  const state = useOnboarding();
  const apply = useApplyTemplate();
  const [chosen, setChosen] = useState<SectorTemplate | null>(null);
  const current = chosen ?? state.data?.sectorTemplate ?? null;
  const selected = templates.data?.find((x) => x.key === current);

  const submit = () => {
    if (!current) return onDone();
    apply.mutate(current, {
      onSuccess: (r) => {
        toast({
          title: t('template.applied'),
          description: t('template.result', {
            pipelines: r.added.pipelines,
            values: r.added.listValues,
            fields: r.added.customFields,
            skipped: r.skipped,
          }),
        });
        onDone();
      },
    });
  };

  return (
    <section aria-labelledby="step-template" className="flex flex-col gap-3">
      <h2 id="step-template" className="text-md font-semibold">
        {t('template.title')}
      </h2>
      <p className="text-ink-2 text-sm">{t('template.description')}</p>
      {templates.error ? (
        <LoadError error={templates.error} retry={templates.refetch} />
      ) : !templates.data ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <>
          <div
            role="radiogroup"
            aria-label={t('template.title')}
            className="grid gap-2 sm:grid-cols-3"
          >
            {templates.data.map((x) => (
              <button
                key={x.key}
                type="button"
                role="radio"
                aria-checked={current === x.key}
                onClick={() => setChosen(x.key)}
                className={cn(
                  'border-line-strong bg-surface hover:border-line-control rounded-md border p-3 text-left text-sm',
                  current === x.key && 'border-accent ring-accent ring-1',
                )}
              >
                <span className="font-medium">{t(`sectors.${x.key}`)}</span>
                {state.data?.sectorTemplate === x.key ? (
                  <span className="ml-2">
                    <Badge tone="ok">{t('template.current')}</Badge>
                  </span>
                ) : null}
              </button>
            ))}
          </div>
          {selected ? <Preview template={selected} label={label} /> : null}
        </>
      )}
      <div className="flex gap-2">
        <Button variant="primary" onClick={submit} loading={apply.isPending} disabled={!current}>
          {t('template.apply')}
        </Button>
        <Button onClick={onDone}>{t('template.later')}</Button>
      </div>
    </section>
  );
}

export function Preview({
  template,
  label,
}: {
  template: SectorTemplateDto;
  label: ReturnType<typeof useLabel>;
}) {
  const t = useTranslations('onboarding.template');
  const tl = useTranslations('lists.names');
  return (
    <Card title={t('preview')} description={t('onlyAdds')}>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-ink-2">{t('pipeline', { name: label(template.pipeline.name) })}</dt>
          <dd>{template.pipeline.stages.map((s) => label(s)).join(' → ')}</dd>
        </div>
        {Object.entries(template.lists).map(([list, values]) => (
          <div key={list}>
            <dt className="text-ink-2">{tl(list)}</dt>
            <dd>{values.map((v) => label(v)).join(', ')}</dd>
          </div>
        ))}
        <div>
          <dt className="text-ink-2">{t('fields')}</dt>
          <dd>{template.fields.map((f) => label(f)).join(', ')}</dd>
        </div>
      </dl>
    </Card>
  );
}

function Team({ onDone }: { onDone: () => void }) {
  const t = useTranslations('onboarding.team');
  const teams = useTeams();
  const pending = useMembers({ q: '', filter: 'pending_role' });
  const [creating, setCreating] = useState(false);
  const [assigning, setAssigning] = useState<AccessMemberDto | null>(null);
  const members = pending.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <section aria-labelledby="step-team" className="flex flex-col gap-3">
      <h2 id="step-team" className="text-md font-semibold">
        {t('title')}
      </h2>
      <p className="text-ink-2 text-sm">{t('description')}</p>
      <Card
        title={t('teams')}
        action={
          <Button size="sm" onClick={() => setCreating(true)}>
            {t('createTeam')}
          </Button>
        }
      >
        {teams.data?.length ? (
          <ul className="flex flex-wrap gap-2 text-sm">
            {teams.data.map((x) => (
              <li key={x.id}>
                <Badge>{x.name}</Badge>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-ink-2 text-sm">{t('noTeams')}</p>
        )}
      </Card>
      <Card title={t('pending')} description={t('pendingHint')}>
        {members.length === 0 ? (
          <p className="text-ink-2 text-sm">{t('noPending')}</p>
        ) : (
          <ul className="divide-line flex flex-col divide-y text-sm">
            {members.map((m) => (
              <li key={m.id} className="flex items-center gap-3 py-2">
                <span className="min-w-0 flex-1 truncate">
                  {m.displayName} <span className="text-ink-3">{m.email}</span>
                </span>
                <Button size="sm" onClick={() => setAssigning(m)}>
                  {t('assignRole')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <div>
        <Button variant="primary" onClick={onDone}>
          {t('continue')}
        </Button>
      </div>
      {creating ? (
        <CreateTeamDialog onClose={() => setCreating(false)} onCreated={() => setCreating(false)} />
      ) : null}
      {assigning ? (
        <AssignRoleDialog
          key={assigning.id}
          member={assigning}
          onClose={() => setAssigning(null)}
        />
      ) : null}
    </section>
  );
}

function Data({ finish, finishing }: { finish: (href?: string) => void; finishing: boolean }) {
  const t = useTranslations('onboarding.data');
  const state = useOnboarding();
  const { load } = useDemoData();
  const loaded = Boolean(state.data?.demoDataAt);
  const options = [
    {
      key: 'import',
      icon: FileUp,
      action: (
        <Button onClick={() => finish('/settings/imports/new')} loading={finishing}>
          {t('import')}
        </Button>
      ),
    },
    {
      key: 'demo',
      icon: Sparkles,
      action: loaded ? (
        <Badge tone="ok">{t('demoLoaded')}</Badge>
      ) : (
        <Button
          onClick={() =>
            load.mutate(undefined, {
              onSuccess: (r) => {
                toast({ title: t('demoDone', { count: r.records }) });
                finish();
              },
            })
          }
          loading={load.isPending}
        >
          {t('demo')}
        </Button>
      ),
    },
    {
      key: 'empty',
      icon: Database,
      action: (
        <Button variant="primary" onClick={() => finish()} loading={finishing}>
          {t('empty')}
        </Button>
      ),
    },
  ] as const;
  return (
    <section aria-labelledby="step-data" className="flex flex-col gap-3">
      <h2 id="step-data" className="text-md font-semibold">
        {t('title')}
      </h2>
      <p className="text-ink-2 text-sm">{t('description')}</p>
      <div className="grid gap-3 sm:grid-cols-3">
        {options.map(({ key, icon: Icon, action }) => (
          <Card key={key} className="flex flex-col">
            <div className="flex flex-col gap-2">
              <Icon size={20} strokeWidth={1.5} aria-hidden className="text-accent-ink" />
              <h3 className="font-medium">{t(`${key}Title`)}</h3>
              <p className="text-ink-2 text-sm">{t(`${key}Description`)}</p>
              <div className="pt-1">{action}</div>
            </div>
          </Card>
        ))}
      </div>
      {loaded ? <Banner tone="info">{t('demoNote')}</Banner> : null}
      <p className="text-ink-3 text-sm">
        {t('later')}{' '}
        <Link href="/settings" className="text-accent-ink underline">
          {t('settingsLink')}
        </Link>
      </p>
    </section>
  );
}
