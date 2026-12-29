'use client';

import {
  API_RESOURCES,
  CreateApiClientSchema,
  CreateWebhookSchema,
  WEBHOOK_EVENTS,
  WEBHOOK_OBJECTS,
  webhookObjectOf,
  type ApiClientDto,
  type ApiResource,
  type WebhookDto,
  type WebhookEvent,
  type WebhookObject,
} from '@crm/contracts';
import {
  Badge,
  Banner,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  Dialog,
  Drawer,
  EmptyState,
  Field,
  IconButton,
  Input,
  Menu,
  MenuItem,
  PageHeader,
  Select,
  Skeleton,
  Tabs,
  toast,
} from '@crm/ui';
import { Copy, KeyRound, MoreHorizontal, Webhook } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import {
  useApiClients,
  useCreateApiClient,
  useCreateWebhook,
  useDeleteWebhook,
  useDeliveries,
  useIntegrationsStatus,
  usePingWebhook,
  useRedeliver,
  useRevokeApiClient,
  useRotateSecret,
  useUpdateApiClient,
  useUpdateWebhook,
  useWebhooks,
} from '@/lib/integrations';
import { useRoles } from '@/lib/queries';
import { useFormat } from '@/lib/use-format';
import { useFormErrors } from '@/lib/use-form-errors';
import { useLabel } from '@/lib/use-label';

type Access = 'none' | 'read' | 'write';

const accessOf = (scopes: readonly string[], r: ApiResource): Access =>
  scopes.includes(`${r}.write`) ? 'write' : scopes.includes(`${r}.read`) ? 'read' : 'none';

const toScopes = (access: Record<ApiResource, Access>) =>
  API_RESOURCES.flatMap((r) => (access[r] === 'none' ? [] : [`${r}.${access[r]}`]));

const copy = async (text: string, done: string) => {
  await navigator.clipboard.writeText(text);
  toast({ title: done });
};

