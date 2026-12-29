import { formatDate, formatDateTime, translate, type Locale } from '@crm/i18n';
import type { NotificationSubject } from './notifier';

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`).replace(/\r?\n/g, ' ');

export interface NotificationEmail {
  titleKey: string;
  count: number;
  params: Record<string, string | null>;
  subject: NotificationSubject;
  locale: Locale;
  timeZone: string;
  baseUrl: string;
}

/** Asunto, texto y HTML de un aviso, en el idioma y la zona horaria de quien lo recibe. */
export function notificationEmail(n: NotificationEmail) {
  const { subject, locale } = n;
  const title = translate(locale, `notifications.items.${n.titleKey}`, {
    ...n.params,
    actor: n.params.actor ?? translate(locale, 'notifications.system'),
    name:
      subject.kind === 'customer'
        ? subject.customer.name
        : subject.kind === 'lead'
          ? subject.lead.name
          : subject.kind === 'opportunity'
            ? subject.opportunity.name
            : subject.kind === 'proposal'
              ? `${subject.proposal.number} · ${subject.proposal.title}`
              : subject.kind === 'import'
                ? subject.filename
                : subject.kind === 'service'
                  ? `${subject.name} · ${subject.customer.name}`
                  : subject.kind === 'email'
                    ? subject.subject
                    : subject.kind === 'automation'
                      ? subject.name
                      : subject.kind === 'security'
                        ? (subject.member?.name ?? '')
                        : subject.title,
    count: n.count,
  });

  const details: string[] = [];
  let path: string;
  if (subject.kind === 'security') {
    path =
      n.titleKey === 'webhook_disabled'
        ? '/settings/integrations'
        : n.titleKey === 'mailbox_disconnected'
          ? '/settings/me'
          : n.titleKey === 'whatsapp_received'
            ? '/communication?tab=whatsapp'
            : '/settings/audit';
  } else if (n.count > 1) {
    path =
      subject.kind === 'customer'
        ? '/customers'
        : subject.kind === 'lead'
          ? '/leads'
          : subject.kind === 'opportunity'
            ? '/opportunities'
            : subject.kind === 'proposal'
              ? '/proposals'
              : subject.kind === 'service'
                ? '/renewals'
                : subject.kind === 'email'
                  ? '/communication'
                  : subject.kind === 'automation'
                    ? '/automations'
                    : '/activities';
  } else if (subject.kind === 'customer') {
    path = `/customers/${subject.customer.id}`;
  } else if (subject.kind === 'lead') {
    path = `/leads/${subject.lead.id}`;
  } else if (subject.kind === 'opportunity') {
    path = `/opportunities/${subject.opportunity.id}`;
  } else if (subject.kind === 'proposal') {
    path = `/proposals/${subject.proposal.id}`;
  } else if (subject.kind === 'import') {
    path = `/settings/imports/${subject.id}`;
  } else if (subject.kind === 'service') {
    path = `/renewals/services/${subject.id}`;
  } else if (subject.kind === 'email') {
    path = `/communication?thread=${subject.id}`;
  } else if (subject.kind === 'automation') {
    path = `/automations/rules/${subject.id}`;
  } else {
    path = `/activities/${subject.id}`;
    if (subject.at) {
      const at = new Date(subject.at);
      details.push(
        subject.allDay
          ? formatDate(at, { locale, timeZone: subject.timezone })
          : formatDateTime(at, { locale, timeZone: n.timeZone }),
      );
    }
    if (subject.customer) details.push(subject.customer.name);
  }

  const url = `${n.baseUrl}${path}`;
  return { title, details, url, ...layout(n, title, [{ title, details, url }], url) };
}

export interface DigestEmail {
  period: 'daily' | 'weekly';
  /** Ya armados con `notificationEmail`, del más reciente al más antiguo. */
  items: { title: string; details: string[]; url: string }[];
  /** Cuántos más quedaron fuera del correo. */
  more: number;
  locale: Locale;
  baseUrl: string;
}

/** E13: resumen diario o semanal de los avisos que la persona eligió recibir así. */
export function digestEmail(d: DigestEmail) {
  const { locale } = d;
  const title = translate(locale, `notifications.digest.${d.period}`, {
    count: d.items.length + d.more,
  });
  const all = `${d.baseUrl}/notifications`;
  const items =
    d.more > 0
      ? [
          ...d.items,
          {
            title: translate(locale, 'notifications.digest.more', { count: d.more }),
            details: [],
            url: all,
          },
        ]
      : d.items;
  return layout(d, title, items, all);
}

function layout(
  n: { locale: Locale; baseUrl: string },
  title: string,
  items: { title: string; details: string[]; url: string }[],
  url: string,
) {
  const { locale } = n;
  const single = items.length === 1 && items[0]!.title === title;
  const settings = `${n.baseUrl}/settings/me/notifications`;
  const open = translate(locale, 'notifications.email.open');
  const footer = translate(locale, 'notifications.email.footer');
  const muted = 'color:#5b6472';
  const text = single
    ? [title, ...items[0]!.details, '', `${open}: ${url}`]
    : [
        title,
        '',
        ...items.flatMap((i) => [`• ${i.title}`, ...i.details.map((d) => `  ${d}`), `  ${i.url}`]),
      ];
  const body = single
    ? [
        `<p style="margin:0 0 8px;font-size:17px;font-weight:600">${escapeHtml(title)}</p>`,
        ...items[0]!.details.map(
          (d) => `<p style="margin:0 0 4px;font-size:14px;${muted}">${escapeHtml(d)}</p>`,
        ),
      ]
    : [
        `<p style="margin:0 0 12px;font-size:17px;font-weight:600">${escapeHtml(title)}</p>`,
        ...items.map(
          (i) =>
            `<p style="margin:0 0 10px;font-size:14px"><a href="${escapeHtml(i.url)}" style="color:#1c2026">${escapeHtml(i.title)}</a>` +
            i.details.map((d) => `<br><span style="${muted}">${escapeHtml(d)}</span>`).join('') +
            '</p>',
        ),
      ];
  return {
    subject: title.replace(/\s+/g, ' ').slice(0, 200),
    text: [...text, '', `${footer} ${settings}`].join('\n'),
    html: [
      `<!doctype html><html lang="${locale}"><body style="margin:0;padding:24px;background:#f6f7f9;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;color:#1c2026">`,
      '<div style="max-width:520px;margin:0 auto;background:#fff;border:1px solid #e2e5ea;border-radius:10px;padding:24px">',
      ...body,
      `<p style="margin:20px 0 0"><a href="${escapeHtml(url)}" style="display:inline-block;background:#4f46e5;color:#fff;text-decoration:none;font-size:14px;font-weight:600;padding:10px 16px;border-radius:8px">${escapeHtml(open)}</a></p>`,
      `</div><p style="max-width:520px;margin:12px auto 0;font-size:12px;${muted}">`,
      `${escapeHtml(footer)} <a href="${escapeHtml(settings)}" style="${muted}">${escapeHtml(settings)}</a></p>`,
      '</body></html>',
    ].join('\n'),
  };
}
