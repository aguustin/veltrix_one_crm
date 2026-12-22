'use client';

import type { FileDto, ProposalDto, ProposalVersionDto } from '@crm/contracts';
import {
  Banner,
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
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { CustomerSelect, ListSelect, useListValues } from '@/components/customers/pickers';
import { RegisterServicesDialog } from '@/components/renewals/dialogs';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { knownNames } from '@/lib/customers';
import { refreshProposals, useProposalAction } from '@/lib/proposals';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { addDaysIso, todayIso } from './bits';

interface Props {
  proposal: ProposalDto;
  onClose: () => void;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Descarga el PDF de una versión. Si todavía no existe, lo pide y espera a que el worker lo genere
 * (hasta 30 s).
 */
export function usePdfDownload(proposal: Pick<ProposalDto, 'id'>) {
  const client = useQueryClient();
  const { showError } = useErrors();
  const t = useTranslations('proposals');
  const [busy, setBusy] = useState(false);
  const download = async (versionId: string, current: boolean) => {
    setBusy(true);
    try {
      let ready = false;
      if (current) {
        const { status } = await api<{ status: 'pending' | 'ready' }>(
          `proposals/${proposal.id}/pdf`,
          { method: 'POST' },
        );
        ready = status === 'ready';
      }
      for (let i = 0; !ready && i < 30; i++) {
        await wait(1000);
        const v = await api<ProposalVersionDto>(`proposals/${proposal.id}/versions/${versionId}`);
        ready = v.pdf === 'ready';
      }
      if (!ready) {
        toast({ title: t('pdfSlow'), tone: 'error' });
        return;
      }
      const { url } = await api<{ url: string }>(
        `proposals/${proposal.id}/versions/${versionId}/pdf`,
      );
      window.location.assign(url);
      void client.invalidateQueries({ queryKey: ['proposal', proposal.id] });
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
    }
  };
  return { download, busy };
}

export function SubmitDialog({ proposal: p, onClose }: Props) {
  const t = useTranslations();
  const [comment, setComment] = useState('');
  const submit = useProposalAction<{ comment: string | null; version: number }>(
    (id) => `proposals/${id}/submit`,
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('proposals.submitTitle', { number: p.number })}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant="primary"
            loading={submit.isPending}
            onClick={() =>
              submit.mutate(
                { id: p.id, comment: comment.trim() || null, version: p.version },
                {
                  onSuccess: () => {
                    toast({ title: t('proposals.submitted') });
                    onClose();
                  },
                },
              )
            }
          >
            {t('proposals.submit')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <ul className="text-ink-2 list-disc pl-5 text-sm">
          {p.current.approvalRequired.map((r) => (
            <li key={r.ruleId}>
              {r.name}: {r.reasons.map((x) => t(`proposals.reasons.${x}`)).join(', ')}
            </li>
          ))}
        </ul>
        <Field label={t('proposals.requestComment')}>
          <Textarea value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} />
        </Field>
      </div>
    </Dialog>
  );
}

/** Aprobar o pedir cambios. El rechazo exige un comentario. */
export function DecideDialog({
  proposal: p,
  outcome,
  onClose,
}: Props & { outcome: 'approve' | 'reject' }) {
  const t = useTranslations();
  const errors = useFormErrors();
  const [comment, setComment] = useState('');
  const decide = useProposalAction<{ comment: string | null; version: number }>(
    (id) => `proposals/${id}/${outcome}`,
    'POST',
    { quiet: true },
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t(outcome === 'approve' ? 'proposals.approveTitle' : 'proposals.rejectTitle', {
        number: p.number,
      })}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant={outcome === 'approve' ? 'primary' : 'danger'}
            loading={decide.isPending}
            onClick={() =>
              decide.mutate(
                { id: p.id, comment: comment.trim() || null, version: p.version },
                {
                  onSuccess: () => {
                    toast({
                      title: t(outcome === 'approve' ? 'proposals.approved' : 'proposals.rejected'),
                    });
                    onClose();
                  },
                  onError: (error) => errors.fromApi(error),
                },
              )
            }
          >
            {t(outcome === 'approve' ? 'proposals.approve' : 'proposals.reject')}
          </Button>
        </>
      }
    >
      <Field
        label={t(outcome === 'approve' ? 'proposals.comment' : 'proposals.changesNeeded')}
        required={outcome === 'reject'}
        error={errors.errorOf('comment')}
      >
        <Textarea value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} />
      </Field>
    </Dialog>
  );
}

