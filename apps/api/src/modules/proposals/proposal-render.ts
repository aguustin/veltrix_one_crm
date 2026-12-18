import type { Branding, TemplateBlock } from '@crm/contracts';
import { formatDate, translate, type Locale } from '@crm/i18n';

/**
 * Documento de la propuesta como HTML autosuficiente (sin recursos externos). Lo usan la vista
 * previa y el PDF: los dos salen del mismo HTML, así que se ven igual (criterio de E6).
 */
export interface RenderModel {
  locale: Locale;
  number: string;
  title: string;
  versionNumber: number;
  /** Envío o, si no se envió, fecha de la vista. */
  issuedOn: string;
  validUntil: string;
  currency: string;
  customerName: string;
  contactName: string | null;
  ownerName: string;
  intro: string | null;
  terms: string | null;
  notes: string | null;
  sections: { id: string; title: string }[];
  lines: {
    sectionId: string | null;
    lineType: 'product' | 'bundle' | 'bundle_component' | 'custom';
    parentLineId: string | null;
    id: string;
    name: string;
    description: string | null;
    quantity: string;
    unitLabel: string | null;
    unitPrice: string;
    discountLabel: string | null;
    lineTotal: string;
  }[];
  subtotal: string;
  lineDiscounts: string;
  globalDiscount: string;
  total: string;
  blocks: TemplateBlock[];
  branding: Required<Pick<Branding, 'primaryColor' | 'accentColor' | 'font'>> &
    Pick<Branding, 'logoDataUrl'> & { companyName: string };
  pageSize: 'A4' | 'Letter';
  /** Marca de agua de borrador en la vista previa de una versión no enviada. */
  draft: boolean;
}

const esc = (s: string): string =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
const paragraphs = (s: string | null): string =>
  s
    ? s
        .split(/\n{2,}/)
        .map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`)
        .join('')
    : '';

export function renderProposal(m: RenderModel): string {
  const t = (key: string, params: Record<string, string | number> = {}) =>
    translate(m.locale, `proposals.document.${key}`, params);
  const money = (v: string) =>
    new Intl.NumberFormat(m.locale, { style: 'currency', currency: m.currency }).format(Number(v));
  const qty = (v: string) =>
    new Intl.NumberFormat(m.locale, { maximumFractionDigits: 4 }).format(Number(v));
  const day = (d: string) =>
    formatDate(new Date(`${d}T12:00:00Z`), { locale: m.locale, timeZone: 'UTC' });
  const font =
    m.branding.font === 'serif'
      ? "Georgia, 'Times New Roman', serif"
      : "'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

  const row = (l: RenderModel['lines'][number]) => {
    const component = l.lineType === 'bundle_component';
    return `<tr class="${component ? 'component' : ''}">
      <td class="item"><div class="name">${esc(l.name)}</div>${
        l.description && !component
          ? `<div class="desc">${esc(l.description).replace(/\n/g, '<br>')}</div>`
          : ''
      }</td>
      <td class="num">${qty(l.quantity)}${l.unitLabel ? ` <span class="unit">${esc(l.unitLabel)}</span>` : ''}</td>
      <td class="num">${component ? '' : money(l.unitPrice)}</td>
      <td class="num">${component ? '' : esc(l.discountLabel ?? '')}</td>
      <td class="num">${component ? '' : money(l.lineTotal)}</td>
    </tr>`;
  };
  const table = () => {
    const head = `<thead><tr><th>${t('item')}</th><th class="num">${t('quantity')}</th><th class="num">${t('unitPrice')}</th><th class="num">${t('discount')}</th><th class="num">${t('amount')}</th></tr></thead>`;
    const loose = m.lines.filter((l) => l.sectionId === null);
    const groups = [
      ...(loose.length ? [{ title: null as string | null, lines: loose }] : []),
      ...m.sections.map((s) => ({
        title: s.title as string | null,
        lines: m.lines.filter((l) => l.sectionId === s.id),
      })),
    ];
    const body = groups
      .map(
        (g) =>
          `${g.title ? `<tr class="section"><td colspan="5">${esc(g.title)}</td></tr>` : ''}${g.lines.map(row).join('')}`,
      )
      .join('');
    return `<table class="lines">${head}<tbody>${body}</tbody></table>`;
  };
  const totals = () =>
    `<table class="totals">
      <tr><td>${t('subtotal')}</td><td class="num">${money(m.subtotal)}</td></tr>
      ${Number(m.lineDiscounts) > 0 ? `<tr><td>${t('lineDiscounts')}</td><td class="num">−${money(m.lineDiscounts)}</td></tr>` : ''}
      ${Number(m.globalDiscount) > 0 ? `<tr><td>${t('globalDiscount')}</td><td class="num">−${money(m.globalDiscount)}</td></tr>` : ''}
      <tr class="grand"><td>${t('total', { currency: m.currency })}</td><td class="num">${money(m.total)}</td></tr>
    </table>
    <p class="net">${t('noTaxes')}</p>`;

  const blocks = m.blocks
    .map((b) => {
      switch (b.type) {
        case 'header':
          return `<header>
            <div class="brand">${
              m.branding.logoDataUrl ? `<img src="${esc(m.branding.logoDataUrl)}" alt="">` : ''
            }<div class="company">${esc(m.branding.companyName)}</div></div>
            <div class="meta">
              <div class="doc">${t('proposal')}</div>
              <div class="number">${esc(m.number)} · ${t('version', { version: m.versionNumber })}</div>
              <div>${t('issuedOn', { date: day(m.issuedOn) })}</div>
              <div>${t('validUntil', { date: day(m.validUntil) })}</div>
            </div>
          </header>
          <section class="parties">
            <div><div class="label">${t('customer')}</div><div class="strong">${esc(m.customerName)}</div>${
              m.contactName ? `<div>${t('attention', { name: m.contactName })}</div>` : ''
            }</div>
            <div><div class="label">${t('preparedBy')}</div><div class="strong">${esc(m.ownerName)}</div></div>
          </section>
          <h1>${esc(m.title)}</h1>`;
        case 'intro':
          return m.intro ? `<section class="text">${paragraphs(m.intro)}</section>` : '';
        case 'lines':
          return table();
        case 'totals':
          return totals();
        case 'terms':
          return m.terms
            ? `<section class="text keep"><h2>${t('terms')}</h2>${paragraphs(m.terms)}</section>`
            : '';
        case 'notes':
          return m.notes
            ? `<section class="text keep"><h2>${t('notes')}</h2>${paragraphs(m.notes)}</section>`
            : '';
        case 'signature':
          return `<section class="signature keep"><div><div class="line"></div>${t('signatureCustomer')}</div><div><div class="line"></div>${t('signatureDate')}</div></section>`;
        case 'text': {
          const title = m.locale === 'en' ? (b.title?.en ?? b.title?.es) : b.title?.es;
          const body = m.locale === 'en' ? (b.body?.en ?? b.body?.es) : b.body?.es;
          return `<section class="text keep">${title ? `<h2>${esc(title)}</h2>` : ''}${paragraphs(body ?? null)}</section>`;
        }
      }
    })
    .join('\n');

  return `<!doctype html>
