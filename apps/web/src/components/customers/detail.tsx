'use client';

import type { CustomerDto } from '@crm/contracts';
import {
  Avatar,
  Button,
  buttonClass,
  Card,
  EmptyState,
  IconButton,
  Menu,
  MenuItem,
  MenuSeparator,
  Skeleton,
  Tabs,
  toast,
  type TabItem,
} from '@crm/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  Mail,
  MapPin,
  Merge,
  Phone,
  SearchX,
  Share2,
  Trash2,
  UserRoundPen,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { useActivityUi } from '@/components/activities/ui-context';
import { UpcomingActivities } from '@/components/activities/upcoming';
import { Composer } from '@/components/activities/composer';
import { CustomerOpportunities } from '@/components/opportunities/customer-tab';
import { RecordProposals } from '@/components/proposals/record-tab';
import { CustomerServices, HealthCard } from '@/components/renewals/customer-tab';
import { linksOf } from '@/components/activities/draft';
import { useCustomerEcosystem } from '@/lib/ecosystem';
import { customerRef, customerTarget } from '@/lib/records';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api, ApiError } from '@/lib/client-api';
import { knownNames, refreshCustomers, rememberedList, useCustomer } from '@/lib/customers';
import { countryName } from '@/lib/intl';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';
import { ShareDialog, TransferDialog } from './access-dialogs';
import { AttributesPanel, ListValueName } from './attributes';
import {
  ContactLink,
  contactHref,
  customerHref,
  CustomerLink,
  Member,
  NextActivity,
  StatusBadge,
  When,
} from './bits';
import { History } from './history';
import { MergePicker } from './merge';
import { PinnedNotes } from './notes';
import { Relationships, useRelationships } from './relationships';
import { Structure } from './structure';
import { Timeline } from './timeline';
import { ComposeButton } from '@/components/communication/composer';
import { RecordSequences } from '@/components/automations/enrollments';
import { RecordWhatsApp, useCanWhatsApp } from '@/components/communication/whatsapp';
import { EcosystemTab } from '@/components/ecosystem/customer-tab';
import { Comments } from './comments';
import { DocumentsTab } from './documents';
import { track } from '@/lib/usage';

export function CustomerDetail({ id }: { id: string }) {
  const t = useTranslations();
  const { can } = useSession();
  const customer = useCustomer(id);
  if (customer.error && !customer.data) {
    const { error } = customer;
    // La API no distingue "no existe" de "no tienes acceso": tampoco la pantalla.
    if (error instanceof ApiError && error.status === 404)
      return (
        <EmptyState
          icon={SearchX}
          title={t('customers.notFound')}
          description={t('customers.notFoundBody')}
          actions={
            <>
              <Link href="/customers" className={buttonClass()}>
                {t('customers.backToList')}
              </Link>
              {can('customers.delete') ? (
                <Link href="/settings/trash" className={buttonClass()}>
                  {t('settings.trash')}
                </Link>
              ) : null}
            </>
          }
        />
      );
    return <LoadError error={error} retry={customer.refetch} />;
  }
  if (!customer.data)
    return (
      <div aria-busy className="flex flex-col gap-4">
        <Skeleton className="h-7 w-1/3" />
        <Skeleton className="w-1/2" />
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
        </div>
      </div>
    );
  return <Detail customer={customer.data} />;
}

