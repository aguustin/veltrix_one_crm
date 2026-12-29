'use client';

import type { ProposalDto, ProposalVersionDto } from '@crm/contracts';
import {
  Badge,
  Banner,
  Button,
  buttonClass,
  EmptyState,
  IconButton,
  Menu,
  MenuItem,
  MenuSeparator,
  Segmented,
  Select,
  Skeleton,
  Tabs,
  toast,
  type TabItem,
} from '@crm/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Ban,
  Check,
  Copy,
  Download,
  Ellipsis,
  Pencil,
  RefreshCw,
  Send,
  SearchX,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { CustomerLink, Member, When } from '@/components/customers/bits';
import { History } from '@/components/customers/history';
import { Timeline } from '@/components/customers/timeline';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api, ApiError } from '@/lib/client-api';
import { useLookups } from '@/lib/customers';
import { opportunityHref } from '@/lib/opportunities';
import {
  proposalEditHref,
  proposalHref,
  refreshProposals,
  useProposal,
  useProposalAction,
} from '@/lib/proposals';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';
import { useLabel } from '@/lib/use-label';
import { Money, ProposalStatusBadge, useDiscountLabel, VersionStatusBadge } from './bits';
import { DocumentPreview, VersionContent } from './content';
import {
  AcceptDialog,
  DecideDialog,
  DeclineDialog,
  RenewDialog,
  SendDialog,
  SubmitDialog,
  usePdfDownload,
  WithdrawDialog,
} from './dialogs';
import { ComposeButton } from '@/components/communication/composer';
import { Comments } from '@/components/customers/comments';

export function ProposalDetail({ id }: { id: string }) {
  const t = useTranslations();
  const proposal = useProposal(id);
  if (proposal.error && !proposal.data) {
    if (proposal.error instanceof ApiError && proposal.error.status === 404)
      return (
        <EmptyState
          icon={SearchX}
          title={t('proposals.notFound')}
          actions={
            <Link href="/proposals" className={buttonClass()}>
              {t('proposals.backToList')}
            </Link>
          }
        />
      );
    return <LoadError error={proposal.error} retry={proposal.refetch} />;
  }
  if (!proposal.data)
    return (
      <div aria-busy className="flex flex-col gap-4">
        <Skeleton className="h-7 w-1/3" />
        <Skeleton className="h-64" />
      </div>
    );
  return <Detail proposal={proposal.data} />;
}

type Dialogs =
  'submit' | 'approve' | 'reject' | 'send' | 'accept' | 'decline' | 'withdraw' | 'renew' | null;

const OPEN = ['draft', 'pending_approval', 'approved', 'sent', 'expired'];

