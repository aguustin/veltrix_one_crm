import { env } from '@/env';

// Píxel de apertura de los correos (D15). Público: lo pide el programa de correo del destinatario.
// La API valida la firma y sólo cuenta si la organización y el correo tienen el seguimiento activo.
const PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

export async function GET(_: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  await fetch(`${env().API_INTERNAL_URL}/api/v1/tracking/open/${encodeURIComponent(token)}`, {
    cache: 'no-store',
  }).catch(() => undefined);
  return new Response(PIXEL, {
    headers: { 'content-type': 'image/gif', 'cache-control': 'no-store, private' },
  });
}
