'use client';

import type { OpportunityRow } from '@crm/contracts';
import {
  Button,
  Checkbox,
  Dialog,
  Field,
  Input,
  Segmented,
  Select,
  Textarea,
  toast,
} from '@crm/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  ListSelect,
  MemberSelect,
  TeamSelect,
  useListValues,
} from '@/components/customers/pickers';
import { RegisterServicesDialog } from '@/components/renewals/dialogs';
import { useSession } from '@/components/session';
import { knownNames, refreshCustomers } from '@/lib/customers';
import { openStages, useOpportunityAction, usePipelines } from '@/lib/opportunities';
import { useFormErrors } from '@/lib/use-form-errors';
import { useLabel } from '@/lib/use-label';
import { todayIso } from './bits';
import { CurrencySelect } from './create';

type Target = Pick<
  OpportunityRow,
  'id' | 'name' | 'version' | 'amount' | 'currency' | 'party' | 'pipelineId' | 'stageId'
> & { owner?: OpportunityRow['owner']; team?: OpportunityRow['team'] };

interface Props {
  opportunity: Target;
  onClose: () => void;
  /** Tras guardar; por ejemplo, para deshacer un movimiento optimista. */
  onDone?: () => void;
}

/** F07: qué pasa con las actividades pendientes vinculadas. */
function OpenActivities({
  value,
  onChange,
}: {
  value: 'keep' | 'cancel';
  onChange: (v: 'keep' | 'cancel') => void;
}) {
  const t = useTranslations('opportunities.close');
  return (
    <Field label={t('openActivities')} hint={t('openActivitiesHint')}>
      <Segmented
        label={t('openActivities')}
        value={value}
        onChange={onChange}
        options={[
          { value: 'keep', label: t('keep') },
          { value: 'cancel', label: t('cancel') },
        ]}
      />
    </Field>
  );
}

/** Ganar: fecha de cierre (hoy o pasada), importe final y D03 (marcada). */
export function WinDialog({ opportunity: o, onClose, onDone }: Props) {
  const t = useTranslations();
  const client = useQueryClient();
  const errors = useFormErrors();
  const [closedOn, setClosedOn] = useState(todayIso());
  const [amount, setAmount] = useState(o.amount ?? '');
  const [currency, setCurrency] = useState(o.currency ?? '');
  const [markCustomer, setMarkCustomer] = useState(true);
  const [openActivities, setOpenActivities] = useState<'keep' | 'cancel'>('keep');
  // F08: al ganar, registrar los servicios contratados (E9).
  const { can, hasFeature } = useSession();
  const offerServices = can('services.create') && hasFeature('crm.renewals');
  const [registerServices, setRegisterServices] = useState(offerServices);
  const [registering, setRegistering] = useState(false);
  const win = useOpportunityAction<Record<string, unknown>>(
    (id) => `opportunities/${id}/win`,
    'POST',
    {
      quiet: true,
    },
  );
  const save = () =>
    win.mutate(
      {
        id: o.id,
        closedOn,
        ...(amount.trim()
          ? { amount: amount.trim().replace(',', '.'), currency: currency || null }
          : {}),
        markCustomer,
        openActivities,
        version: o.version,
      },
      {
        onSuccess: () => {
          toast({ title: t('opportunities.wonToast', { name: o.name }) });
          void refreshCustomers(client, o.party.id);
          onDone?.();
          if (offerServices && registerServices) setRegistering(true);
          else onClose();
        },
        onError: (error) => errors.fromApi(error),
      },
    );
  if (registering) return <RegisterServicesDialog opportunityId={o.id} onClose={onClose} />;
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('opportunities.close.winTitle', { name: o.name })}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button variant="primary" loading={win.isPending} onClick={save}>
            {t('opportunities.win')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('opportunities.fields.closedOn')} error={errors.errorOf('closedOn')}>
            <Input
              type="date"
              max={todayIso()}
              value={closedOn}
              onChange={(e) => setClosedOn(e.target.value)}
            />
          </Field>
          <Field label={t('opportunities.close.finalAmount')} error={errors.errorOf('amount')}>
            <span className="flex gap-2">
              <Input
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
              <span className="w-24 shrink-0">
                <CurrencySelect
                  aria-label={t('opportunities.fields.currency')}
                  value={currency}
                  onChange={setCurrency}
                />
              </span>
            </span>
          </Field>
        </div>
        <p className="text-ink-2 text-sm">{t('opportunities.close.rateNote')}</p>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={markCustomer} onCheckedChange={(v) => setMarkCustomer(v === true)} />
          {t('opportunities.close.markCustomer', { name: o.party.name })}
        </label>
        {offerServices ? (
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={registerServices}
              onCheckedChange={(v) => setRegisterServices(v === true)}
            />
            {t('renewals.register.offer')}
          </label>
        ) : null}
        <OpenActivities value={openActivities} onChange={setOpenActivities} />
      </div>
    </Dialog>
  );
}