function Detail({ customer }: { customer: CustomerDto }) {
  const t = useTranslations('customers');
  const params = useSearchParams();
  const isCompany = customer.kind === 'company';
  const { can, hasFeature } = useSession();
  useEffect(() => track('record_viewed'), [customer.id]);
  useEffect(() => {
    knownNames.set(customer.id, customer.name);
    knownNames.set(customer.owner.id, customer.owner.name);
  }, [customer]);

  const whatsapp = useCanWhatsApp();
  const ecosystem = useCustomerEcosystem(customer.id);
  const tabs: TabItem[] = [
    {
      value: 'activity',
      label: t('tabs.activity'),
      content: (
        <Timeline
          record={customerTarget(customer)}
          composer={
            <Composer
              record={customerTarget(customer)}
              links={{ customers: linksOf(customer), leads: [], opportunities: [] }}
            />
          }
        />
      ),
    },
    {
      value: 'comments',
      label: t('tabs.comments'),
      content: <Comments target="customer" id={customer.id} />,
    },
    { value: 'summary', label: t('tabs.summary'), content: <Summary customer={customer} /> },
    ...(can('opportunities.view')
      ? [
          {
            value: 'opportunities',
            label: t('tabs.opportunities'),
            content: (
              <CustomerOpportunities
                customer={{ id: customer.id, name: customer.name, canEdit: customer.can.edit }}
              />
            ),
          },
        ]
      : []),
    ...(can('services.view') && hasFeature('crm.renewals')
      ? [
          {
            value: 'services',
            label: t('tabs.services'),
            content: <CustomerServices customer={{ id: customer.id, name: customer.name }} />,
          },
        ]
      : []),
    ...(can('proposals.view')
      ? [
          {
            value: 'proposals',
            label: t('tabs.proposals'),
            content: <RecordProposals partyId={customer.id} />,
          },
        ]
      : []),
    {
      value: 'relationships',
      label: t(isCompany ? 'tabs.contacts' : 'tabs.companies'),
      content: <Relationships customer={customer} />,
    },
    ...(isCompany
      ? [
          {
            value: 'structure',
            label: t('tabs.structure'),
            content: <Structure customer={customer} />,
          },
        ]
      : []),
    ...(whatsapp.view
      ? [
          {
            value: 'whatsapp',
            label: t('tabs.whatsapp'),
            content: (
              <RecordWhatsApp
                record={{ customerId: customer.id }}
                contactPoints={customer.contactPoints}
              />
            ),
          },
        ]
      : []),
    ...(ecosystem.data?.enabled
      ? [
          {
            value: 'ecosystem',
            label: t('tabs.ecosystem'),
            content: <EcosystemTab customerId={customer.id} data={ecosystem.data} />,
          },
        ]
      : []),
    {
      value: 'files',
      label: t('tabs.files'),
      content: <DocumentsTab record={customerTarget(customer)} />,
    },
    ...(customer.can.history
      ? [
          {
            value: 'history',
            label: t('tabs.history'),
            content: (
              <History path={`customers/${customer.id}`} queryKey={['customer', customer.id]} />
            ),
          },
        ]
      : []),
    {
      value: 'data',
      label: t('tabs.data'),
      // En pantallas chicas el panel lateral pasa a esta pestaña.
      compactOnly: true,
      content: (
        <div className="lg:hidden">
          <AttributesPanel customer={customer} />
        </div>
      ),
    },
  ];
  const requested = params.get('tab');
  const tab = tabs.find((x) => x.value === requested)?.value ?? 'activity';

  return (
    <>
      <Header customer={customer} />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Tabs
          label={t('recordTabs')}
          value={tab}
          onChange={(value) =>
            window.history.replaceState(
              null,
              '',
              value === 'activity'
                ? customerHref(customer.id)
                : `${customerHref(customer.id)}?tab=${value}`,
            )
          }
          items={tabs}
        />
        <aside
          aria-label={t('attributes')}
          className="border-line-strong rounded-md border px-4 py-1 max-lg:hidden"
        >
          <AttributesPanel customer={customer} />
          {customer.kind === 'person' ? (
            <div className="border-line border-t py-3">
              <RecordSequences entity="person" recordId={customer.id} canEdit={customer.can.edit} />
            </div>
          ) : null}
        </aside>
      </div>
    </>
  );
}

