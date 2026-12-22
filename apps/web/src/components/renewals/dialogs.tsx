'use client';

import {
  CreateServiceSchema,
  type CreateService,
  type HealthDto,
  type HealthStatus,
  type ProductRecurrence,
  type RenewalDto,
  type RenewalMode,
  type ServiceCandidates,
  type ServiceDto,
} from '@crm/contracts';
import { Button, Checkbox, Dialog, Field, Input, Select, Skeleton, Textarea, toast } from '@crm/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ProductPicker } from '@/components/catalog/discounts';
import {
  CustomerSelect,
  ListSelect,
  MemberSelect,
  useListValues,
} from '@/components/customers/pickers';
import { LoadError } from '@/components/load-error';
import { CurrencySelect } from '@/components/opportunities/create';
import { todayIso } from '@/components/opportunities/bits';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import {
  refreshServices,
  serviceHref,
  useRenewalSettings,
  useServiceAction,
  useServiceCandidates,
} from '@/lib/renewals';
import { useFormErrors } from '@/lib/use-form-errors';

const RECURRENCES: ProductRecurrence[] = [
  'monthly',
  'quarterly',
  'semiannual',
  'yearly',
  'one_time',
];
const MODES: RenewalMode[] = ['manual', 'automatic_informative'];
const amountOf = (v: string) => v.trim().replace(',', '.');
const intOrNull = (v: string) => (v.trim() === '' ? null : Number(v));

function RecurrenceSelect({
  value,
  onChange,
}: {
  value: ProductRecurrence;
  onChange: (v: ProductRecurrence) => void;
}) {
  const t = useTranslations('proposals.recurrence');
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value as ProductRecurrence)}>
      {RECURRENCES.map((r) => (
        <option key={r} value={r}>
          {t(r)}
        </option>
      ))}
    </Select>
  );
}

function ModeSelect({
  value,
  onChange,
}: {
  value: RenewalMode;
  onChange: (v: RenewalMode) => void;
}) {
  const t = useTranslations('renewals.modes');
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value as RenewalMode)}>
      {MODES.map((m) => (
        <option key={m} value={m}>
          {t(m)}
        </option>
      ))}
    </Select>
  );
}

// ── F08: registrar servicios desde un cierre ganado o una propuesta aceptada ──

type Candidate = ServiceCandidates['candidates'][number] & {
  include: boolean;
  amount: string;
  term: string;
  mode: RenewalMode;
};

export function RegisterServicesDialog({
  opportunityId,
  onClose,
}: {
  opportunityId: string;
  onClose: () => void;
}) {
  const t = useTranslations();
  const query = useServiceCandidates(opportunityId);
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('renewals.register.title')}
      description={t('renewals.register.body')}
      size="lg"
    >
      {query.error ? (
        <LoadError error={query.error} retry={query.refetch} />
      ) : !query.data ? (
        <Skeleton className="h-40" />
      ) : (
        <RegisterForm data={query.data} onClose={onClose} />
      )}
    </Dialog>
  );
}

