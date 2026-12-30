import { randomBytes } from 'node:crypto';
import express from 'express';
import { esc } from './html.js';

/**
 * E17: ecosistema SIMULADO para desarrollo. Imita, con formas CONCEPTUALES (ninguno de estos
 * contratos existe):
 * - la identidad global de sujetos (DP15): sujetos sin datos personales y vínculos por producto;
 * - el registro de políticas de compartición (DP18): deny by default;
 * - Commerce (resumen de compras, creación dirigida), Desk (tickets) y Projects (proyectos).
 * Clinic aparece sólo para comprobar que nunca se expone: sus sujetos no salen en las búsquedas y
 * no hay política posible desde Clinic.
 */

const PURPOSES = {
  customer_handoff: {
    source: 'crm',
    target: 'commerce',
    fields: ['name', 'legalName', 'taxId', 'email', 'phone', 'lines'],
  },
  project_handoff: {
    source: 'crm',
    target: 'projects',
    fields: ['opportunityName', 'customerName', 'amount', 'lines'],
  },
  purchase_summary: { source: 'commerce', target: 'crm', fields: ['currency', 'periods'] },
  support_summary: {
    source: 'desk',
    target: 'crm',
    fields: ['openTickets', 'criticalTickets', 'tickets'],
  },
};

const id = (prefix) => `${prefix}_${randomBytes(6).toString('hex')}`;
const fold = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

function seed() {
  const subjects = new Map();
  const add = (orgId, sid, kind, links) =>
    subjects.set(sid, { id: sid, orgId, kind, status: 'active', survivorId: null, links });
  const l = (product, name, localId = id(product)) => ({
    product,
    entityType: product === 'clinic' ? 'patient' : 'customer',
    localId,
    name,
    status: 'active',
    method: 'created_from',
  });
  add('org_acme', 'subj_ferreteria', 'organization', [
    l('commerce', 'Ferretería Central S.A.'),
    l('desk', 'Ferretería Central'),
  ]);
  add('org_acme', 'subj_norte', 'organization', [l('commerce', 'Distribuidora Norte')]);
  add('org_acme', 'subj_lucia', 'person', [l('desk', 'Lucía Fernández')]);
  // Sólo en Clinic: nunca aparece en una búsqueda del CRM.
  add('org_acme', 'subj_paciente', 'person', [l('clinic', 'Martín Pérez')]);
  // En Desk y en Clinic: aparece sólo como solicitante de Desk.
  add('org_acme', 'subj_martin', 'person', [
    l('desk', 'Martín Pérez'),
    l('clinic', 'Martín Pérez'),
  ]);
  add('org_globex', 'subj_globex_1', 'organization', [l('commerce', 'Initrode LLC')]);

  const policies = Object.keys(PURPOSES).map((purpose) => ({
    id: `pol_acme_${purpose}`,
    orgId: 'org_acme',
    purpose,
    ...PURPOSES[purpose],
    enabled: true,
  }));

  const now = Date.now();
  const ago = (h) => new Date(now - h * 3600_000).toISOString();
  const tickets = new Map([
    [
      'subj_ferreteria',
      [
        {
          id: 'TCK-1041',
          subject: 'No llega la factura de noviembre',
          status: 'open',
          priority: 'normal',
          updatedAt: ago(5),
        },
        {
          id: 'TCK-1043',
          subject: 'Error al importar el catálogo',
          status: 'pending',
          priority: 'high',
          updatedAt: ago(26),
        },
        {
          id: 'TCK-1050',
          subject: 'Caída del portal de pedidos',
          status: 'open',
          priority: 'critical',
          updatedAt: ago(1),
        },
      ],
    ],
    [
      'subj_lucia',
      [
        {
          id: 'TCK-1048',
          subject: 'Cambio de dirección de entrega',
          status: 'open',
          priority: 'low',
          updatedAt: ago(50),
        },
      ],
    ],
    [
      'subj_martin',
      [
        {
          id: 'TCK-1052',
          subject: 'Consulta por garantía',
          status: 'open',
          priority: 'normal',
          updatedAt: ago(3),
        },
      ],
    ],
  ]);
  const purchases = new Map([
    [
      'subj_ferreteria',
      {
        currency: 'ARS',
        periods: [
          { period: '2026-Q4', total: '18450000.00', orders: 12 },
          { period: '2026-Q3', total: '15230000.00', orders: 10 },
          { period: '2026-Q2', total: '9800000.00', orders: 7 },
          { period: '2026-Q1', total: '11200000.00', orders: 8 },
        ],
      },
    ],
    [
      'subj_norte',
      { currency: 'ARS', periods: [{ period: '2026-Q4', total: '2400000.00', orders: 3 }] },
    ],
  ]);
  return { subjects, policies, tickets, purchases };
}

