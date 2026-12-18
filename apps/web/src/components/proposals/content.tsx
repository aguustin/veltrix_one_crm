'use client';

import type { ProposalLineDto, ProposalVersionDto } from '@crm/contracts';
import { Skeleton } from '@crm/ui';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Fragment } from 'react';
import { LoadError } from '@/components/load-error';
import { fetchHtml } from '@/lib/proposals';
import { useFormat } from '@/lib/use-format';
import { useDiscountLabel } from './bits';

/** Líneas agrupadas por sección, en el orden del documento. */
export function groupLines(v: Pick<ProposalVersionDto, 'sections' | 'lines'>) {
  const sorted = [...v.lines].sort((a, b) => a.sort - b.sort);
  const children = (id: string) => sorted.filter((l) => l.parentLineId === id);
  const top = sorted.filter((l) => l.parentLineId === null);
  const groups: { id: string | null; title: string | null; lines: ProposalLineDto[] }[] = [
    { id: null, title: null, lines: top.filter((l) => l.sectionId === null) },
    ...[...v.sections]
      .sort((a, b) => a.sort - b.sort)
      .map((s) => ({ id: s.id, title: s.title, lines: top.filter((l) => l.sectionId === s.id) })),
  ];
  return { groups: groups.filter((g) => g.title !== null || g.lines.length > 0), children };
}

/** Contenido de una versión: secciones, líneas, totales, condiciones y notas. */
export function VersionContent({ version: v }: { version: ProposalVersionDto }) {
  const t = useTranslations('proposals');
  const format = useFormat();
  const discountLabel = useDiscountLabel();
  const { groups, children } = groupLines(v);
  const money = (x: string) => format.money(x, v.currency);
  const lineDiscounts = (
    Number(v.subtotal) -
    v.lines
      .filter((l) => l.lineType !== 'bundle_component')
      .reduce((sum, l) => sum + Number(l.lineTotal), 0)
  ).toFixed(2);
  const globalDiscount = (Number(v.discountTotal) - Number(lineDiscounts)).toFixed(2);
  return (
    <div className="flex flex-col gap-4">
      {v.intro ? <p className="whitespace-pre-line">{v.intro}</p> : null}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">{t('lines')}</caption>
          <thead className="text-ink-2 border-line border-b text-left">
            <tr>
              <th className="py-2 pr-3 font-medium">{t('line.item')}</th>
              <th className="py-2 pr-3 text-right font-medium">{t('line.quantity')}</th>
              <th className="py-2 pr-3 text-right font-medium">{t('line.unitPrice')}</th>
              <th className="py-2 pr-3 text-right font-medium">{t('line.discount')}</th>
              <th className="py-2 text-right font-medium">{t('line.total')}</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <Fragment key={g.id ?? 'none'}>
                {g.title ? (
                  <tr>
                    <th colSpan={5} className="pt-4 pb-1 text-left font-semibold">
                      {g.title}
                    </th>
                  </tr>
                ) : null}
                {g.lines.map((l) => (
                  <Fragment key={l.id}>
                    <tr className="border-line border-b align-top">
                      <td className="py-2 pr-3">
                        <div className="font-medium">{l.name}</div>
                        {l.description ? (
                          <div className="text-ink-2 whitespace-pre-line">{l.description}</div>
                        ) : null}
                        {l.recurrence && l.recurrence !== 'one_time' ? (
                          <div className="text-ink-2 text-xs">
                            {t(`recurrence.${l.recurrence}`)}
                          </div>
                        ) : null}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">
                        {format.number(Number(l.quantity))} {l.unitLabel ?? ''}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">{money(l.unitPrice)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">
                        {discountLabel(l.discount, v.currency)}
                      </td>
                      <td className="py-2 text-right tabular-nums">{money(l.lineTotal)}</td>
                    </tr>
                    {children(l.id).map((c) => (
                      <tr key={c.id} className="text-ink-2 border-line border-b">
                        <td className="py-1 pr-3 pl-4">{t('componentName', { name: c.name })}</td>
                        <td className="py-1 pr-3 text-right tabular-nums">
                          {format.number(Number(c.quantity))} {c.unitLabel ?? ''}
                        </td>
                        <td colSpan={3} />
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="ml-auto grid w-full max-w-80 grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
        <dt className="text-ink-2">{t('totals.subtotal')}</dt>
        <dd className="text-right tabular-nums">{money(v.subtotal)}</dd>
        {Number(lineDiscounts) > 0 ? (
          <>
            <dt className="text-ink-2">{t('totals.lineDiscounts')}</dt>
            <dd className="text-right tabular-nums">−{money(lineDiscounts)}</dd>
          </>
        ) : null}
        {Number(globalDiscount) > 0 ? (
          <>
            <dt className="text-ink-2">{t('totals.globalDiscount')}</dt>
            <dd className="text-right tabular-nums">−{money(globalDiscount)}</dd>
          </>
        ) : null}
        <dt className="border-line border-t pt-1 font-semibold">
          {t('totals.total', { currency: v.currency })}
        </dt>
        <dd className="border-line border-t pt-1 text-right font-semibold tabular-nums">
          {money(v.total)}
        </dd>
        <dd className="text-ink-2 col-span-2 text-right text-xs">{t('totals.noTaxes')}</dd>
      </dl>
      {v.terms ? (
        <section>
          <h3 className="mb-1 font-semibold">{t('fields.terms')}</h3>
          <p className="text-ink-2 text-sm whitespace-pre-line">{v.terms}</p>
        </section>
      ) : null}
      {v.notesToCustomer ? (
        <section>
          <h3 className="mb-1 font-semibold">{t('fields.notesToCustomer')}</h3>
          <p className="text-ink-2 text-sm whitespace-pre-line">{v.notesToCustomer}</p>
        </section>
      ) : null}
    </div>
  );
}

/**
 * Vista previa: el mismo HTML que imprime el PDF, en un iframe sin scripts ni acceso al resto de la
 * página.
 */
export function DocumentPreview({
  path,
  body,
  queryKey,
  title,
}: {
  path: string;
  /** Con cuerpo, la vista previa se pide por POST (plantillas). */
  body?: unknown;
  queryKey: unknown[];
  title: string;
}) {
  const html = useQuery({
    queryKey: ['document-preview', ...queryKey],
    queryFn: () => fetchHtml(path, body === undefined ? {} : { method: 'POST', body }),
    placeholderData: (previous) => previous,
  });
  if (html.error && !html.data) return <LoadError error={html.error} retry={html.refetch} />;
  if (!html.data) return <Skeleton className="h-[480px]" />;
  return (
    <iframe
      title={title}
      sandbox=""
      srcDoc={html.data}
      className="border-line-strong h-[75vh] w-full rounded-md border bg-white"
    />
  );
}
