import { createHmac, randomBytes } from 'node:crypto';
import express from 'express';
import { esc } from './html.js';

/**
 * E16: simulador de la Cloud API de WhatsApp (Graph, v21.0) para desarrollo. Imita sólo lo que usa
 * el CRM: datos del número, envío de mensajes, plantillas y archivos. Lo enviado se "entrega" y
 * "lee" solo, con webhooks firmados como los de Meta (X-Hub-Signature-256). Desde la consola se
 * simulan mensajes entrantes. No es el contrato de Meta: es una ayuda local.
 */
const NUMBERS = {
  pn_acme_1: {
    waba: 'waba_acme',
    token: 'dev-wa-token-acme',
    display: '+54 11 5555-0100',
    name: 'Acme Ventas',
  },
  pn_acme_2: {
    waba: 'waba_acme',
    token: 'dev-wa-token-acme',
    display: '+54 11 5555-0101',
    name: 'Acme Soporte',
  },
  pn_globex_1: {
    waba: 'waba_globex',
    token: 'dev-wa-token-globex',
    display: '+52 55 5555-0200',
    name: 'Globex',
  },
};
const TEMPLATES = [
  {
    name: 'hello_world',
    language: 'es',
    status: 'APPROVED',
    category: 'UTILITY',
    body: 'Hola, te escribimos desde nuestro equipo comercial.',
  },
  {
    name: 'seguimiento_propuesta',
    language: 'es',
    status: 'APPROVED',
    category: 'MARKETING',
    body: 'Hola {{1}}, ¿pudiste revisar la propuesta {{2}}? Respondé este mensaje y lo vemos.',
  },
  {
    name: 'recordatorio_reunion',
    language: 'es_AR',
    status: 'APPROVED',
    category: 'UTILITY',
    body: 'Hola {{1}}, te recordamos la reunión del {{2}}.',
  },
  {
    name: 'promo_pendiente',
    language: 'es',
    status: 'PENDING',
    category: 'MARKETING',
    body: 'Promoción en revisión.',
  },
];
/** Archivo de prueba: un PNG de 1×1. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

export function mountWhatsApp(app, { port, webhookUrl, appSecret }) {
  const sent = [];
  const deliveries = [];
  const wamid = () => `wamid.dev${randomBytes(12).toString('hex')}`;

  async function post(body) {
    const raw = JSON.stringify(body);
    const signature = `sha256=${createHmac('sha256', appSecret).update(raw).digest('hex')}`;
    let status;
    try {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature },
        body: raw,
        signal: AbortSignal.timeout(10_000),
      });
      status = res.status;
    } catch (err) {
      status = `error: ${err.message}`;
    }
    deliveries.unshift({ at: new Date().toISOString(), kind: body.kind, status });
    deliveries.length = Math.min(deliveries.length, 30);
    return status;
  }

  const envelope = (phoneNumberId, value, kind) => ({
    kind,
    object: 'whatsapp_business_account',
    entry: [
      {
        id: NUMBERS[phoneNumberId]?.waba ?? 'waba_unknown',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: {
                display_phone_number: NUMBERS[phoneNumberId]?.display ?? '',
                phone_number_id: phoneNumberId,
              },
              ...value,
            },
          },
        ],
      },
    ],
  });

  const statusLater = (phoneNumberId, id, to, status, ms) =>
    setTimeout(() => {
      void post(
        envelope(
          phoneNumberId,
          {
            statuses: [
              {
                id,
                status,
                timestamp: String(Math.floor(Date.now() / 1000)),
                recipient_id: to,
              },
            ],
          },
          `status ${status}`,
        ),
      );
    }, ms);

  const graph = express.Router();
  const auth = (req, res, next) => {
    const token = (req.get('authorization') ?? '').replace(/^Bearer /, '');
    req.waToken = token;
    if (!Object.values(NUMBERS).some((n) => n.token === token)) {
      return res
        .status(401)
        .json({ error: { code: 190, message: 'Invalid OAuth access token (simulador)' } });
    }
    next();
  };
  graph.use(auth);

  graph.get('/:id/message_templates', (req, res) => {
    if (!Object.values(NUMBERS).some((n) => n.waba === req.params.id && n.token === req.waToken)) {
      return res.status(404).json({ error: { code: 100, message: 'Unknown WABA' } });
    }
    res.json({
      data: TEMPLATES.map((t) => ({
        name: t.name,
        language: t.language,
        status: t.status,
        category: t.category,
        components: [{ type: 'BODY', text: t.body }],
      })),
      paging: {},
    });
  });

  graph.post('/:id/messages', express.json(), (req, res) => {
    const n = NUMBERS[req.params.id];
    if (!n || n.token !== req.waToken) {
      return res.status(404).json({ error: { code: 100, message: 'Unknown phone number' } });
    }
    const body = req.body ?? {};
    const to = String(body.to ?? '');
    if (!/^\d{8,15}$/.test(to)) {
      return res.status(400).json({ error: { code: 131009, message: 'Invalid recipient' } });
    }
    if (body.type === 'template') {
      const t = TEMPLATES.find(
        (x) => x.name === body.template?.name && x.language === body.template?.language?.code,
      );
      if (!t || t.status !== 'APPROVED') {
        return res
          .status(400)
          .json({ error: { code: 132001, message: 'Template does not exist or is not approved' } });
      }
    }
    const id = wamid();
    sent.unshift({
      at: new Date().toISOString(),
      from: req.params.id,
      to,
      type: body.type,
      text:
        body.type === 'template'
          ? `${body.template.name} ${JSON.stringify(body.template.components?.[0]?.parameters?.map((p) => p.text) ?? [])}`
          : (body.text?.body ?? ''),
    });
    sent.length = Math.min(sent.length, 30);
    // Un destinatario terminado en 0000 simula un número sin WhatsApp: falla después de enviado.
    if (to.endsWith('0000')) {
      setTimeout(() => {
        void post(
          envelope(
            req.params.id,
            {
              statuses: [
                {
                  id,
                  status: 'failed',
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  recipient_id: to,
                  errors: [{ code: 131026, title: 'Message undeliverable' }],
                },
              ],
            },
            'status failed',
          ),
        );
      }, 1500);
    } else {
      statusLater(req.params.id, id, to, 'sent', 500);
      statusLater(req.params.id, id, to, 'delivered', 1500);
      statusLater(req.params.id, id, to, 'read', 4000);
    }
    res.json({
      messaging_product: 'whatsapp',
      contacts: [{ input: to, wa_id: to }],
      messages: [{ id }],
    });
  });

  graph.get('/:id', (req, res) => {
    // En Meta, los archivos recibidos también se consultan por id: primero la URL, después el contenido.
    if (req.params.id.startsWith('media_')) {
      return res.json({
        url: `http://localhost:${port}/whatsapp/media-files/${encodeURIComponent(req.params.id)}`,
        mime_type: 'image/png',
        file_size: PNG.length,
        id: req.params.id,
      });
    }
    const n = NUMBERS[req.params.id];
    if (!n || n.token !== req.waToken) {
      return res.status(404).json({ error: { code: 100, message: 'Unknown phone number' } });
    }
    res.json({ id: req.params.id, display_phone_number: n.display, verified_name: n.name });
  });

  app.use('/whatsapp/graph/v21.0', graph);
  app.get('/whatsapp/media-files/:id', (_req, res) => res.type('image/png').send(PNG));

  // Consola: simular un mensaje entrante.
  app.post('/admin/whatsapp/inbound', express.urlencoded({ extended: false }), async (req, res) => {
    const phoneNumberId = String(req.body.phoneNumberId ?? '');
    const from = String(req.body.from ?? '').replace(/\D/g, '');
    const text = String(req.body.text ?? '');
    const id = wamid();
    const message =
      req.body.kind === 'image'
        ? {
            from,
            id,
            timestamp: String(Math.floor(Date.now() / 1000)),
            type: 'image',
            image: { id: `media_${id}`, mime_type: 'image/png', caption: text },
          }
        : {
            from,
            id,
            timestamp: String(Math.floor(Date.now() / 1000)),
            type: 'text',
            text: { body: text },
          };
    await post(
      envelope(
        phoneNumberId,
        {
          contacts: [{ wa_id: from, profile: { name: String(req.body.name ?? '') || from } }],
          messages: [message],
        },
        `mensaje de ${from}`,
      ),
    );
    res.redirect(303, '/admin#whatsapp');
  });

  return {
    html() {
      const numbers = Object.entries(NUMBERS)
        .map(
          ([id, n]) =>
            `<tr><td><code>${esc(id)}</code></td><td><code>${esc(n.waba)}</code></td><td><code>${esc(n.token)}</code></td><td>${esc(n.display)} · ${esc(n.name)}</td></tr>`,
        )
        .join('');
      const options = Object.keys(NUMBERS)
        .map((id) => `<option value="${esc(id)}">${esc(id)}</option>`)
        .join('');
      const out = sent
        .map(
          (m) =>
            `<tr><td class="muted">${esc(m.at)}</td><td>${esc(m.from)} → ${esc(m.to)}</td><td>${esc(m.type)}</td><td>${esc(m.text)}</td></tr>`,
        )
        .join('');
      const hooks = deliveries
        .map(
          (d) =>
            `<tr><td class="muted">${esc(d.at)}</td><td>${esc(d.kind)}</td><td>${esc(d.status)}</td></tr>`,
        )
        .join('');
      return `<h2 id="whatsapp">WhatsApp (Cloud API simulada)</h2>
<p class="muted">Graph: <code>http://localhost:${port}/whatsapp/graph/v21.0</code> · Webhooks hacia <code>${esc(webhookUrl)}</code>. Un destinatario terminado en 0000 simula un envío fallido.</p>
<table><tr><th>phone_number_id</th><th>WABA</th><th>Token</th><th>Número</th></tr>${numbers}</table>
<div class="card"><form method="post" action="/admin/whatsapp/inbound">
<select name="phoneNumberId">${options}</select>
<input name="from" placeholder="Desde (ej. 5491155551234)" required>
<input name="name" placeholder="Nombre del perfil">
<input name="text" placeholder="Texto (BAJA da de baja)">
<select name="kind"><option value="text">Texto</option><option value="image">Imagen</option></select>
<button type="submit">Simular mensaje entrante</button></form></div>
<h3>Enviados por el CRM</h3><table>${out || '<tr><td class="muted">Nada todavía</td></tr>'}</table>
<h3>Webhooks</h3><table>${hooks || '<tr><td class="muted">Nada todavía</td></tr>'}</table>`;
    },
  };
}
