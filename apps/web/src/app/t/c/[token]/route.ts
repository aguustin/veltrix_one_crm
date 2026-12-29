import { env } from '@/env';

// Clic en un enlace de un correo (D15). La API comprueba la firma del destino y registra el clic;
// sin firma válida no hay redirección (no es un redirector abierto).
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const search = new URL(request.url).search;
  const response = await fetch(
    `${env().API_INTERNAL_URL}/api/v1/tracking/click/${encodeURIComponent(token)}${search}`,
    { cache: 'no-store', redirect: 'manual' },
  ).catch(() => null);
  const target = response?.headers.get('location');
  if (!response || response.status !== 302 || !target || !/^https?:\/\//i.test(target))
    return new Response(null, { status: 404 });
  return new Response(null, {
    status: 302,
    headers: { location: target, 'cache-control': 'no-store, private' },
  });
}
