export const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

/** Página mínima de la herramienta de desarrollo (no es UI del producto). */
export function page(title, body) {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · Plataforma simulada</title>
<style>
:root{color-scheme:light dark;--b:#8884;--m:#888}
body{font:14px/1.5 system-ui,sans-serif;max-width:980px;margin:0 auto;padding:24px 16px}
h1{font-size:20px}h2{font-size:16px;margin-top:28px}
.banner{padding:8px 12px;border:1px dashed var(--b);border-radius:8px;color:var(--m);margin-bottom:16px}
table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid var(--b);padding:6px 8px;text-align:left;vertical-align:top}
form{display:inline}button,select{font:inherit;padding:4px 10px;border-radius:6px;border:1px solid var(--b);background:transparent;cursor:pointer}
button:hover{border-color:currentColor}.muted{color:var(--m)}code{font-size:12px}
.card{border:1px solid var(--b);border-radius:10px;padding:12px 16px;margin:8px 0}
</style></head><body><div class="banner">Plataforma Veltrix <strong>simulada</strong> para desarrollo. No representa el contrato real (docs/integracion-plataforma.md).</div>
${body}</body></html>`;
}
