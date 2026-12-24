import type { APIRoute } from 'astro';

export const prerender = false;

const GATEWAY_URL = process.env.GATEWAY_URL ?? 'http://localhost:8080';

/**
 * Proxy same-origin: el navegador llama a /api/* en el storefront y se reenvía al gateway.
 * Reenvía cookies y cabeceras, y propaga múltiples Set-Cookie (sesión y carrito).
 */
export const ALL: APIRoute = async ({ request, params }) => {
  const url = new URL(request.url);
  const path = params.path ?? '';
  const target = `${GATEWAY_URL}/api/${path}${url.search}`;

  const headers = new Headers();
  for (const [key, value] of request.headers.entries()) {
    const lower = key.toLowerCase();
    if (['host', 'connection', 'content-length', 'accept-encoding', 'transfer-encoding'].includes(lower)) continue;
    headers.set(key, value);
  }

  const init: RequestInit = { method: request.method, headers, redirect: 'manual' };
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    init.body = await request.arrayBuffer();
  }

  let upstream: Response;
  try {
    upstream = await fetch(target, init);
  } catch {
    return new Response(
      JSON.stringify({ error: { code: 'gateway_unavailable', message: 'No pudimos conectar con la tienda' } }),
      { status: 503, headers: { 'content-type': 'application/json' } },
    );
  }

  const responseHeaders = new Headers();
  upstream.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (['content-encoding', 'content-length', 'transfer-encoding', 'connection', 'set-cookie'].includes(lower)) return;
    responseHeaders.set(key, value);
  });
  const setCookies = typeof upstream.headers.getSetCookie === 'function' ? upstream.headers.getSetCookie() : [];
  for (const cookie of setCookies) responseHeaders.append('set-cookie', cookie);

  return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
};