function Header({ customer }: { customer: CustomerDto }) {
  const t = useTranslations();
  const format = useFormat();
  const router = useRouter();
  const client = useQueryClient();
  const { showError } = useErrors();
  const [dialog, setDialog] = useState<'transfer' | 'share' | 'merge' | null>(null);
  // Se lee después de montar: en el servidor no hay listado recordado.
  const [list, setList] = useState<ReturnType<typeof rememberedList>>(null);
  useEffect(() => setList(rememberedList()), []);
  const position = list?.ids.indexOf(customer.id) ?? -1;
  const previous = position > 0 ? list?.ids[position - 1] : undefined;
  const next = position >= 0 ? list?.ids[position + 1] : undefined;
  const back = list?.href ?? '/customers';

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement;
      if (target.isContentEditable || target.closest('input,textarea,select')) return;
      if (document.querySelector('[role=dialog],[role=alertdialog],[role=menu]')) return;
      const id = { j: next, k: previous }[e.key.toLowerCase()];
      if (id) router.push(customerHref(id));
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [next, previous, router]);

  const restore = useMutation({
    mutationFn: () => api(`customers/${customer.id}/restore`, { method: 'POST' }),
    onError: showError,
    onSettled: () => refreshCustomers(client, customer.id),
  });
  const remove = useMutation({
    mutationFn: () => api(`customers/${customer.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast({
        title: t('customers.deleted', { name: customer.name }),
        action: { label: t('common.undo'), onClick: () => restore.mutate() },
      });
      router.push(back);
      void client.invalidateQueries({ queryKey: ['customers'] });
      void client.invalidateQueries({ queryKey: ['trash'] });
    },
    onError: showError,
  });

  const place = [
    customer.city,
    customer.countryCode && countryName(customer.countryCode, format.locale),
  ]
    .filter(Boolean)
    .join(', ');
  const { can } = customer;
  return (
    <header className="mb-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <Link
          href={back}
          className="text-ink-2 hover:text-ink inline-flex items-center gap-1 rounded-sm text-sm"
        >
          <ArrowLeft size={16} strokeWidth={1.5} aria-hidden />
          {t('customers.backToList')}
        </Link>
        {position >= 0 ? (
          <span className="flex gap-1">
            <IconButton
              icon={ChevronLeft}
              label={t('customers.previous')}
              disabled={!previous}
              onClick={() => previous && router.push(customerHref(previous))}
            />
            <IconButton
              icon={ChevronRight}
              label={t('customers.next')}
              disabled={!next}
              onClick={() => next && router.push(customerHref(next))}
            />
          </span>
        ) : null}
      </div>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <Avatar name={customer.name} size={44} />
        <div className="min-w-0 flex-1 basis-64">
          <h1 className="flex flex-wrap items-center gap-2 text-lg font-semibold">
            <span className="min-w-0 break-words">{customer.name}</span>
            <StatusBadge status={customer.relationshipStatus} />
          </h1>
          <div className="text-ink-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            {customer.kind === 'person' ? (
              <span className="inline-flex min-w-0 items-center gap-1">
                {customer.person?.jobTitle}
                {customer.person?.jobTitle && customer.primaryCompany ? ' · ' : null}
                {customer.primaryCompany ? (
                  <CustomerLink customer={customer.primaryCompany} />
                ) : null}
              </span>
            ) : customer.industryId ? (
              <ListValueName list="industry" id={customer.industryId} />
            ) : null}
            {place ? <span>{place}</span> : null}
            <Member member={customer.owner} />
            {customer.team ? <span>{customer.team.name}</span> : null}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <ContactActions customer={customer} place={place} />
          <ComposeButton origin={{ customerId: customer.id }} />
          {can.assign ? (
            <Button icon={UserRoundPen} onClick={() => setDialog('transfer')}>
              {t('customers.transfer')}
            </Button>
          ) : null}
          {can.share || can.merge || can.delete ? (
            <Menu
              trigger={
                <IconButton
                  icon={Ellipsis}
                  variant="secondary"
                  label={t('common.moreActions', { name: customer.name })}
                  tooltip={false}
                />
              }
            >
              {can.share ? (
                <MenuItem icon={Share2} onSelect={() => setDialog('share')}>
                  {t('sharing.action')}
                </MenuItem>
              ) : null}
              {can.merge ? (
                <MenuItem icon={Merge} onSelect={() => setDialog('merge')}>
                  {t('merge.action')}
                </MenuItem>
              ) : null}
              {can.delete ? (
                <>
                  <MenuSeparator />
                  <MenuItem icon={Trash2} danger onSelect={() => remove.mutate()}>
                    {t('common.delete')}
                  </MenuItem>
                </>
              ) : null}
            </Menu>
          ) : null}
        </div>
      </div>
      {dialog === 'transfer' ? (
        <TransferDialog customer={customer} onClose={() => setDialog(null)} />
      ) : null}
      {dialog === 'share' ? (
        <ShareDialog customer={customer} onClose={() => setDialog(null)} />
      ) : null}
      {dialog === 'merge' ? (
        <MergePicker customer={customer} onClose={() => setDialog(null)} />
      ) : null}
    </header>
  );
}

/** Llamar, escribir y ver el mapa con un toque, sólo en móvil (docs/ux-ui.md §10). */
function ContactActions({ customer, place }: { customer: CustomerDto; place: string }) {
  const t = useTranslations('customers');
  const ui = useActivityUi();
  const links = [
    customer.phone && { icon: Phone, label: t('call'), href: contactHref('phone', customer.phone) },
    customer.email && { icon: Mail, label: t('write'), href: contactHref('email', customer.email) },
    place && {
      icon: MapPin,
      label: t('map'),
      href: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
        [customer.addresses.find((a) => a.isPrimary)?.line1, place].filter(Boolean).join(', '),
      )}`,
    },
  ].filter((x) => typeof x === 'object' && x !== null);
  return links.map(({ icon: Icon, label, href }) => (
    <a
      key={label}
      href={href ?? undefined}
      onClick={() => {
        if (!href?.startsWith('tel:')) return;
        track('call_started');
        ui.called(customer);
      }}
      {...(href?.startsWith('https:') ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      className={`${buttonClass('secondary', 'lg')} md:hidden`}
    >
      <Icon size={16} strokeWidth={1.5} aria-hidden />
      {label}
    </a>
  ));
}

/** Lo esencial del registro. Oportunidades y métricas se suman con sus módulos. */
function Summary({ customer }: { customer: CustomerDto }) {
  const t = useTranslations('customers');
  const format = useFormat();
  const { can, hasFeature } = useSession();
  const relationships = useRelationships(customer.id);
  const current = (relationships.data ?? []).filter((r) => r.status === 'current');
  const isCompany = customer.kind === 'company';
  const key = current.slice(0, 6);
  return (
    <div className="flex flex-col gap-4">
      {can('activities.view') ? <UpcomingActivities record={customerRef(customer.id)} /> : null}
      {hasFeature('crm.renewals') &&
      (customer.relationshipStatus === 'customer' ||
        customer.relationshipStatus === 'former_customer') ? (
        <HealthCard partyId={customer.id} />
      ) : null}
      <PinnedNotes record={customerRef(customer.id)} />
      <Card title={t('summary.relationship')}>
        <dl className="grid gap-4 text-sm sm:grid-cols-2 xl:grid-cols-4">
          <div>
            <dt className="text-ink-3">{t('fields.customerSince')}</dt>
            <dd>
              {customer.customerSince ? format.day(customer.customerSince) : t('summary.notYet')}
            </dd>
          </div>
          <div>
            <dt className="text-ink-3">{t('columns.lastInteractionAt')}</dt>
            <dd>
              {customer.lastInteractionAt ? (
                <When iso={customer.lastInteractionAt} />
              ) : (
                t('summary.none')
              )}
            </dd>
          </div>
          <div>
            <dt className="text-ink-3">{t('columns.nextActivityAt')}</dt>
            <dd>
              {customer.nextActivityAt ? (
                <NextActivity iso={customer.nextActivityAt} />
              ) : (
                t('summary.noNext')
              )}
            </dd>
          </div>
          <div>
            <dt className="text-ink-3">{t('columns.createdAt')}</dt>
            <dd>{format.date(customer.createdAt)}</dd>
          </div>
        </dl>
      </Card>
      <Card title={t(isCompany ? 'summary.keyContacts' : 'summary.companies')}>
        {key.length === 0 ? (
          <p className="text-ink-3 text-sm">
            {t(isCompany ? 'summary.noContacts' : 'summary.noCompanies')}
          </p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {key.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-3">
                <span className="font-medium">
                  <CustomerLink customer={r.party} icon />
                </span>
                {r.jobTitle ? <span className="text-ink-2">{r.jobTitle}</span> : null}
                {r.email ? <ContactLink type="email" value={r.email} /> : null}
                {r.phone ? <ContactLink type="phone" value={r.phone} record={r.party} /> : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