const button = (path, params, label) =>
  `<form method="post" action="/admin/ecosystem/${path}">${Object.entries(params)
    .map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`)
    .join('')}<button type="submit">${esc(label)}</button></form>`;

export function mountEcosystem(app, { apiKey, events }) {
  const state = seed();
  /** Creaciones dirigidas recibidas (idempotentes por clave). */
  const handoffs = new Map();

  const subjectOf = (orgId, sid) => {
    let s = state.subjects.get(sid);
    // Sigue la cadena de fusiones hasta el sobreviviente.
    while (s && s.status === 'merged') s = state.subjects.get(s.survivorId);
    return s && s.orgId === orgId ? s : null;
  };
  const activeLinks = (s, product) =>
    s.links.filter((x) => x.status === 'active' && (!product || x.product === product));
  const policy = (orgId, purpose) =>
    state.policies.find((p) => p.orgId === orgId && p.purpose === purpose && p.enabled) ?? null;

  const api = express.Router();
  api.use(express.json());
  api.use((req, res, next) => {
    if (req.get('x-api-key') !== apiKey) return res.status(401).json({ error: 'unauthorized' });
    next();
  });

  // ── Identidad global (DP15) ──
  api.get('/organizations/:org/subjects', (req, res) => {
    const q = fold(req.query.q);
    const items = [...state.subjects.values()]
      .filter(
        (s) => s.orgId === req.params.org && s.status === 'active' && s.kind === req.query.kind,
      )
      .map((s) => {
        // Nada de Clinic: ni el nombre ni que el sujeto existe allí.
        const visible = activeLinks(s).filter((x) => x.product !== 'clinic');
        return { s, visible };
      })
      .filter(({ visible }) => visible.some((x) => x.name && fold(x.name).includes(q)))
      .map(({ s, visible }) => ({
        subjectId: s.id,
        kind: s.kind,
        displayName: visible.find((x) => x.name)?.name ?? s.id,
        products: [...new Set(visible.map((x) => x.product))],
      }));
    res.json({ items });
  });

  api.post('/organizations/:org/subjects', (req, res) => {
    const kind = req.body?.kind === 'person' ? 'person' : 'organization';
    const sid = id('subj');
    state.subjects.set(sid, {
      id: sid,
      orgId: req.params.org,
      kind,
      status: 'active',
      survivorId: null,
      links: [],
    });
    res.status(201).json({ subjectId: sid });
  });

  api.get('/organizations/:org/subjects/:id', (req, res) => {
    const s = subjectOf(req.params.org, req.params.id);
    if (!s) return res.status(404).json({ error: 'not_found' });
    res.json({ subjectId: s.id, kind: s.kind });
  });

  api.post('/organizations/:org/subjects/:id/links', (req, res) => {
    const s = subjectOf(req.params.org, req.params.id);
    if (!s) return res.status(404).json({ error: 'not_found' });
    const { product, entityType, localEntityId, method } = req.body ?? {};
    const current = activeLinks(s, product).find((x) => x.entityType === entityType);
    if (current && current.localId !== localEntityId)
      return res.status(409).json({ error: 'conflict' });
    if (!current)
      s.links.push({
        product,
        entityType,
        localId: localEntityId,
        name: null,
        status: 'active',
        method,
      });
    res.status(201).json({ ok: true });
  });

  api.delete('/organizations/:org/subjects/:id/links/:product/:localId', (req, res) => {
    const s = subjectOf(req.params.org, req.params.id);
    for (const x of s?.links ?? []) {
      if (x.product === req.params.product && x.localId === req.params.localId)
        x.status = 'unlinked';
    }
    res.status(204).end();
  });

  // ── Políticas (DP18) ──
  api.get('/organizations/:org/policies/decision', (req, res) => {
    const p = policy(req.params.org, String(req.query.purpose ?? ''));
    if (
      !p ||
      p.source !== req.query.source ||
      p.target !== req.query.target ||
      p.source === 'clinic'
    ) {
      return res.json({ allowed: false, reason: 'no_policy' });
    }
    res.json({ allowed: true, ref: p.id, fields: p.fields });
  });

  // ── Desk ──
  api.get('/products/desk/organizations/:org/subjects/:id/support', (req, res) => {
    const p = policy(req.params.org, 'support_summary');
    if (!p) return res.status(403).json({ error: 'no_policy' });
    const s = subjectOf(req.params.org, req.params.id);
    if (!s || activeLinks(s, 'desk').length === 0)
      return res.status(404).json({ error: 'not_found' });
    const open = (state.tickets.get(s.id) ?? []).filter((t) => t.status !== 'closed');
    res.json({
      openTickets: p.fields.includes('openTickets') ? open.length : 0,
      criticalTickets: p.fields.includes('criticalTickets')
        ? open.filter((t) => t.priority === 'critical').length
        : 0,
      tickets: p.fields.includes('tickets') ? open : [],
    });
  });

  // ── Commerce ──
  api.get('/products/commerce/organizations/:org/subjects/:id/purchases', (req, res) => {
    const p = policy(req.params.org, 'purchase_summary');
    if (!p) return res.status(403).json({ error: 'no_policy' });
    const s = subjectOf(req.params.org, req.params.id);
    if (!s || activeLinks(s, 'commerce').length === 0)
      return res.status(404).json({ error: 'not_found' });
    res.json(state.purchases.get(s.id) ?? { currency: 'ARS', periods: [] });
  });

  api.post('/products/commerce/organizations/:org/handoffs', (req, res) => {
    if (!policy(req.params.org, 'customer_handoff'))
      return res.status(403).json({ error: 'no_policy' });
    const body = req.body ?? {};
    const known = handoffs.get(body.idempotencyKey);
    if (known) return res.json(known.result);
    const s = subjectOf(req.params.org, body.subjectId);
    if (!s) return res.status(404).json({ error: 'subject_not_found' });
    if (activeLinks(s, 'commerce').length === 0) {
      s.links.push({
        product: 'commerce',
        entityType: 'customer',
        localId: id('commerce'),
        name: body.customer?.name ?? null,
        status: 'active',
        method: 'created_from',
      });
    }
    const n = [...handoffs.values()].filter((h) => h.product === 'commerce').length + 1;
    const result = { orderId: id('ord'), number: `PED-${String(n).padStart(4, '0')}` };
    handoffs.set(body.idempotencyKey, {
      product: 'commerce',
      orgId: req.params.org,
      at: new Date().toISOString(),
      body,
      result,
    });
    res.status(201).json(result);
  });

  // ── Projects ──
  api.post('/products/projects/organizations/:org/projects', (req, res) => {
    if (!policy(req.params.org, 'project_handoff'))
      return res.status(403).json({ error: 'no_policy' });
    const body = req.body ?? {};
    const known = handoffs.get(body.idempotencyKey);
    if (known) return res.json(known.result);
    const result = {
      projectId: id('prj'),
      name: String(body.data?.opportunityName ?? 'Proyecto nuevo'),
    };
    handoffs.set(body.idempotencyKey, {
      product: 'projects',
      orgId: req.params.org,
      at: new Date().toISOString(),
      body,
      result,
    });
    res.status(201).json(result);
  });

  app.use('/ecosystem', api);

  // ── Consola ──
  const form = express.urlencoded({ extended: false });
  const back = (res) => res.redirect(303, '/admin#ecosystem');

  app.post('/admin/ecosystem/policy', form, (req, res) => {
    const p = state.policies.find((x) => x.id === req.body.policyId);
    if (p) {
      p.enabled = !p.enabled;
      void events.emit('sharing_policy.changed', {
        organizationId: p.orgId,
        data: { purpose: p.purpose, source: p.source, target: p.target, enabled: p.enabled },
      });
    }
    back(res);
  });

  app.post('/admin/ecosystem/critical', form, (req, res) => {
    const s = state.subjects.get(String(req.body.subjectId ?? ''));
    if (s) {
      const list = state.tickets.get(s.id) ?? [];
      if (req.body.mode === 'open') {
        list.push({
          id: `TCK-${1100 + list.length}`,
          subject: 'Incidente crítico simulado',
          status: 'open',
          priority: 'critical',
          updatedAt: new Date().toISOString(),
        });
      } else {
        for (const t of list) if (t.priority === 'critical') t.status = 'closed';
      }
      state.tickets.set(s.id, list);
      const open = list.filter((t) => t.status !== 'closed');
      void events.emit('desk.support_summary.changed', {
        organizationId: s.orgId,
        data: {
          source: 'desk',
          subjectId: s.id,
          openTickets: open.length,
          criticalTickets: open.filter((t) => t.priority === 'critical').length,
          updatedAt: new Date().toISOString(),
        },
      });
    }
    back(res);
  });

  app.post('/admin/ecosystem/merge', form, (req, res) => {
    const survivor = state.subjects.get(String(req.body.survivorId ?? ''));
    const merged = state.subjects.get(String(req.body.mergedId ?? ''));
    if (
      survivor &&
      merged &&
      survivor !== merged &&
      survivor.orgId === merged.orgId &&
      survivor.kind === merged.kind
    ) {
      merged.status = 'merged';
      merged.survivorId = survivor.id;
      // Los vínculos pasan al sobreviviente salvo que ese producto ya tenga uno.
      for (const x of activeLinks(merged)) {
        if (activeLinks(survivor, x.product).length === 0) survivor.links.push({ ...x });
        x.status = 'unlinked';
      }
      void events.emit('subject.merged', {
        organizationId: survivor.orgId,
        data: { survivorId: survivor.id, mergedId: merged.id },
      });
    }
    back(res);
  });

  return {
    html() {
      const policies = state.policies
        .map(
          (p) =>
            `<tr><td>${esc(p.orgId)}</td><td><code>${esc(p.purpose)}</code></td><td>${esc(p.source)} → ${esc(p.target)}</td><td class="muted">${esc(p.fields.join(', '))}</td><td>${p.enabled ? 'habilitada' : 'revocada'}</td><td>${button('policy', { policyId: p.id }, p.enabled ? 'Revocar' : 'Habilitar')}</td></tr>`,
        )
        .join('');
      const subjects = [...state.subjects.values()]
        .map((s) => {
          const links = s.links
            .filter((x) => x.status === 'active')
            .map((x) => `${esc(x.product)}${x.name ? ` (${esc(x.name)})` : ''}`)
            .join(', ');
          const desk = s.status === 'active' && activeLinks(s, 'desk').length > 0;
          return `<tr><td><code>${esc(s.id)}</code></td><td>${esc(s.orgId)}</td><td>${esc(s.kind)}</td><td>${s.status === 'merged' ? `fusionado en <code>${esc(s.survivorId)}</code>` : esc(links || '—')}</td><td>${
            desk
              ? `${button('critical', { subjectId: s.id, mode: 'open' }, 'Abrir ticket crítico')} ${button('critical', { subjectId: s.id, mode: 'close' }, 'Cerrar críticos')}`
              : ''
          }</td></tr>`;
        })
        .join('');
      const created = [...handoffs.values()]
        .map(
          (h) =>
            `<tr><td class="muted">${esc(h.at)}</td><td>${esc(h.product)}</td><td>${esc(h.orgId)}</td><td>${esc(h.result.number ?? h.result.name)}</td><td class="muted"><code>${esc(JSON.stringify(h.body).slice(0, 300))}</code></td></tr>`,
        )
        .join('');
      return `<h2 id="ecosystem">Ecosistema (identidad global, políticas y productos simulados)</h2>
<p class="muted">Rutas en <code>/ecosystem</code> con la API key de la plataforma. Clinic sólo existe para comprobar que nunca se expone.</p>
<h3>Políticas de compartición</h3><table><tr><th>Organización</th><th>Finalidad</th><th>Sentido</th><th>Campos</th><th>Estado</th><th></th></tr>${policies}</table>
<h3>Sujetos globales</h3><table><tr><th>Sujeto</th><th>Organización</th><th>Tipo</th><th>Vínculos activos</th><th>Desk</th></tr>${subjects}</table>
<div class="card"><form method="post" action="/admin/ecosystem/merge"><input name="survivorId" placeholder="Sujeto sobreviviente" required> <input name="mergedId" placeholder="Sujeto a fusionar" required> <button type="submit">Fusionar sujetos</button></form></div>
<h3>Creaciones dirigidas recibidas</h3><table>${created || '<tr><td class="muted">Nada todavía</td></tr>'}</table>`;
    },
  };
}