/**
 * Registrar el envío (P1, manual): descarga del PDF y fecha de envío. Crea la actividad "Propuesta
 * enviada" y, si se pide, una tarea de seguimiento.
 */
export function SendDialog({ proposal: p, onClose }: Props) {
  const t = useTranslations();
  const errors = useFormErrors();
  const pdf = usePdfDownload(p);
  const [sentOn, setSentOn] = useState(todayIso());
  const [followUp, setFollowUp] = useState(true);
  const [followUpDays, setFollowUpDays] = useState('5');
  const send = useProposalAction<{
    sentOn: string;
    followUpDays: number | null;
    version: number;
  }>((id) => `proposals/${id}/send`, 'POST', { quiet: true });
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('proposals.sendTitle', { number: p.number })}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant="primary"
            loading={send.isPending}
            onClick={() =>
              send.mutate(
                {
                  id: p.id,
                  sentOn,
                  followUpDays: followUp ? Number(followUpDays) || 5 : null,
                  version: p.version,
                },
                {
                  onSuccess: () => {
                    toast({ title: t('proposals.sent') });
                    onClose();
                  },
                  onError: (error) => errors.fromApi(error),
                },
              )
            }
          >
            {t('proposals.registerSend')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-ink-2 text-sm">{t('proposals.sendHint')}</p>
        <div>
          <Button
            icon={Download}
            loading={pdf.busy}
            onClick={() => void pdf.download(p.current.id, true)}
          >
            {t('proposals.downloadPdf')}
          </Button>
        </div>
        <Field label={t('proposals.fields.sentOn')} error={errors.errorOf('sentOn')}>
          <Input
            type="date"
            max={todayIso()}
            value={sentOn}
            onChange={(e) => setSentOn(e.target.value)}
          />
        </Field>
        {errors.errorOf('validUntil') ? (
          <Banner tone="danger">{t('proposals.expiredBeforeSend')}</Banner>
        ) : null}
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={followUp} onCheckedChange={(v) => setFollowUp(v === true)} />
          {t('proposals.followUp')}
        </label>
        {followUp ? (
          <Field label={t('proposals.followUpDays')}>
            <Input
              type="number"
              min={1}
              max={90}
              value={followUpDays}
              onChange={(e) => setFollowUpDays(e.target.value)}
              className="w-24"
            />
          </Field>
        ) : null}
      </div>
    </Dialog>
  );
}