function RegisterForm({ data, onClose }: { data: ServiceCandidates; onClose: () => void }) {
  const t = useTranslations();
  const client = useQueryClient();
  const errors = useFormErrors();
  const [startDate, setStartDate] = useState(data.startDate);
  const [rows, setRows] = useState<Candidate[]>(() =>
    data.candidates.map((c) => ({
      ...c,
      include: c.selected && !c.alreadyRegistered,
      amount: c.recurringAmount,
      term: c.termMonths ? String(c.termMonths) : c.recurrence === 'one_time' ? '' : '12',
      mode: 'manual',
    })),
  );
  const patch = (i: number, next: Partial<Candidate>) =>
    setRows((all) => all.map((r, j) => (j === i ? { ...r, ...next } : r)));
  const chosen = rows.filter((r) => r.include);
  const save = useMutation({
    mutationFn: () => {
      const services: CreateService[] = chosen.map((r) => ({
        partyId: data.party.id,
        originOpportunityId: data.opportunity.id,
        originProposalLineId: r.originProposalLineId,
        productId: r.productId,
        name: r.name.trim(),
        description: r.description,
        recurrence: r.recurrence,
        recurringAmount: amountOf(r.amount),
        currency: r.currency,
        startDate,
        termMonths: intOrNull(r.term),
        renewalMode: r.mode,
      }));
      return api<{ ids: string[] }>('services/bulk', { method: 'POST', body: { services } });
    },
    onSuccess: ({ ids }) => {
      toast({ title: t('renewals.register.done', { count: ids.length }) });
      void refreshServices(client);
      onClose();
    },
    onError: (error) => errors.fromApi(error),
  });
  return (
    <div className="flex flex-col gap-4">
      <Field label={t('renewals.fields.startDate')} error={errors.errorOf('services.0.startDate')}>
        <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
      </Field>
      {rows.length === 0 ? (
        <p className="text-ink-2 text-sm">{t('renewals.register.empty')}</p>
      ) : (
        <ul className="divide-line flex flex-col divide-y">
          {rows.map((r, i) => (
            <li key={`${r.originProposalLineId ?? 'o'}-${i}`} className="flex flex-col gap-2 py-3">
              <label className="flex items-center gap-2 text-sm font-medium">
                <Checkbox
                  checked={r.include}
                  onCheckedChange={(v) => patch(i, { include: v === true })}
                />
                {r.name}
                {r.alreadyRegistered ? (
                  <span className="text-ink-2 font-normal">· {t('renewals.register.already')}</span>
                ) : null}
              </label>
              {r.include ? (
                <div className="grid gap-3 pl-6 sm:grid-cols-2">
                  <Field
                    label={t('renewals.fields.name')}
                    error={errors.errorOf(`services.${chosen.indexOf(r)}.name`)}
                  >
                    <Input
                      value={r.name}
                      maxLength={300}
                      onChange={(e) => patch(i, { name: e.target.value })}
                    />
                  </Field>
                  <Field label={t('renewals.fields.recurrence')}>
                    <RecurrenceSelect
                      value={r.recurrence}
                      onChange={(v) => patch(i, { recurrence: v })}
                    />
                  </Field>
                  <Field
                    label={t('renewals.fields.recurringAmount')}
                    error={errors.errorOf(`services.${chosen.indexOf(r)}.recurringAmount`)}
                  >
                    <span className="flex gap-2">
                      <Input
                        inputMode="decimal"
                        value={r.amount}
                        onChange={(e) => patch(i, { amount: e.target.value })}
                      />
                      <span className="w-24 shrink-0">
                        <CurrencySelect
                          aria-label={t('renewals.fields.currency')}
                          value={r.currency}
                          onChange={(v) => patch(i, { currency: v })}
                        />
                      </span>
                    </span>
                  </Field>
                  <Field
                    label={t('renewals.fields.termMonths')}
                    hint={t('renewals.fields.termMonthsHint')}
                    error={errors.errorOf(`services.${chosen.indexOf(r)}.termMonths`)}
                  >
                    <Input
                      type="number"
                      min={1}
                      max={120}
                      value={r.term}
                      onChange={(e) => patch(i, { term: e.target.value })}
                    />
                  </Field>
                  <Field label={t('renewals.fields.renewalMode')}>
                    <ModeSelect value={r.mode} onChange={(v) => patch(i, { mode: v })} />
                  </Field>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>{t('renewals.register.skip')}</Button>
        <Button
          variant="primary"
          loading={save.isPending}
          disabled={chosen.length === 0}
          onClick={() => save.mutate()}
        >
          {t('renewals.register.submit', { count: chosen.length })}
        </Button>
      </div>
    </div>
  );
}

// ── Alta y edición ────────────────────────────────────────────────

/** Alta manual (desde el listado o la ficha del cliente) o edición de un servicio. */
export function ServiceFormDialog({
  service,
  party,
  onClose,
}: {
  service?: ServiceDto;
  party?: { id: string; name: string };
  onClose: () => void;
}) {
  const t = useTranslations();
  const router = useRouter();
  const client = useQueryClient();
  const { me } = useSession();
  const errors = useFormErrors();
  const settings = useRenewalSettings();
  const [partyId, setPartyId] = useState<string | null>(service?.party.id ?? party?.id ?? null);
  const [productId, setProductId] = useState<string | null>(service?.product?.id ?? null);
  const [name, setName] = useState(service?.name ?? '');
  const [description, setDescription] = useState(service?.description ?? '');
  const [recurrence, setRecurrence] = useState<ProductRecurrence>(service?.recurrence ?? 'monthly');
  const [amount, setAmount] = useState(service?.recurringAmount ?? '');
  const [currency, setCurrency] = useState(service?.currency ?? me.organization.baseCurrency ?? '');
  const [startDate, setStartDate] = useState(todayIso());
  const [term, setTerm] = useState(service ? String(service.termMonths ?? '') : '12');
  const [endDate, setEndDate] = useState(service?.currentTerm?.endDate ?? '');
  const [mode, setMode] = useState<RenewalMode>(service?.renewalMode ?? 'manual');
  const [notice, setNotice] = useState(service ? String(service.renewalNoticeDays) : '');
  const [ownerId, setOwnerId] = useState(service?.owner.id ?? me.member.id);
  const noticeDefault = settings.data?.renewalNoticeDays ?? 30;

  const save = useMutation({
    mutationFn: async () => {
      const common = {
        productId,
        name: name.trim(),
        description: description.trim() || null,
        recurrence,
        recurringAmount: amountOf(amount),
        currency,
        termMonths: intOrNull(term),
        renewalMode: mode,
        ...(notice.trim() ? { renewalNoticeDays: Number(notice) } : {}),
        ownerId,
      };
      if (service) {
        // El fin sólo se envía si cambió: corrige el período en curso.
        const end =
          endDate !== (service.currentTerm?.endDate ?? '') ? { endDate: endDate || null } : {};
        return api<ServiceDto>(`services/${service.id}`, {
          method: 'PATCH',
          body: { ...common, ...end, version: service.version },
        });
      }
      const body = errors.check(CreateServiceSchema, {
        ...common,
        partyId: partyId ?? '',
        startDate,
        ...(endDate ? { endDate } : {}),
      });
      if (!body) throw new Error('invalid');
      return api<ServiceDto>('services', { method: 'POST', body });
    },
    onSuccess: (s) => {
      client.setQueryData(['service', s.id], s);
      void refreshServices(client, s.id);
      if (service) toast({ title: t('renewals.saved') });
      else {
        toast({ title: t('renewals.created', { name: s.name }) });
        router.push(serviceHref(s.id));
      }
      onClose();
    },
    onError: (error) => {
      if (error instanceof Error && error.message === 'invalid') return;
      errors.fromApi(error);
    },
  });
  const decided = service?.renewal
    ? !['upcoming', 'in_progress'].includes(service.renewal.status)
    : false;

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      dirty={!service && name.trim() !== ''}
      size="lg"
      title={service ? t('renewals.editTitle', { name: service.name }) : t('renewals.new')}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant="primary"
            loading={save.isPending}
            disabled={!name.trim() || !amount.trim() || (!service && !partyId)}
            onClick={() => save.mutate()}
          >
            {t('ui.save')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {!service ? (
          <Field label={t('renewals.fields.party')} required error={errors.errorOf('partyId')}>
            <CustomerSelect
              value={partyId}
              onChange={setPartyId}
              disabled={Boolean(party)}
              {...(party ? { selectedLabel: party.name } : {})}
            />
          </Field>
        ) : null}
        <Field label={t('renewals.fields.product')} hint={t('renewals.fields.productHint')}>
          <ProductPicker
            value={productId}
            onChange={setProductId}
            onPick={(p) => {
              if (!name.trim()) setName(p.name);
              setRecurrence(p.recurrence);
              if (!amount.trim() && p.defaultPrice) {
                setAmount(p.defaultPrice.unitPrice);
                setCurrency(p.defaultPrice.currency);
              }
            }}
          />
        </Field>
        <Field label={t('renewals.fields.name')} required error={errors.errorOf('name')}>
          <Input value={name} maxLength={300} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('renewals.fields.recurrence')}>
          <RecurrenceSelect value={recurrence} onChange={setRecurrence} />
        </Field>
        <Field
          label={t('renewals.fields.recurringAmount')}
          required
          hint={
            service && decided ? undefined : service ? t('renewals.fields.amountHint') : undefined
          }
          error={errors.errorOf('recurringAmount')}
        >
          <span className="flex gap-2">
            <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            <span className="w-24 shrink-0">
              <CurrencySelect
                aria-label={t('renewals.fields.currency')}
                value={currency}
                onChange={setCurrency}
              />
            </span>
          </span>
        </Field>
        {!service ? (
          <Field
            label={t('renewals.fields.startDate')}
            required
            error={errors.errorOf('startDate')}
          >
            <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </Field>
        ) : null}
        <Field
          label={t('renewals.fields.termMonths')}
          hint={t('renewals.fields.termMonthsHint')}
          error={errors.errorOf('termMonths')}
        >
          <Input
            type="number"
            min={1}
            max={120}
            value={term}
            onChange={(e) => setTerm(e.target.value)}
          />
        </Field>
        <Field
          label={t(service ? 'renewals.fields.currentEnd' : 'renewals.fields.endDate')}
          hint={t('renewals.fields.endDateHint')}
          error={errors.errorOf('endDate')}
        >
          <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
        </Field>
        <Field label={t('renewals.fields.renewalMode')} hint={t(`renewals.modeHints.${mode}`)}>
          <ModeSelect value={mode} onChange={setMode} />
        </Field>
        <Field
          label={t('renewals.fields.renewalNoticeDays')}
          hint={t('renewals.fields.noticeHint', { days: noticeDefault })}
          error={errors.errorOf('renewalNoticeDays')}
        >
          <Input
            type="number"
            min={0}
            max={365}
            placeholder={String(noticeDefault)}
            value={notice}
            onChange={(e) => setNotice(e.target.value)}
          />
        </Field>
        <Field label={t('renewals.fields.owner')} error={errors.errorOf('ownerId')}>
          <MemberSelect
            value={ownerId}
            onChange={(v) => setOwnerId(v ?? me.member.id)}
            {...(service ? { selectedLabel: service.owner.name } : {})}
          />
        </Field>
        <div className="sm:col-span-2">
          <Field label={t('renewals.fields.description')}>
            <Textarea
              maxLength={4000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>
        </div>
      </div>
    </Dialog>
  );
}

// ── Renovación ────────────────────────────────────────────────────

interface RenewalProps {
  service: ServiceDto;
  renewal: RenewalDto;
  onClose: () => void;
}

/** F09 alternativa: nuevo período sin negociar. Por defecto, misma duración e importe. */
export function DirectRenewalDialog({ service: s, renewal, onClose }: RenewalProps) {
  const t = useTranslations();
  const errors = useFormErrors();
  const [term, setTerm] = useState(String(s.termMonths ?? ''));
  const [endDate, setEndDate] = useState('');
  const [amount, setAmount] = useState(s.recurringAmount);
  const [currency, setCurrency] = useState(s.currency);
  const renew = useServiceAction<Record<string, unknown>>((id) => `renewals/${id}/renew`);
  const save = () =>
    renew.mutate(
      {
        id: renewal.id,
        ...(term.trim() ? { termMonths: Number(term) } : {}),
        ...(endDate ? { endDate } : {}),
        recurringAmount: amountOf(amount),
        currency,
        version: renewal.version,
      },
      {
        onSuccess: () => {
          toast({ title: t('renewals.renewedToast', { name: s.name }) });
          onClose();
        },
        onError: (error) => errors.fromApi(error),
      },
    );
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('renewals.direct.title', { name: s.name })}
      description={t('renewals.direct.body')}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button variant="primary" loading={renew.isPending} onClick={save}>
            {t('renewals.direct.submit')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('renewals.fields.termMonths')} error={errors.errorOf('termMonths')}>
          <Input
            type="number"
            min={1}
            max={120}
            value={term}
            onChange={(e) => setTerm(e.target.value)}
          />
        </Field>
        <Field
          label={t('renewals.fields.endDate')}
          hint={t('renewals.direct.endHint')}
          error={errors.errorOf('endDate')}
        >
          <Input
            type="date"
            min={renewal.dueDate}
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
          />
        </Field>
        <Field
          label={t('renewals.fields.recurringAmount')}
          error={errors.errorOf('recurringAmount')}
        >
          <span className="flex gap-2">
            <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            <span className="w-24 shrink-0">
              <CurrencySelect
                aria-label={t('renewals.fields.currency')}
                value={currency}
                onChange={setCurrency}
              />
            </span>
          </span>
        </Field>
      </div>
    </Dialog>
  );
}

/** No renovado, con motivo. Sobre una renovación automática, la deshace. */
export function NotRenewedDialog({ service: s, renewal, onClose }: RenewalProps) {
  const t = useTranslations();
  const errors = useFormErrors();
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const noReasons = !useListValues('service_not_renewed_reason').some((v) => v.isActive);
  const action = useServiceAction<Record<string, unknown>>((id) => `renewals/${id}/not-renewed`);
  const undoing = renewal.status === 'renewed' && renewal.isAutomatic;
  const save = () =>
    action.mutate(
      { id: renewal.id, reasonId, comment: comment.trim() || null, version: renewal.version },
      {
        onSuccess: () => {
          toast({ title: t('renewals.notRenewedToast', { name: s.name }) });
          onClose();
        },
        onError: (error) => errors.fromApi(error),
      },
    );
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('renewals.notRenewed.title', { name: s.name })}
      description={t(undoing ? 'renewals.notRenewed.undoBody' : 'renewals.notRenewed.body')}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button variant="danger" loading={action.isPending} disabled={!reasonId} onClick={save}>
            {t('renewals.markNotRenewed')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field
          label={t('renewals.fields.reason')}
          required
          hint={noReasons ? t('renewals.noNotRenewedReasons') : undefined}
          error={errors.errorOf('reasonId')}
        >
          <ListSelect list="service_not_renewed_reason" value={reasonId} onChange={setReasonId} />
        </Field>
        <Field label={t('renewals.fields.comment')}>
          <Textarea maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}

/** Baja anticipada del servicio, con motivo. */
export function CancelServiceDialog({
  service: s,
  onClose,
}: {
  service: ServiceDto;
  onClose: () => void;
}) {
  const t = useTranslations();
  const errors = useFormErrors();
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const noReasons = !useListValues('service_cancel_reason').some((v) => v.isActive);
  const cancel = useServiceAction<Record<string, unknown>>((id) => `services/${id}/cancel`);
  const save = () =>
    cancel.mutate(
      { id: s.id, reasonId, comment: comment.trim() || null, version: s.version },
      {
        onSuccess: () => {
          toast({ title: t('renewals.cancelledToast', { name: s.name }) });
          onClose();
        },
        onError: (error) => errors.fromApi(error),
      },
    );
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('renewals.cancelService.title', { name: s.name })}
      description={t('renewals.cancelService.body')}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button variant="danger" loading={cancel.isPending} disabled={!reasonId} onClick={save}>
            {t('renewals.cancelService.submit')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field
          label={t('renewals.fields.reason')}
          required
          hint={noReasons ? t('renewals.noCancelReasons') : undefined}
          error={errors.errorOf('reasonId')}
        >
          <ListSelect list="service_cancel_reason" value={reasonId} onChange={setReasonId} />
        </Field>
        <Field label={t('renewals.fields.comment')}>
          <Textarea maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}

// ── Salud manual (R17) ────────────────────────────────────────────

const HEALTH: HealthStatus[] = ['active', 'at_risk', 'inactive'];

export function HealthDialog({
  partyId,
  health,
  onClose,
}: {
  partyId: string;
  health: HealthDto;
  onClose: () => void;
}) {
  const t = useTranslations();
  const client = useQueryClient();
  const errors = useFormErrors();
  const [status, setStatus] = useState<HealthStatus>(health.status ?? 'active');
  const [reason, setReason] = useState(health.manual?.reason ?? '');
  const set = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<HealthDto>(`customers/${partyId}/health`, { method: 'PUT', body }),
    onSuccess: (h) => {
      client.setQueryData(['health', partyId], h);
      void client.invalidateQueries({ queryKey: ['customer', partyId] });
      void client.invalidateQueries({ queryKey: ['services'] });
      onClose();
    },
    onError: (error) => errors.fromApi(error),
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('renewals.health.setTitle')}
      description={t('renewals.health.setBody')}
      footer={
        <>
          {health.isManual ? (
            <Button loading={set.isPending} onClick={() => set.mutate({ mode: 'auto' })}>
              {t('renewals.health.backToAuto')}
            </Button>
          ) : null}
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant="primary"
            loading={set.isPending}
            disabled={!reason.trim()}
            onClick={() => set.mutate({ mode: 'manual', status, reason: reason.trim() })}
          >
            {t('ui.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('renewals.health.label')}>
          <Select value={status} onChange={(e) => setStatus(e.target.value as HealthStatus)}>
            {HEALTH.map((h) => (
              <option key={h} value={h}>
                {t(`renewals.health.statuses.${h}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('renewals.fields.reason')} required error={errors.errorOf('reason')}>
          <Textarea maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}