function Detail({ proposal: p }: { proposal: ProposalDto }) {
  const t = useTranslations('proposals');
  const router = useRouter();
  const params = useSearchParams();
  const { can } = useSession();
  const [dialog, setDialog] = useState<Dialogs>(null);

  const tabs: TabItem[] = [
    { value: 'content', label: t('tabs.content'), content: <ContentTab proposal={p} /> },
    { value: 'versions', label: t('tabs.versions'), content: <VersionsTab proposal={p} /> },
    { value: 'approvals', label: t('tabs.approvals'), content: <ApprovalsTab proposal={p} /> },
    {
      value: 'comments',
      label: t('tabs.comments'),
      content: <Comments target="proposal" id={p.id} />,
    },
    ...(p.opportunity.restricted
      ? []
      : [
          {
            value: 'activity',
            label: t('tabs.activity'),
            content: (
              <Timeline
                record={{
                  type: 'opportunity',
                  id: p.opportunity.id,
                  name: p.opportunity.name,
                  canEdit: false,
                }}
              />
            ),
          },
        ]),
    ...(can('audit.view')
      ? [
          {
            value: 'history',
            label: t('tabs.history'),
            content: <History path={`proposals/${p.id}`} queryKey={['proposal', p.id]} />,
          },
        ]
      : []),
  ];
  const requested = params.get('tab');
  const tab = tabs.find((x) => x.value === requested)?.value ?? 'content';

  return (
    <>
      <Header proposal={p} onDialog={setDialog} />
      <Notices proposal={p} onDialog={setDialog} />
      <Tabs
        label={t('recordTabs')}
        value={tab}
        onChange={(value) =>
          window.history.replaceState(
            null,
            '',
            value === 'content' ? proposalHref(p.id) : `${proposalHref(p.id)}?tab=${value}`,
          )
        }
        items={tabs}
      />
      {dialog === 'submit' ? <SubmitDialog proposal={p} onClose={() => setDialog(null)} /> : null}
      {dialog === 'approve' || dialog === 'reject' ? (
        <DecideDialog proposal={p} outcome={dialog} onClose={() => setDialog(null)} />
      ) : null}
      {dialog === 'send' ? <SendDialog proposal={p} onClose={() => setDialog(null)} /> : null}
      {dialog === 'accept' ? <AcceptDialog proposal={p} onClose={() => setDialog(null)} /> : null}
      {dialog === 'decline' ? <DeclineDialog proposal={p} onClose={() => setDialog(null)} /> : null}
      {dialog === 'withdraw' ? (
        <WithdrawDialog proposal={p} onClose={() => setDialog(null)} />
      ) : null}
      {dialog === 'renew' ? (
        <RenewDialog
          proposal={p}
          onClose={() => setDialog(null)}
          onDone={(next) => router.push(proposalEditHref(next.id))}
        />
      ) : null}
    </>
  );
}

/** Lo que se puede hacer en cada estado (docs/ux-ui.md §7.6). */
function useActions(p: ProposalDto) {
  const v = p.current;
  const editableVersion = ['draft', 'changes_requested', 'approved'].includes(v.status);
  const needsApproval = v.approvalRequired.length > 0 && v.status !== 'approved';
  return {
    edit: p.can.edit && editableVersion && p.status !== 'expired',
    newVersion: p.can.edit && p.status === 'sent',
    submit: p.can.edit && editableVersion && needsApproval,
    decide: p.can.approve && v.status === 'pending_approval',
    send: p.can.edit && editableVersion && !needsApproval,
    decide_customer: p.can.edit && p.status === 'sent',
    renew: p.can.edit && p.status === 'expired',
    withdraw: p.can.edit && OPEN.includes(p.status),
    delete: p.can.delete && p.firstSentAt === null,
  };
}