/** Perder: motivo obligatorio, comentario y, si se quiere, una fecha para volver a contactar. */
export function LoseDialog({ opportunity: o, onClose, onDone }: Props) {
  const t = useTranslations();
  const errors = useFormErrors();
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const [closedOn, setClosedOn] = useState(todayIso());
  const [recontactOn, setRecontactOn] = useState('');
  const [openActivities, setOpenActivities] = useState<'keep' | 'cancel'>('keep');
  const noReasons = !useListValues('lost_reason').some((v) => v.isActive);
  const lose = useOpportunityAction<Record<string, unknown>>(
    (id) => `opportunities/${id}/lose`,
    'POST',
    {
      quiet: true,
    },
  );
  const save = () =>
    lose.mutate(
      {
        id: o.id,
        reasonId,
        comment: comment.trim() || null,
        closedOn,
        recontactOn: recontactOn || null,
        openActivities,
        version: o.version,
      },
      {
        onSuccess: () => {
          toast({ title: t('opportunities.lostToast', { name: o.name }) });
          onDone?.();
          onClose();
        },
        onError: (error) => errors.fromApi(error),
      },
    );
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('opportunities.close.loseTitle', { name: o.name })}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button variant="danger" loading={lose.isPending} disabled={!reasonId} onClick={save}>
            {t('opportunities.lose')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field
          label={t('opportunities.fields.lostReasonId')}
          required
          hint={noReasons ? t('opportunities.close.noReasons') : undefined}
          error={errors.errorOf('reasonId')}
        >
          <ListSelect list="lost_reason" value={reasonId} onChange={setReasonId} />
        </Field>
        <Field label={t('opportunities.fields.closeComment')}>
          <Textarea maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('opportunities.fields.closedOn')} error={errors.errorOf('closedOn')}>
            <Input
              type="date"
              max={todayIso()}
              value={closedOn}
              onChange={(e) => setClosedOn(e.target.value)}
            />
          </Field>
          <Field
            label={t('opportunities.close.recontactOn')}
            hint={t('opportunities.close.recontactHint')}
            error={errors.errorOf('recontactOn')}
          >
            <Input
              type="date"
              min={todayIso()}
              value={recontactOn}
              onChange={(e) => setRecontactOn(e.target.value)}
            />
          </Field>
        </div>
        <OpenActivities value={openActivities} onChange={setOpenActivities} />
      </div>
    </Dialog>
  );
}

