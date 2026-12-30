// E19 (D43): reporte para decidir si se justifica una aplicación nativa. Lee el uso agregado de
// todas las organizaciones con `app_usage_report` (no las identifica) y calcula los indicadores
// U01–U06 de docs/indicadores.md §3.7. Uso: pnpm usage:report [--weeks 8] [--json]
import { resolve } from 'node:path';
import { PrismaClient } from '@crm/db';
import { config } from 'dotenv';

config({ path: resolve(import.meta.dirname, '../../../.env'), quiet: true });

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const weeks = Math.max(1, Number(arg('weeks', '8')) || 8);
const asJson = process.argv.includes('--json');

/** Criterios propuestos (docs/implementacion.md, E19). Se validan antes de decidir. */
const CRITERIA = {
  minWeeks: 8,
  minOrganizations: 5,
  mobileShare: 0.25,
  offlinePer100: 5,
  callsPer100: 20,
  iosShare: 0.4,
  iosInstalled: 0.3,
};

// Semanas completas: de lunes a domingo, terminando en el último domingo.
const today = new Date();
const lastSunday = new Date(
  Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()),
);
lastSunday.setUTCDate(lastSunday.getUTCDate() - ((lastSunday.getUTCDay() + 7) % 7 || 7));
const from = new Date(lastSunday);
from.setUTCDate(from.getUTCDate() - weeks * 7 + 1);
const day = (d) => d.toISOString().slice(0, 10);

const prisma = new PrismaClient();
const rows = await prisma.$queryRaw`
  SELECT week, device, os, mode, event, total, organizations
    FROM app_usage_report(${day(from)}::date, ${day(lastSunday)}::date)`;
await prisma.$disconnect();

const sum = (filter) => rows.filter(filter).reduce((n, r) => n + Number(r.total), 0);
const ratio = (a, b) => (b > 0 ? a / b : null);
const is =
  (event, extra = () => true) =>
  (r) =>
    r.event === event && extra(r);
const mobile = (r) => r.device === 'mobile';

const weekKeys = [...new Set(rows.map((r) => day(r.week)))].sort();
const activeWeeks = weekKeys.filter((w) =>
  rows.some((r) => day(r.week) === w && r.event === 'active'),
);
const organizations = Math.max(
  0,
  ...rows.filter((r) => r.event === 'active').map((r) => Number(r.organizations)),
);

const activeAll = sum(is('active'));
const activeMobile = sum(is('active', mobile));
const indicators = {
  U01: ratio(activeMobile, activeAll),
  U02: ratio(sum(is('activity_created', mobile)), sum(is('activity_created'))),
  U03: ratio(sum(is('lead_created', mobile)), sum(is('lead_created'))),
  U04: ratio(sum(is('active', (r) => mobile(r) && r.mode === 'installed')), activeMobile),
  U05: activeMobile > 0 ? (100 * sum(is('offline_view', mobile))) / activeMobile : null,
  U06: activeMobile > 0 ? (100 * sum(is('call_started', mobile))) / activeMobile : null,
};
const iosShare = ratio(sum(is('active', (r) => mobile(r) && r.os === 'ios')), activeMobile);
const iosInstalled = ratio(
  sum(is('active', (r) => mobile(r) && r.os === 'ios' && r.mode === 'installed')),
  sum(is('active', (r) => mobile(r) && r.os === 'ios')),
);

const enoughData =
  activeWeeks.length >= CRITERIA.minWeeks && organizations >= CRITERIA.minOrganizations;
const relevant = (indicators.U01 ?? 0) >= CRITERIA.mobileShare;
const gaps = [
  (indicators.U05 ?? 0) >= CRITERIA.offlinePer100 && 'offline_write',
  (indicators.U06 ?? 0) >= CRITERIA.callsPer100 && 'call_logging',
  (iosShare ?? 0) >= CRITERIA.iosShare && (iosInstalled ?? 1) < CRITERIA.iosInstalled && 'ios_push',
].filter(Boolean);
const outcome = !enoughData
  ? 'insufficient_data'
  : !relevant
    ? 'keep_pwa'
    : gaps.length === 0
      ? 'keep_pwa_improve_mobile'
      : 'evaluate_native';

const report = {
  period: { from: day(from), to: day(lastSunday), weeks, weeksWithData: activeWeeks.length },
  organizations,
  indicators,
  context: { iosShareOfMobile: iosShare, iosInstalled },
  criteria: CRITERIA,
  gaps,
  outcome,
};

if (asJson) {
  console.log(JSON.stringify(report, null, 2));
} else {
  const pct = (v) => (v === null ? 's/d' : `${(v * 100).toFixed(1)} %`);
  const per = (v) => (v === null ? 's/d' : v.toFixed(1));
  const OUTCOME = {
    insufficient_data: 'Datos insuficientes: todavía no se puede decidir.',
    keep_pwa: 'Seguir con la PWA: el uso móvil no alcanza el umbral.',
    keep_pwa_improve_mobile:
      'Seguir con la PWA y mejorar los flujos móviles: no hay una brecha que exija app nativa.',
    evaluate_native: 'Evaluar una app nativa para las brechas detectadas.',
  };
  console.log(
    `Uso de la PWA (${report.period.from} a ${report.period.to}, ${activeWeeks.length}/${weeks} semanas con datos)`,
  );
  console.log(`Organizaciones con uso (máximo semanal): ${organizations}`);
  console.log(`U01 Participación móvil ........................ ${pct(indicators.U01)}`);
  console.log(`U02 Actividades registradas en móvil ........... ${pct(indicators.U02)}`);
  console.log(`U03 Leads cargados en móvil .................... ${pct(indicators.U03)}`);
  console.log(`U04 Instalación en móvil ....................... ${pct(indicators.U04)}`);
  console.log(`U05 Consultas sin conexión (cada 100 días) ..... ${per(indicators.U05)}`);
  console.log(`U06 Llamadas desde móvil (cada 100 días) ....... ${per(indicators.U06)}`);
  console.log(`iOS en móvil: ${pct(iosShare)} · instalada en iOS: ${pct(iosInstalled)}`);
  console.log(`Brechas: ${gaps.length ? gaps.join(', ') : 'ninguna'}`);
  console.log(OUTCOME[outcome]);
}