function Header({
  proposal: p,
  onDialog,
}: {
  proposal: ProposalDto;
  onDialog: (d: Dialogs) => void;
}) {
  const t = useTranslations();
  const vt = useTranslations('proposals');
  const router = useRouter();
  const client = useQueryClient();
  const format = useFormat();
  const { can } = useSession();
  const { showError } = useErrors();
  const actions = useActions(p);
  const pdf = usePdfDownload(p);
  const newVersion = useProposalAction<{ version: number }>((id) => `proposals/${id}/versions`);
  const duplicate = useMutation({
    mutationFn: () => api<ProposalDto>(`proposals/${p.id}/duplicate`, { method: 'POST' }),
    onSuccess: (copy) => {
      toast({ title: t('proposals.duplicated', { number: copy.number }) });
      void refreshProposals(client);
      router.push(proposalEditHref(copy.id));
    },
    onError: showError,
  });
  const restore = useMutation({
    mutationFn: () => api(`proposals/${p.id}/restore`, { method: 'POST' }),
    onError: showError,
    onSettled: () => refreshProposals(client, p.id),
  });
  const remove = useMutation({
    mutationFn: () => api(`proposals/${p.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast({
        title: t('proposals.deleted', { number: p.number }),
        action: { label: t('common.undo'), onClick: () => restore.mutate() },
      });
      router.push('/proposals');
      void refreshProposals(client);
    },
    onError: showError,
  });
  return (
    <header className="mb-4">
      <Link
        href="/proposals"
        className="text-ink-2 hover:text-ink mb-2 inline-flex items-center gap-1 text-sm"
      >
        <ArrowLeft size={14} aria-hidden />
        {t('proposals.backToList')}
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold">
            <span className="tabular-nums">{p.number}</span>
            <span className="truncate">{p.title}</span>
            <ProposalStatusBadge status={p.status} />
            <span className="text-ink-2 text-sm font-normal">
              {vt('versionShort', { version: p.versionNumber })}
            </span>
          </h1>
          <p className="text-ink-2 mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <CustomerLink customer={p.party} icon />
            {p.opportunity.restricted ? (
              <span>{p.opportunity.name}</span>
            ) : (
              <Link href={opportunityHref(p.opportunity.id)} className="hover:underline">
                {p.opportunity.name}
              </Link>
            )}
            <span className="text-ink font-medium">
              <Money value={p.total} currency={p.currency} />
            </span>
            <span>{t('proposals.validUntilOn', { date: format.day(p.validUntil) })}</span>
            <Member member={p.owner} />
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {actions.decide ? (
            <>
              <Button variant="primary" icon={ThumbsUp} onClick={() => onDialog('approve')}>
                {t('proposals.approve')}
              </Button>
              <Button icon={ThumbsDown} onClick={() => onDialog('reject')}>
                {t('proposals.reject')}
              </Button>
            </>
          ) : null}
          {actions.edit ? (
            <Link href={proposalEditHref(p.id)} className={buttonClass()}>
              <Pencil size={16} strokeWidth={1.5} aria-hidden />
              {t('proposals.edit')}
            </Link>
          ) : null}
          {actions.newVersion ? (
            <Button
              icon={Pencil}
              loading={newVersion.isPending}
              onClick={() =>
                newVersion.mutate(
                  { id: p.id, version: p.version },
                  { onSuccess: (next) => router.push(proposalEditHref(next.id)) },
                )
              }
            >
              {t('proposals.edit')}
            </Button>
          ) : null}
          {actions.submit ? (
            <Button variant="primary" icon={Send} onClick={() => onDialog('submit')}>
              {t('proposals.submit')}
            </Button>
          ) : null}
          {actions.send ? (
            <Button icon={Send} onClick={() => onDialog('send')}>
              {t('proposals.downloadAndSend')}
            </Button>
          ) : null}
          {actions.send ? (
            <ComposeButton
              variant="primary"
              label={t('proposals.sendByEmail')}
              origin={{ proposalId: p.id, opportunityId: p.opportunity.id }}
            />
          ) : null}
          {actions.decide_customer ? (
            <>
              <Button variant="primary" icon={Check} onClick={() => onDialog('accept')}>
                {t('proposals.registerAccept')}
              </Button>
              <Button icon={X} onClick={() => onDialog('decline')}>
                {t('proposals.registerDecline')}
              </Button>
            </>
          ) : null}
          {actions.renew ? (
            <Button variant="primary" icon={RefreshCw} onClick={() => onDialog('renew')}>
              {t('proposals.renew')}
            </Button>
          ) : null}
          {p.current.lockedAt ? (
            <Button
              icon={Download}
              loading={pdf.busy}
              onClick={() => void pdf.download(p.current.id, true)}
            >
              {t('proposals.downloadPdf')}
            </Button>
          ) : null}
          <Menu trigger={<IconButton icon={Ellipsis} label={t('ui.more')} />}>
            {can('proposals.create') ? (
              <MenuItem icon={Copy} onSelect={() => duplicate.mutate()}>
                {t('proposals.duplicate')}
              </MenuItem>
            ) : null}
            {actions.withdraw ? (
              <MenuItem icon={Ban} onSelect={() => onDialog('withdraw')}>
                {t('proposals.withdraw')}
              </MenuItem>
            ) : null}
            {actions.delete ? (
              <>
                <MenuSeparator />
                <MenuItem icon={Trash2} danger onSelect={() => remove.mutate()}>
                  {t('proposals.delete')}
                </MenuItem>
              </>
            ) : null}
          </Menu>
        </div>
      </div>
    </header>
  );
}

function Notices({
  proposal: p,
  onDialog,
}: {
  proposal: ProposalDto;
  onDialog: (d: Dialogs) => void;
}) {
  const t = useTranslations('proposals');
  const format = useFormat();
  const label = useLabel();
  const { data: lookups } = useLookups();
  const v = p.current;
  const notices: React.ReactNode[] = [];
  const lastRejection = v.approvals.find((a) => a.status === 'rejected');
  if (v.status === 'changes_requested' && lastRejection)
    notices.push(
      <Banner key="changes" tone="danger">
        {t('changesRequestedBy', { name: lastRejection.approver.name })}
        {lastRejection.comment ? `: ${lastRejection.comment}` : null}
      </Banner>,
    );
  if (v.status === 'pending_approval')
    notices.push(
      <Banner key="pending" tone="warn">
        {t('pendingBanner', {
          names: v.approvals
            .filter((a) => a.status === 'pending')
            .map((a) => a.approver.name)
            .join(', '),
        })}
      </Banner>,
    );
  if (
    ['draft', 'changes_requested'].includes(v.status) &&
    v.approvalRequired.length > 0 &&
    p.can.edit
  )
    notices.push(
      <Banner key="required" tone="info">
        {t('approvalRequired', { rules: v.approvalRequired.map((r) => r.name).join(', ') })}
      </Banner>,
    );
  if (p.status === 'expired')
    notices.push(
      <Banner
        key="expired"
        tone="warn"
        action={
          p.can.edit ? (
            <Button size="sm" onClick={() => onDialog('renew')}>
              {t('renew')}
            </Button>
          ) : null
        }
      >
        {t('expiredBanner', { date: format.day(p.validUntil) })}
      </Banner>,
    );
  const decision = p.decisions[0];
  if (decision && (p.status === 'accepted' || p.status === 'declined')) {
    const reason = lookups?.lists.proposal_decline_reason?.find((x) => x.id === decision.reasonId);
    notices.push(
      <Banner key="decision" tone={decision.decision === 'accepted' ? 'ok' : 'info'}>
        {t(decision.decision === 'accepted' ? 'acceptedBanner' : 'declinedBanner', {
          date: format.day(decision.decidedAt),
          name: decision.decidedBy?.name ?? decision.decidedByName ?? '—',
          version: decision.versionNumber,
        })}
        {reason ? ` · ${label(reason.label)}` : null}
        {decision.comment ? ` · ${decision.comment}` : null}
      </Banner>,
    );
  }
  return notices.length > 0 ? <div className="mb-4 flex flex-col gap-2">{notices}</div> : null;
}

function ContentTab({ proposal: p }: { proposal: ProposalDto }) {
  const t = useTranslations('proposals');
  const [mode, setMode] = useState<'content' | 'preview'>('content');
  return (
    <div className="flex flex-col gap-3">
      <div>
        <Segmented
          label={t('viewMode')}
          value={mode}
          onChange={setMode}
          options={[
            { value: 'content', label: t('contentView') },
            { value: 'preview', label: t('previewView') },
          ]}
        />
      </div>
      {mode === 'content' ? (
        <VersionContent version={p.current} />
      ) : (
        <DocumentPreview
          path={`proposals/${p.id}/versions/${p.current.id}/preview`}
          queryKey={[p.id, p.current.id, p.current.updatedAt]}
          title={t('previewView')}
        />
      )}
    </div>
  );
}

const useVersion = (proposalId: string, versionId: string | null) =>
  useQuery({
    queryKey: ['proposal', proposalId, 'version', versionId],
    queryFn: () => api<ProposalVersionDto>(`proposals/${proposalId}/versions/${versionId}`),
    enabled: versionId !== null,
  });

/** Versiones inmutables y comparación entre dos de ellas. */
function VersionsTab({ proposal: p }: { proposal: ProposalDto }) {
  const t = useTranslations('proposals');
  const vt = useTranslations('proposals');
  const format = useFormat();
  const pdf = usePdfDownload(p);
  const [left, setLeft] = useState<string | null>(p.versions[1]?.id ?? null);
  const [right, setRight] = useState<string>(p.versions[0]?.id ?? p.current.id);
  return (
    <div className="flex flex-col gap-6">
      <ul className="divide-line flex flex-col divide-y">
        {p.versions.map((x) => (
          <li key={x.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
            <span className="flex items-center gap-2">
              <span className="font-medium">
                {vt('versionShort', { version: x.versionNumber })}
              </span>
              <VersionStatusBadge status={x.status} />
              {x.id === p.acceptedVersionId ? (
                <Badge tone="ok">{t('acceptedVersion')}</Badge>
              ) : null}
            </span>
            <span className="text-ink-2 flex items-center gap-3 text-sm">
              <Money value={x.total} currency={p.currency} />
              {x.sentAt ? t('sentOn', { date: format.date(x.sentAt) }) : <When iso={x.createdAt} />}
              {x.sentAt ? (
                <IconButton
                  icon={Download}
                  label={t('downloadPdf')}
                  onClick={() => void pdf.download(x.id, x.id === p.current.id)}
                />
              ) : null}
            </span>
          </li>
        ))}
      </ul>
      {p.versions.length > 1 ? (
        <section className="flex flex-col gap-3">
          <h2 className="font-semibold">{t('compare')}</h2>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label={t('compareFrom')}
              className="w-auto"
              value={left ?? ''}
              onChange={(e) => setLeft(e.target.value || null)}
            >
              {p.versions.map((x) => (
                <option key={x.id} value={x.id}>
                  {vt('versionShort', { version: x.versionNumber })}
                </option>
              ))}
            </Select>
            <span aria-hidden>→</span>
            <Select
              aria-label={t('compareTo')}
              className="w-auto"
              value={right}
              onChange={(e) => setRight(e.target.value)}
            >
              {p.versions.map((x) => (
                <option key={x.id} value={x.id}>
                  {vt('versionShort', { version: x.versionNumber })}
                </option>
              ))}
            </Select>
          </div>
          <VersionDiff proposalId={p.id} left={left} right={right} />
        </section>
      ) : null}
    </div>
  );
}

function VersionDiff({
  proposalId,
  left,
  right,
}: {
  proposalId: string;
  left: string | null;
  right: string;
}) {
  const t = useTranslations('proposals');
  const format = useFormat();
  const discountLabel = useDiscountLabel();
  const a = useVersion(proposalId, left);
  const b = useVersion(proposalId, right);
  if (a.error || b.error)
    return <LoadError error={a.error ?? b.error} retry={() => void a.refetch()} />;
  if (!a.data || !b.data) return <Skeleton className="h-24" />;
  const currency = b.data.currency;
  const key = (l: ProposalVersionDto['lines'][number]) => `${l.lineType}:${l.productId ?? l.name}`;
  const top = (v: ProposalVersionDto) => v.lines.filter((l) => l.parentLineId === null);
  const before = new Map(top(a.data).map((l) => [key(l), l]));
  const after = new Map(top(b.data).map((l) => [key(l), l]));
  const rows: { name: string; kind: 'added' | 'removed' | 'changed'; detail: string }[] = [];
  const describe = (l: ProposalVersionDto['lines'][number]) =>
    `${format.number(Number(l.quantity))} × ${format.money(l.unitPrice, currency)}${
      discountLabel(l.discount, currency) ? ` − ${discountLabel(l.discount, currency)}` : ''
    } = ${format.money(l.lineTotal, currency)}`;
  for (const [k, l] of after) {
    const old = before.get(k);
    if (!old) rows.push({ name: l.name, kind: 'added', detail: describe(l) });
    else if (
      old.quantity !== l.quantity ||
      old.unitPrice !== l.unitPrice ||
      old.lineTotal !== l.lineTotal ||
      old.name !== l.name ||
      (old.description ?? '') !== (l.description ?? '')
    )
      rows.push({
        name: l.name,
        kind: 'changed',
        detail: `${describe(old)} → ${describe(l)}`,
      });
  }
  for (const [k, l] of before)
    if (!after.has(k)) rows.push({ name: l.name, kind: 'removed', detail: describe(l) });
  const fields: { label: string; from: string; to: string }[] = [
    {
      label: t('totals.total', { currency }),
      from: format.money(a.data.total, currency),
      to: format.money(b.data.total, currency),
    },
    {
      label: t('fields.validUntil'),
      from: format.day(a.data.validUntil),
      to: format.day(b.data.validUntil),
    },
    {
      label: t('fields.globalDiscount'),
      from: discountLabel(a.data.globalDiscount, currency) ?? '—',
      to: discountLabel(b.data.globalDiscount, currency) ?? '—',
    },
    { label: t('fields.terms'), from: a.data.terms ?? '', to: b.data.terms ?? '' },
    { label: t('fields.intro'), from: a.data.intro ?? '', to: b.data.intro ?? '' },
    {
      label: t('fields.notesToCustomer'),
      from: a.data.notesToCustomer ?? '',
      to: b.data.notesToCustomer ?? '',
    },
  ].filter((f) => f.from !== f.to);
  if (rows.length === 0 && fields.length === 0)
    return <p className="text-ink-2 text-sm">{t('noDifferences')}</p>;
  const tone = { added: 'text-ok', removed: 'text-danger line-through', changed: 'text-warn' };
  return (
    <div className="flex flex-col gap-3 text-sm">
      {rows.length > 0 ? (
        <ul className="flex flex-col gap-1">
          {rows.map((r, i) => (
            <li key={i} className="flex flex-wrap gap-2">
              <span className={tone[r.kind]}>{t(`diff.${r.kind}`)}</span>
              <span className="font-medium">{r.name}</span>
              <span className="text-ink-2 tabular-nums">{r.detail}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {fields.length > 0 ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          {fields.map((f) => (
            <div key={f.label} className="contents">
              <dt className="text-ink-2">{f.label}</dt>
              <dd className="whitespace-pre-line">
                {f.from.length > 120 || f.to.length > 120
                  ? t('diff.textChanged')
                  : `${f.from || '—'} → ${f.to || '—'}`}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}

function ApprovalsTab({ proposal: p }: { proposal: ProposalDto }) {
  const t = useTranslations('proposals');
  const format = useFormat();
  const v = p.current;
  if (v.approvals.length === 0 && v.approvalRequired.length === 0)
    return <p className="text-ink-2 text-sm">{t('noApprovals')}</p>;
  const tone = {
    pending: 'text-warn',
    approved: 'text-ok',
    rejected: 'text-danger',
    cancelled: 'text-ink-3',
  } as const;
  return (
    <div className="flex flex-col gap-4">
      {v.approvalRequired.length > 0 && v.approvals.length === 0 ? (
        <ul className="flex flex-col gap-1 text-sm">
          {v.approvalRequired.map((r) => (
            <li key={r.ruleId}>
              <span className="font-medium">{r.name}</span>
              <span className="text-ink-2">
                {' '}
                · {r.reasons.map((x) => t(`reasons.${x}`)).join(', ')}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <ol className="divide-line flex flex-col divide-y">
        {[...v.approvals]
          .sort((a, b) => a.step - b.step || a.requestedAt.localeCompare(b.requestedAt))
          .map((a) => (
            <li key={a.id} className="flex flex-col gap-1 py-2 text-sm">
              <span className="flex flex-wrap items-center gap-2">
                <span className="text-ink-2">{t('step', { step: a.step })}</span>
                <span className="font-medium">{a.ruleName}</span>
                <Member member={a.approver} />
                <span className={tone[a.status]}>{t(`approvalStatuses.${a.status}`)}</span>
              </span>
              <span className="text-ink-2">
                {t('requestedOn', {
                  date: format.dateTime(a.requestedAt),
                  name: a.requestedBy?.name ?? '—',
                })}
                {a.decidedAt ? ` · ${t('decidedOn', { date: format.dateTime(a.decidedAt) })}` : ''}
              </span>
              {a.requestComment ? <span>“{a.requestComment}”</span> : null}
              {a.comment ? <span className="text-ink">{a.comment}</span> : null}
            </li>
          ))}
      </ol>
    </div>
  );
}