/** Registrar la aceptación (F04 paso 6). */
export function AcceptDialog({ proposal: p, onClose }: Props) {
  const t = useTranslations();
  const errors = useFormErrors();
  const [decidedOn, setDecidedOn] = useState(todayIso());
  const [personId, setPersonId] = useState<string | null>(p.contactPerson?.id ?? null);
  const [personName, setPersonName] = useState('');
  const [evidenceFileId, setEvidenceFileId] = useState('');
  const open = p.opportunityStatus === 'open';
  const [markWon, setMarkWon] = useState(open && p.acceptMarksWon);
  const [markCustomer, setMarkCustomer] = useState(true);
  const [supersedeOthers, setSupersedeOthers] = useState(true);
  // F08: con la venta ganada, registrar los servicios desde las líneas aceptadas (E9).
  const { can, hasFeature } = useSession();
  const offerServices = open && can('services.create') && hasFeature('crm.renewals');
  const [registerServices, setRegisterServices] = useState(offerServices);
  const [registering, setRegistering] = useState(false);
  const files = useQuery({
    queryKey: ['opportunity', p.opportunity.id, 'files'],
    queryFn: () => api<{ items: FileDto[] }>(`opportunities/${p.opportunity.id}/files`),
    select: (d) => d.items,
    enabled: !p.opportunity.restricted,
  });
  if (p.contactPerson) knownNames.set(p.contactPerson.id, p.contactPerson.name);
  const accept = useProposalAction<Record<string, unknown>>(
    (id) => `proposals/${id}/accept`,
    'POST',
    { quiet: true },
  );
  if (registering)
    return <RegisterServicesDialog opportunityId={p.opportunity.id} onClose={onClose} />;
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('proposals.acceptTitle', { number: p.number })}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant="primary"
            loading={accept.isPending}
            onClick={() =>
              accept.mutate(
                {
                  id: p.id,
                  decidedOn,
                  personId,
                  personName: personId ? null : personName.trim() || null,
                  evidenceFileId: evidenceFileId || null,
                  markWon: open && markWon,
                  markCustomer,
                  supersedeOthers,
                  version: p.version,
                },
                {
                  onSuccess: () => {
                    toast({ title: t('proposals.acceptedToast', { number: p.number }) });
                    if (offerServices && markWon && registerServices) setRegistering(true);
                    else onClose();
                  },
                  onError: (error) => errors.fromApi(error),
                },
              )
            }
          >
            {t('proposals.registerAccept')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('proposals.fields.decidedOn')} error={errors.errorOf('decidedOn')}>
          <Input
            type="date"
            max={todayIso()}
            value={decidedOn}
            onChange={(e) => setDecidedOn(e.target.value)}
          />
        </Field>
        <Field label={t('proposals.fields.acceptedBy')} error={errors.errorOf('personId')}>
          <CustomerSelect kind="person" value={personId} onChange={setPersonId} clearable />
        </Field>
        {personId ? null : (
          <Field label={t('proposals.fields.acceptedByName')}>
            <Input
              value={personName}
              onChange={(e) => setPersonName(e.target.value)}
              maxLength={300}
            />
          </Field>
        )}
        <Field
          label={t('proposals.fields.evidence')}
          hint={t('proposals.evidenceHint')}
          error={errors.errorOf('evidenceFileId')}
        >
          <Select value={evidenceFileId} onChange={(e) => setEvidenceFileId(e.target.value)}>
            <option value="">{t('common.none')}</option>
            {(files.data ?? []).map((f) => (
              <option key={f.id} value={f.id}>
                {f.filename}
              </option>
            ))}
          </Select>
        </Field>
        {open ? (
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={markWon} onCheckedChange={(v) => setMarkWon(v === true)} />
            {t('proposals.markWon')}
          </label>
        ) : (
          <p className="text-ink-2 text-sm">{t('proposals.opportunityClosed')}</p>
        )}
        {open && markWon ? (
          <label className="flex items-center gap-2 pl-6 text-sm">
            <Checkbox checked={markCustomer} onCheckedChange={(v) => setMarkCustomer(v === true)} />
            {t('opportunities.close.markCustomer', { name: p.party.name })}
          </label>
        ) : null}
        {offerServices && markWon ? (
          <label className="flex items-center gap-2 pl-6 text-sm">
            <Checkbox
              checked={registerServices}
              onCheckedChange={(v) => setRegisterServices(v === true)}
            />
            {t('renewals.register.offer')}
          </label>
        ) : null}
        <label className="flex items-center gap-2 text-sm">
          <Checkbox
            checked={supersedeOthers}
            onCheckedChange={(v) => setSupersedeOthers(v === true)}
          />
          {t('proposals.supersedeOthers')}
        </label>
      </div>
    </Dialog>
  );
}