<html lang="${m.locale}"><head><meta charset="utf-8"><title>${esc(m.number)}</title>
<style>
@page { size: ${m.pageSize}; margin: 18mm 16mm 20mm; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { font-family: ${font}; font-size: 10pt; line-height: 1.45; color: #1f2430; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.page { width: 100%; }
@media screen { body { background: #eef0f4; } .page { width: ${m.pageSize === 'A4' ? '210mm' : '216mm'}; min-height: ${m.pageSize === 'A4' ? '297mm' : '279mm'}; margin: 16px auto; padding: 18mm 16mm 20mm; background: #fff; box-shadow: 0 1px 4px rgba(0,0,0,.12); } }
header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid ${m.branding.primaryColor}; padding-bottom: 10pt; margin-bottom: 14pt; }
.brand img { max-height: 48pt; max-width: 180pt; display: block; margin-bottom: 4pt; }
.company { font-size: 13pt; font-weight: 700; color: ${m.branding.accentColor}; }
.meta { text-align: right; font-size: 9pt; color: #4b5260; }
.meta .doc { font-size: 15pt; font-weight: 700; color: ${m.branding.primaryColor}; text-transform: uppercase; letter-spacing: .04em; }
.meta .number { font-weight: 600; color: #1f2430; margin-bottom: 2pt; }
.parties { display: flex; gap: 24pt; margin-bottom: 12pt; }
.parties > div { flex: 1; }
.label { font-size: 8pt; text-transform: uppercase; letter-spacing: .06em; color: #6b7280; }
.strong { font-weight: 600; }
h1 { font-size: 15pt; margin: 6pt 0 10pt; color: ${m.branding.accentColor}; }
h2 { font-size: 11pt; margin: 14pt 0 4pt; color: ${m.branding.accentColor}; }
.text p { margin: 0 0 6pt; }
table { width: 100%; border-collapse: collapse; }
.lines { margin: 8pt 0; }
.lines th { text-align: left; font-size: 8pt; text-transform: uppercase; letter-spacing: .05em; color: #fff; background: ${m.branding.primaryColor}; padding: 5pt 6pt; }
.lines td { padding: 5pt 6pt; border-bottom: 1px solid #e3e6eb; vertical-align: top; }
.lines tr { page-break-inside: avoid; }
.lines .section td { font-weight: 700; background: #f3f4f7; color: ${m.branding.accentColor}; }
.lines .component td { color: #6b7280; font-size: 9pt; padding-top: 2pt; padding-bottom: 2pt; }
.lines .component .item { padding-left: 18pt; }
.num { text-align: right; white-space: nowrap; }
.name { font-weight: 600; }
.desc { color: #4b5260; font-size: 9pt; margin-top: 2pt; }
.unit { color: #6b7280; }
.totals { width: 46%; margin: 6pt 0 0 auto; page-break-inside: avoid; }
.totals td { padding: 3pt 6pt; }
.totals .grand td { font-size: 12pt; font-weight: 700; border-top: 2px solid ${m.branding.primaryColor}; padding-top: 6pt; }
.net { text-align: right; font-size: 8pt; color: #6b7280; margin: 2pt 6pt 0 0; }
.keep { page-break-inside: avoid; }
.signature { display: flex; gap: 40pt; margin-top: 36pt; font-size: 9pt; color: #4b5260; }
.signature > div { flex: 1; }
.signature .line { border-bottom: 1px solid #9aa1ad; height: 28pt; margin-bottom: 4pt; }
.watermark { position: fixed; top: 40%; left: 0; right: 0; text-align: center; font-size: 72pt; font-weight: 700; color: rgba(31,36,48,.06); transform: rotate(-24deg); pointer-events: none; }
</style></head>
<body><div class="page">${m.draft ? `<div class="watermark">${t('draft')}</div>` : ''}
${blocks}
</div></body></html>`;
}
