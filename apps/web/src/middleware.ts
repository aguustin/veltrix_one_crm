import { NextResponse, type NextRequest } from 'next/server';

const SESSION_COOKIE = 'crm_session';

/**
 * Las páginas privadas requieren cookie de sesión; si falta, se inicia el login conservando el
 * destino. La validez real de la sesión se comprueba en el servidor (Redis) al cargar la página.
 */
export function middleware(request: NextRequest) {
  if (request.cookies.has(SESSION_COOKIE)) {
    // El layout lo usa para volver a esta página si la sesión resulta estar vencida.
    const headers = new Headers(request.headers);
    headers.set('x-crm-path', `${request.nextUrl.pathname}${request.nextUrl.search}`);
    return NextResponse.next({ request: { headers } });
  }
  const login = new URL('/auth/login', request.url);
  login.searchParams.set('returnTo', `${request.nextUrl.pathname}${request.nextUrl.search}`);
  return NextResponse.redirect(login);
}

export const config = {
  // Todo excepto: raíz pública, BFF, API, seguimiento de correos (E10), estáticos y PWA (E13).
  matcher: ['/((?!$|auth/|api/|t/|_next/|favicon.ico|icon.svg|sw.js|manifest.webmanifest).+)'],
};