/** Registrar el rechazo: motivo, comentario y qué pasa con la oportunidad. */
export function DeclineDialog({ proposal: p, onClose }: Props) {
  const t = useTranslations();
  const errors = useFormErrors();
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const [opportunity, setOpportunity] = useState<'keep_open' | 'mark_lost'>('keep_open');
  const [lostReasonId, setLostReasonId] = useState<string | null>(null);
  const noReasons = !useListValues('proposal_decline_reason').some((v) => v.isActive);
  const open = p.opportunityStatus === 'open';
  const decline = useProposalAction<Record<string, unknown>>(
    (id) => `proposals/${id}/decline`,
    'POST',
    { quiet: true },
  );
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('proposals.declineTitle', { number: p.number })}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant="danger"
            loading={decline.isPending}
            onClick={() =>
              decline.mutate(
                {
                  id: p.id,
                  reasonId,
                  comment: comment.trim() || null,
                  opportunity: open ? opportunity : 'keep_open',
                  ...(open && opportunity === 'mark_lost' && lostReasonId ? { lostReasonId } : {}),
                  version: p.version,
                },
                {
                  onSuccess: () => {
                    toast({ title: t('proposals.declinedToast', { number: p.number }) });
                    onClose();
                  },
                  onError: (error) => errors.fromApi(error),
                },
              )
            }
          >
            {t('proposals.registerDecline')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {noReasons ? <Banner tone="warn">{t('proposals.noDeclineReasons')}</Banner> : null}
        <Field
          label={t('proposals.fields.declineReason')}
          required
          error={errors.errorOf('reasonId')}
        >
          <ListSelect list="proposal_decline_reason" value={reasonId} onChange={setReasonId} />
        </Field>
        <Field label={t('proposals.comment')}>
          <Textarea value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} />
        </Field>
        {open ? (
          <Field label={t('proposals.fields.opportunityAfter')}>
            <Segmented
              label={t('proposals.fields.opportunityAfter')}
              value={opportunity}
              onChange={setOpportunity}
              options={[
                { value: 'keep_open', label: t('proposals.keepOpen') },
                { value: 'mark_lost', label: t('proposals.markLost') },
              ]}
            />
          </Field>
        ) : null}
        {open && opportunity === 'mark_lost' ? (
          <Field
            label={t('opportunities.fields.lostReasonId')}
            required
            error={errors.errorOf('lostReasonId')}
          >
            <ListSelect list="lost_reason" value={lostReasonId} onChange={setLostReasonId} />
          </Field>
        ) : null}
      </div>
    </Dialog>
  );
}

export function WithdrawDialog({ proposal: p, onClose }: Props) {
  const t = useTranslations();
  const [comment, setComment] = useState('');
  const withdraw = useProposalAction<{ comment: string | null; version: number }>(
    (id) => `proposals/${id}/withdraw`,
  );
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('proposals.withdrawTitle', { number: p.number })}
      description={t('proposals.withdrawBody')}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant="danger"
            loading={withdraw.isPending}
            onClick={() =>
              withdraw.mutate(
                { id: p.id, comment: comment.trim() || null, version: p.version },
                { onSuccess: onClose },
              )
            }
          >
            {t('proposals.withdraw')}
          </Button>
        </>
      }
    >
      <Field label={t('proposals.comment')}>
        <Textarea value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} />
      </Field>
    </Dialog>
  );
}

/** Vencida: "Renovar validez" crea una versión nueva con la fecha elegida. */
export function RenewDialog({
  proposal: p,
  onClose,
  onDone,
}: Props & { onDone: (p: ProposalDto) => void }) {
  const t = useTranslations();
  const client = useQueryClient();
  const errors = useFormErrors();
  const [validUntil, setValidUntil] = useState(addDaysIso(todayIso(), 30));
  const renew = useProposalAction<{ validUntil: string; version: number }>(
    (id) => `proposals/${id}/renew`,
    'POST',
    { quiet: true },
  );
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('proposals.renewTitle', { number: p.number })}
      description={t('proposals.renewBody')}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant="primary"
            loading={renew.isPending}
            onClick={() =>
              renew.mutate(
                { id: p.id, validUntil, version: p.version },
                {
                  onSuccess: (next) => {
                    void refreshProposals(client, p.id);
                    onDone(next);
                  },
                  onError: (error) => errors.fromApi(error),
                },
              )
            }
          >
            {t('proposals.renew')}
          </Button>
        </>
      }
    >
      <Field label={t('proposals.fields.validUntil')} error={errors.errorOf('validUntil')}>
        <Input
          type="date"
          min={todayIso()}
          value={validUntil}
          onChange={(e) => setValidUntil(e.target.value)}
        />
      </Field>
    </Dialog>
  );
}