/** Configuración → Integraciones (E14): clientes de API y webhooks. */
export function IntegrationsPage() {
  const t = useTranslations('settings.integrationsPage');
  const status = useIntegrationsStatus();
  const [tab, setTab] = useState('clients');
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      {status.error ? (
        <LoadError error={status.error} retry={status.refetch} />
      ) : !status.data ? (
        <Skeleton className="h-48" />
      ) : (
        <div className="flex flex-col gap-4">
          {!status.data.api ? <Banner tone="warn">{t('planApi')}</Banner> : null}
          <Card title={t('access.title')}>
            <dl className="grid gap-x-6 gap-y-2 text-sm md:grid-cols-[max-content_1fr]">
              <dt className="text-ink-2">{t('access.tokenUrl')}</dt>
              <dd className="flex items-center gap-1">
                {status.data.tokenUrl ? (
                  <>
                    <code className="break-all">{status.data.tokenUrl}</code>
                    <IconButton
                      icon={Copy}
                      size="sm"
                      label={t('copy')}
                      onClick={() => void copy(status.data.tokenUrl ?? '', t('copied'))}
                    />
                  </>
                ) : (
                  <span className="text-ink-2">{t('access.tokenUrlPending')}</span>
                )}
              </dd>
              <dt className="text-ink-2">{t('access.docs')}</dt>
              <dd>
                <a
                  className="text-accent underline"
                  href={`/api/${status.data.openapiUrl.replace(/^\/api\/v1\//, '')}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t('access.openapi')}
                </a>
              </dd>
              <dt className="text-ink-2">{t('access.limits')}</dt>
              <dd>
                {status.data.dailyLimit === null
                  ? t('access.noDaily', { burst: status.data.burstPerMinute })
                  : t('access.daily', {
                      daily: status.data.dailyLimit,
                      burst: status.data.burstPerMinute,
                    })}
              </dd>
            </dl>
            <p className="text-ink-2 mt-3 text-sm">{t('access.how')}</p>
          </Card>
          <Tabs
            label={t('title')}
            value={tab}
            onChange={setTab}
            items={[
              {
                value: 'clients',
                label: t('clients.tab'),
                content: <ClientsSection planApi={status.data.api} />,
              },
              {
                value: 'webhooks',
                label: t('webhooks.tab'),
                content: <WebhooksSection planWebhooks={status.data.webhooks} />,
              },
            ]}
          />
        </div>
      )}
    </>
  );
}

// ── Clientes de API ────────────────────────────────────────────
function ClientsSection({ planApi }: { planApi: boolean }) {
  const t = useTranslations('settings.integrationsPage.clients');
  const label = useLabel();
  const f = useFormat();
  const clients = useApiClients();
  const [editing, setEditing] = useState<ApiClientDto | 'new' | null>(null);
  const [revoking, setRevoking] = useState<ApiClientDto | null>(null);
  const revoke = useRevokeApiClient();
  if (clients.error) return <LoadError error={clients.error} retry={clients.refetch} />;
  if (!clients.data) return <Skeleton className="h-32" />;
  const actions = (
    <Button variant="primary" disabled={!planApi} onClick={() => setEditing('new')}>
      {t('new')}
    </Button>
  );
  return (
    <div className="flex flex-col gap-3 pt-3">
      {clients.data.length === 0 ? (
        <EmptyState
          icon={KeyRound}
          title={t('empty')}
          description={t('emptyHint')}
          actions={actions}
        />
      ) : (
        <>
          <div className="flex justify-end">{actions}</div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-ink-2 text-left">
                <tr>
                  <th className="py-2 pr-3 font-medium">{t('name')}</th>
                  <th className="py-2 pr-3 font-medium">{t('role')}</th>
                  <th className="py-2 pr-3 font-medium">{t('scopes')}</th>
                  <th className="py-2 pr-3 font-medium">{t('lastUsed')}</th>
                  <th className="py-2 pr-3 font-medium">{t('status')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {clients.data.map((c) => (
                  <tr key={c.id} className="border-line border-t align-top">
                    <td className="py-2 pr-3">
                      <div className="font-medium">{c.name}</div>
                      <code className="text-ink-2 text-xs">{c.clientId}</code>
                    </td>
                    <td className="py-2 pr-3">{c.role ? label(c.role.name) : '—'}</td>
                    <td className="py-2 pr-3">
                      <ScopeSummary scopes={c.scopes} />
                    </td>
                    <td className="py-2 pr-3">
                      {c.lastUsedAt ? f.relative(c.lastUsedAt) : t('never')}
                    </td>
                    <td className="py-2 pr-3">
                      <Badge tone={c.status === 'active' ? 'ok' : 'neutral'}>
                        {t(`statuses.${c.status}`)}
                      </Badge>
                    </td>
                    <td className="py-2 text-right">
                      {c.status === 'active' ? (
                        <Menu trigger={<IconButton icon={MoreHorizontal} label={t('actions')} />}>
                          <MenuItem onSelect={() => setEditing(c)}>{t('edit')}</MenuItem>
                          <MenuItem danger onSelect={() => setRevoking(c)}>
                            {t('revoke')}
                          </MenuItem>
                        </Menu>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-ink-2 text-xs">
            {t('usage', {
              today: clients.data[0]?.usage.today ?? 0,
              limit: clients.data[0]?.usage.dailyLimit ?? '∞',
            })}
          </p>
        </>
      )}
      {editing ? (
        <ClientDialog
          client={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => !open && setRevoking(null)}
        title={t('revokeTitle', { name: revoking?.name ?? '' })}
        description={t('revokeBody')}
        confirmLabel={t('revoke')}
        danger
        loading={revoke.isPending}
        onConfirm={() =>
          revoking && revoke.mutate(revoking.id, { onSuccess: () => setRevoking(null) })
        }
      />
    </div>
  );
}

function ScopeSummary({ scopes }: { scopes: readonly string[] }) {
  const t = useTranslations('settings.integrationsPage');
  const parts = API_RESOURCES.filter((r) => accessOf(scopes, r) !== 'none').map(
    (r) => `${t(`resources.${r}`)} (${t(`access.${accessOf(scopes, r)}`)})`,
  );
  return <span className="text-ink-2">{parts.join(', ')}</span>;
}

function ClientDialog({ client, onClose }: { client: ApiClientDto | null; onClose: () => void }) {
  const t = useTranslations('settings.integrationsPage.clients');
  const tp = useTranslations('settings.integrationsPage');
  const label = useLabel();
  const roles = useRoles();
  const { errorOf, check, fromApi } = useFormErrors();
  const [name, setName] = useState(client?.name ?? '');
  const [clientId, setClientId] = useState(client?.clientId ?? '');
  const [roleId, setRoleId] = useState(client?.role?.id ?? '');
  const [access, setAccess] = useState<Record<ApiResource, Access>>(
    () =>
      Object.fromEntries(
        API_RESOURCES.map((r) => [r, accessOf(client?.scopes ?? [], r)]),
      ) as Record<ApiResource, Access>,
  );
  const create = useCreateApiClient(() => {
    toast({ title: t('created') });
    onClose();
  });
  const update = useUpdateApiClient(() => {
    toast({ title: t('saved') });
    onClose();
  });
  const submit = () => {
    const scopes = toScopes(access);
    if (client) {
      update.mutate(
        { id: client.id, name, roleId, scopes, version: client.version },
        { onError: fromApi },
      );
      return;
    }
    const body = check(CreateApiClientSchema, { name, clientId, roleId, scopes });
    if (body) create.mutate(body, { onError: fromApi });
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={client ? t('editTitle') : t('newTitle')}
      description={t('dialogHint')}
      footer={
        <>
          <Button onClick={onClose}>{t('cancel')}</Button>
          <Button
            variant="primary"
            loading={create.isPending || update.isPending}
            disabled={!name.trim() || !roleId || toScopes(access).length === 0}
            onClick={submit}
          >
            {client ? t('save') : t('create')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={t('name')} required error={errorOf('name')}>
          <Input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('clientId')} hint={t('clientIdHint')} required error={errorOf('clientId')}>
          <Input
            value={clientId}
            readOnly={client !== null}
            maxLength={200}
            onChange={(e) => setClientId(e.target.value.trim())}
          />
        </Field>
        <Field label={t('role')} hint={t('roleHint')} required error={errorOf('roleId')}>
          <Select value={roleId} onChange={(e) => setRoleId(e.target.value)}>
            <option value="">{t('chooseRole')}</option>
            {(roles.data ?? []).map((r) => (
              <option key={r.id} value={r.id}>
                {label(r.name)}
              </option>
            ))}
          </Select>
        </Field>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">{t('scopes')}</legend>
          <p className="text-ink-2 text-xs">{t('scopesHint')}</p>
          {API_RESOURCES.map((r) => (
            <div key={r} className="grid grid-cols-[1fr_12rem] items-center gap-2">
              <span className="text-sm">{tp(`resources.${r}`)}</span>
              <Select
                aria-label={tp(`resources.${r}`)}
                value={access[r]}
                onChange={(e) => setAccess({ ...access, [r]: e.target.value as Access })}
              >
                {(['none', 'read', 'write'] as const).map((a) => (
                  <option key={a} value={a}>
                    {tp(`access.${a}`)}
                  </option>
                ))}
              </Select>
            </div>
          ))}
        </fieldset>
      </div>
    </Dialog>
  );
}

// ── Webhooks ───────────────────────────────────────────────────
function WebhooksSection({ planWebhooks }: { planWebhooks: boolean }) {
  const t = useTranslations('settings.integrationsPage.webhooks');
  const f = useFormat();
  const webhooks = useWebhooks();
  const clients = useApiClients();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<WebhookDto | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<WebhookDto | null>(null);
  const [log, setLog] = useState<WebhookDto | null>(null);
  const update = useUpdateWebhook();
  const remove = useDeleteWebhook();
  const rotate = useRotateSecret((w) => setSecret(w.secret));
  const ping = usePingWebhook(() => toast({ title: t('pingSent') }));
  const activeClients = (clients.data ?? []).filter((c) => c.status === 'active');
  if (webhooks.error) return <LoadError error={webhooks.error} retry={webhooks.refetch} />;
  if (!webhooks.data) return <Skeleton className="h-32" />;
  const actions = (
    <Button
      variant="primary"
      disabled={!planWebhooks || activeClients.length === 0}
      onClick={() => setCreating(true)}
    >
      {t('new')}
    </Button>
  );
  return (
    <div className="flex flex-col gap-3 pt-3">
      {!planWebhooks ? <Banner tone="warn">{t('plan')}</Banner> : null}
      {planWebhooks && activeClients.length === 0 ? <Banner>{t('needsClient')}</Banner> : null}
      {webhooks.data.length === 0 ? (
        <EmptyState
          icon={Webhook}
          title={t('empty')}
          description={t('emptyHint')}
          actions={actions}
        />
      ) : (
        <>
          <div className="flex justify-end">{actions}</div>
          <ul className="flex flex-col gap-2">
            {webhooks.data.map((w) => (
              <li
                key={w.id}
                className="border-line flex flex-wrap items-start gap-3 rounded-md border p-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="truncate text-sm">{w.url}</code>
                    <Badge
                      tone={
                        w.status === 'active'
                          ? 'ok'
                          : w.status === 'disabled'
                            ? 'danger'
                            : 'neutral'
                      }
                    >
                      {t(`statuses.${w.status}`)}
                    </Badge>
                  </div>
                  <p className="text-ink-2 mt-1 text-xs">
                    {t('summary', {
                      client: w.apiClient.name,
                      events: w.events.length,
                      hint: w.secretHint,
                    })}
                    {w.lastDeliveryAt
                      ? ` · ${t('lastDelivery', { when: f.relative(w.lastDeliveryAt) })}`
                      : ''}
                    {w.consecutiveFailures > 0
                      ? ` · ${t('failures', { n: w.consecutiveFailures })}`
                      : ''}
                  </p>
                  {w.description ? <p className="mt-1 text-sm">{w.description}</p> : null}
                </div>
                <div className="flex items-center gap-1">
                  <Button size="sm" onClick={() => setLog(w)}>
                    {t('deliveries')}
                  </Button>
                  <Menu trigger={<IconButton icon={MoreHorizontal} label={t('actions')} />}>
                    <MenuItem onSelect={() => setEditing(w)}>{t('edit')}</MenuItem>
                    <MenuItem onSelect={() => ping.mutate(w.id)}>{t('ping')}</MenuItem>
                    {w.status === 'active' ? (
                      <MenuItem
                        onSelect={() =>
                          update.mutate({ id: w.id, status: 'paused', version: w.version })
                        }
                      >
                        {t('pause')}
                      </MenuItem>
                    ) : (
                      <MenuItem
                        disabled={!planWebhooks || w.apiClient.status !== 'active'}
                        onSelect={() =>
                          update.mutate({ id: w.id, status: 'active', version: w.version })
                        }
                      >
                        {t('resume')}
                      </MenuItem>
                    )}
                    <MenuItem onSelect={() => rotate.mutate(w.id)}>{t('rotate')}</MenuItem>
                    <MenuItem danger onSelect={() => setDeleting(w)}>
                      {t('delete')}
                    </MenuItem>
                  </Menu>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {creating || editing ? (
        <WebhookDialog
          webhook={editing}
          clients={activeClients}
          onSecret={setSecret}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
        />
      ) : null}
      <Dialog
        open={secret !== null}
        onOpenChange={(open) => !open && setSecret(null)}
        title={t('secretTitle')}
        description={t('secretBody')}
        footer={
          <Button variant="primary" onClick={() => setSecret(null)}>
            {t('secretDone')}
          </Button>
        }
      >
        <div className="flex items-center gap-2">
          <code className="bg-muted flex-1 rounded-sm p-2 text-sm break-all">{secret}</code>
          <IconButton
            icon={Copy}
            label={t('copy')}
            onClick={() => void copy(secret ?? '', t('copied'))}
          />
        </div>
      </Dialog>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t('deleteTitle')}
        description={t('deleteBody', { url: deleting?.url ?? '' })}
        confirmLabel={t('delete')}
        danger
        loading={remove.isPending}
        onConfirm={() =>
          deleting && remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })
        }
      />
      {log ? <DeliveriesDrawer webhook={log} onClose={() => setLog(null)} /> : null}
    </div>
  );
}

function WebhookDialog({
  webhook,
  clients,
  onSecret,
  onClose,
}: {
  webhook: WebhookDto | null;
  clients: ApiClientDto[];
  onSecret: (secret: string) => void;
  onClose: () => void;
}) {
  const t = useTranslations('settings.integrationsPage.webhooks');
  const tp = useTranslations('settings.integrationsPage');
  const { errorOf, check, fromApi } = useFormErrors();
  const [url, setUrl] = useState(webhook?.url ?? '');
  const [description, setDescription] = useState(webhook?.description ?? '');
  const [clientId, setClientId] = useState(webhook?.apiClient.id ?? clients[0]?.id ?? '');
  const [events, setEvents] = useState<WebhookEvent[]>(webhook?.events ?? []);
  const scopes = clients.find((c) => c.id === clientId)?.scopes ?? [];
  const grouped = useMemo(() => {
    const out = new Map<WebhookObject, WebhookEvent[]>();
    for (const e of Object.keys(WEBHOOK_EVENTS) as WebhookEvent[]) {
      const o = webhookObjectOf(e);
      out.set(o, [...(out.get(o) ?? []), e]);
    }
    return [...out];
  }, []);
  const readable = (o: WebhookObject) => accessOf(scopes, WEBHOOK_OBJECTS[o]) !== 'none';
  const create = useCreateWebhook((w) => {
    onClose();
    onSecret(w.secret);
  });
  const update = useUpdateWebhook(() => {
    toast({ title: t('saved') });
    onClose();
  });
  const chosen = events.filter((e) => readable(webhookObjectOf(e)));
  const submit = () => {
    if (webhook) {
      update.mutate(
        {
          id: webhook.id,
          url,
          events: chosen,
          description: description || null,
          version: webhook.version,
        },
        { onError: fromApi },
      );
      return;
    }
    const body = check(CreateWebhookSchema, {
      url,
      apiClientId: clientId,
      events: chosen,
      description: description || null,
    });
    if (body) create.mutate(body, { onError: fromApi });
  };
  const toggle = (e: WebhookEvent, on: boolean) =>
    setEvents(on ? [...events, e] : events.filter((x) => x !== e));
  return (
    <Dialog
      open
      size="lg"
      onOpenChange={(open) => !open && onClose()}
      title={webhook ? t('editTitle') : t('newTitle')}
      description={t('dialogHint')}
      footer={
        <>
          <Button onClick={onClose}>{t('cancel')}</Button>
          <Button
            variant="primary"
            loading={create.isPending || update.isPending}
            disabled={!url.trim() || !clientId || chosen.length === 0}
            onClick={submit}
          >
            {webhook ? t('save') : t('create')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={t('url')} hint={t('urlHint')} required error={errorOf('url')}>
          <Input
            value={url}
            type="url"
            maxLength={2000}
            onChange={(e) => setUrl(e.target.value.trim())}
          />
        </Field>
        <Field label={t('client')} hint={t('clientHint')} required error={errorOf('apiClientId')}>
          <Select
            value={clientId}
            disabled={webhook !== null}
            onChange={(e) => setClientId(e.target.value)}
          >
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('descriptionLabel')}>
          <Input
            value={description}
            maxLength={300}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">{t('events')}</legend>
          {errorOf('events') ? <p className="text-danger text-xs">{errorOf('events')}</p> : null}
          <div className="grid gap-3 md:grid-cols-2">
            {grouped.map(([object, list]) => (
              <div key={object} className="flex flex-col gap-1">
                <span className="text-sm font-medium">
                  {tp(`resources.${WEBHOOK_OBJECTS[object]}`)}
                  {!readable(object) ? (
                    <span className="text-ink-3 ml-1 text-xs font-normal">{t('noScope')}</span>
                  ) : null}
                </span>
                {list.map((e) => (
                  <label key={e} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={events.includes(e)}
                      disabled={!readable(object)}
                      onCheckedChange={(v) => toggle(e, v === true)}
                    />
                    <code className="text-xs">{e}</code>
                  </label>
                ))}
              </div>
            ))}
          </div>
        </fieldset>
      </div>
    </Dialog>
  );
}

function DeliveriesDrawer({ webhook, onClose }: { webhook: WebhookDto; onClose: () => void }) {
  const t = useTranslations('settings.integrationsPage.webhooks');
  const f = useFormat();
  const deliveries = useDeliveries(webhook.id);
  const redeliver = useRedeliver();
  const items = deliveries.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <Drawer
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('deliveries')}
      description={webhook.url}
      width={560}
    >
      {deliveries.error ? (
        <LoadError error={deliveries.error} retry={deliveries.refetch} />
      ) : !deliveries.data ? (
        <Skeleton className="h-32" />
      ) : items.length === 0 ? (
        <p className="text-ink-2 text-sm">{t('noDeliveries')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((d) => (
            <li key={d.id} className="border-line rounded-md border p-2 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <code className="text-xs">{d.eventType}</code>
                <Badge
                  tone={
                    d.status === 'succeeded' ? 'ok' : d.status === 'failed' ? 'danger' : 'neutral'
                  }
                >
                  {t(`deliveryStatuses.${d.status}`)}
                </Badge>
                <span className="text-ink-2 text-xs">{f.dateTime(d.createdAt)}</span>
                {d.status !== 'pending' && webhook.status === 'active' ? (
                  <Button
                    size="sm"
                    className="ml-auto"
                    loading={redeliver.isPending && redeliver.variables?.deliveryId === d.id}
                    onClick={() => redeliver.mutate({ id: webhook.id, deliveryId: d.id })}
                  >
                    {t('redeliver')}
                  </Button>
                ) : null}
              </div>
              <p className="text-ink-2 mt-1 text-xs">
                {t('attempt', {
                  attempts: d.attempts,
                  status: d.responseStatus ?? '—',
                  ms: d.durationMs ?? 0,
                })}
                {d.error ? ` · ${d.error}` : ''}
                {d.nextAttemptAt && d.status === 'pending'
                  ? ` · ${t('nextAttempt', { when: f.dateTime(d.nextAttemptAt) })}`
                  : ''}
              </p>
            </li>
          ))}
          {deliveries.hasNextPage ? (
            <Button
              loading={deliveries.isFetchingNextPage}
              onClick={() => void deliveries.fetchNextPage()}
            >
              {t('more')}
            </Button>
          ) : null}
        </ul>
      )}
    </Drawer>
  );
}