/** Reabrir (permiso propio): vuelve a una etapa abierta del mismo pipeline. */
export function ReopenDialog({ opportunity: o, onClose }: Props) {
  const t = useTranslations();
  const label = useLabel();
  const stages = openStages(usePipelines().find((p) => p.id === o.pipelineId));
  const [stageId, setStageId] = useState(stages.at(-1)?.id ?? '');
  const reopen = useOpportunityAction<{ stageId: string; version: number }>(
    (id) => `opportunities/${id}/reopen`,
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('opportunities.reopenTitle', { name: o.name })}
      description={t('opportunities.reopenBody')}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant="primary"
            loading={reopen.isPending}
            disabled={!stageId}
            onClick={() =>
              reopen.mutate({ id: o.id, stageId, version: o.version }, { onSuccess: onClose })
            }
          >
            {t('opportunities.reopen')}
          </Button>
        </>
      }
    >
      <Field label={t('opportunities.fields.stage')}>
        <Select value={stageId} onChange={(e) => setStageId(e.target.value)}>
          {stages.map((s) => (
            <option key={s.id} value={s.id}>
              {label(s.name)}
            </option>
          ))}
        </Select>
      </Field>
    </Dialog>
  );
}

/** Pasa a otro pipeline y elige la etapa abierta de destino. */
export function ChangePipelineDialog({ opportunity: o, onClose }: Props) {
  const t = useTranslations();
  const label = useLabel();
  const pipelines = usePipelines().filter((p) => !p.isArchived && p.id !== o.pipelineId);
  const [pipelineId, setPipelineId] = useState(pipelines[0]?.id ?? '');
  const stages = openStages(pipelines.find((p) => p.id === pipelineId));
  const [stageId, setStageId] = useState(stages[0]?.id ?? '');
  const change = useOpportunityAction<{ pipelineId: string; stageId: string; version: number }>(
    (id) => `opportunities/${id}/pipeline`,
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('opportunities.changePipelineTitle', { name: o.name })}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant="primary"
            loading={change.isPending}
            disabled={!pipelineId || !stageId}
            onClick={() =>
              change.mutate(
                { id: o.id, pipelineId, stageId, version: o.version },
                { onSuccess: onClose },
              )
            }
          >
            {t('opportunities.changePipeline')}
          </Button>
        </>
      }
    >
      {pipelines.length === 0 ? (
        <p className="text-ink-2 text-sm">{t('opportunities.noOtherPipeline')}</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('opportunities.fields.pipeline')}>
            <Select
              value={pipelineId}
              onChange={(e) => {
                setPipelineId(e.target.value);
                setStageId(openStages(pipelines.find((p) => p.id === e.target.value))[0]?.id ?? '');
              }}
            >
              {pipelines.map((p) => (
                <option key={p.id} value={p.id}>
                  {label(p.name)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('opportunities.fields.stage')}>
            <Select value={stageId} onChange={(e) => setStageId(e.target.value)}>
              {stages.map((s) => (
                <option key={s.id} value={s.id}>
                  {label(s.name)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      )}
    </Dialog>
  );
}

export function TransferDialog({ opportunity: o, onClose }: Props) {
  const t = useTranslations();
  const [ownerId, setOwnerId] = useState<string | null>(o.owner?.id ?? null);
  const [teamId, setTeamId] = useState<string | null>(o.team?.id ?? null);
  const transfer = useOpportunityAction<Record<string, unknown>>(
    (id) => `opportunities/${id}/transfer`,
  );
  const ownerChanged = Boolean(ownerId && ownerId !== o.owner?.id);
  const teamChanged = teamId !== (o.team?.id ?? null);
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('opportunities.transferTitle', { name: o.name })}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant="primary"
            loading={transfer.isPending}
            disabled={!ownerChanged && !teamChanged}
            onClick={() =>
              transfer.mutate(
                {
                  id: o.id,
                  ...(ownerChanged ? { ownerId } : {}),
                  ...(teamChanged ? { teamId } : {}),
                  version: o.version,
                },
                {
                  onSuccess: () => {
                    toast({ title: t('opportunities.transferred') });
                    onClose();
                  },
                },
              )
            }
          >
            {t('opportunities.transfer')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('opportunities.columns.owner')}>
          <MemberSelect
            value={ownerId}
            selectedLabel={knownNames.get(ownerId ?? '')}
            onChange={setOwnerId}
          />
        </Field>
        <Field label={t('opportunities.columns.team')}>
          <TeamSelect value={teamId} onChange={setTeamId} />
        </Field>
      </div>
    </Dialog>
  );
}
