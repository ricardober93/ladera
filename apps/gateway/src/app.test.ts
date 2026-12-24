import { describe, expect, it } from 'vitest';
import { SESSION_COOKIE, signSession } from '@ladera/shared';
import { createGatewayApp, type GatewayServices } from './app.js';

const SECRET = 'gateway-test-secret';
const services: GatewayServices = {
  user: 'http://user:3001',
  catalog: 'http://catalog:3002',
  cart: 'http://cart:3003',
  order: 'http://order:3004',
  payment: 'http://payment:3005',
};

interface Captured {
  url: string;
  method: string;
  headers: Headers;
  body?: BodyInit | null;
}

function setup(handler?: (req: Captured) => Response | Promise<Response>, overrides: Record<string, unknown> = {}) {
  const calls: Captured[] = [];
  const fetchImpl = (async (input: any, init: any) => {
    const captured: Captured = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: new Headers(init?.headers),
      body: init?.body,
    };
    calls.push(captured);
    if (handler) return handler(captured);
    return new Response(JSON.stringify({ ok: true, from: captured.url }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  const app = createGatewayApp({ jwtSecret: SECRET, services, fetchImpl, ...overrides });
  return { app, calls };
}

async function tokenFor(role: 'customer' | 'admin') {
  return signSession({ id: role === 'admin' ? 'admin-1' : 'user-1', email: `${role}@ladera.coffee`, name: role, role }, SECRET);
}

describe('api gateway', () => {
  it('enruta por prefijo al servicio correcto y conserva path y query', async () => {
    const { app, calls } = setup();
    const res = await app.request('/api/products?category=cafe');
    expect(res.status).toBe(200);
    expect(calls[0]!.url).toBe('http://catalog:3002/api/products?category=cafe');
    expect(calls[0]!.headers.get('x-request-id')).toBeTruthy();
    expect(res.headers.get('x-request-id')).toBe(calls[0]!.headers.get('x-request-id'));
  });

  it('propaga cookies de respuesta del upstream (múltiples Set-Cookie)', async () => {
    const { app } = setup(() => {
      const headers = new Headers({ 'content-type': 'application/json' });
      headers.append('set-cookie', 'ladera_session=abc; HttpOnly; Path=/');
      headers.append('set-cookie', 'ladera_cart=xyz; HttpOnly; Path=/');
      return new Response('{"ok":true}', { status: 200, headers });
    });
    const res = await app.request('/api/auth/login', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });
    expect(res.headers.getSetCookie()).toEqual([
      'ladera_session=abc; HttpOnly; Path=/',
      'ladera_cart=xyz; HttpOnly; Path=/',
    ]);
  });

  it('descarta cabeceras x-user-* falsificadas y las reemplaza por la identidad del token', async () => {
    const { app, calls } = setup();
    const token = await tokenFor('customer');
    await app.request('/api/cart', {
      headers: {
        cookie: `${SESSION_COOKIE}=${token}`,
        'x-user-id': 'admin-1',
        'x-user-role': 'admin',
        'x-user-email': 'fake@evil.test',
      },
    });
    expect(calls[0]!.headers.get('x-user-id')).toBe('user-1');
    expect(calls[0]!.headers.get('x-user-role')).toBe('customer');
    expect(calls[0]!.headers.get('x-user-email')).toBe('customer@ladera.coffee');
  });

  it('trata como anónima una cabecera falsificada sin token', async () => {
    const { app, calls } = setup();
    await app.request('/api/cart', { headers: { 'x-user-id': 'admin-1', 'x-user-role': 'admin' } });
    expect(calls[0]!.headers.get('x-user-id')).toBeNull();
    expect(calls[0]!.headers.get('x-user-role')).toBeNull();
  });

  it('exige sesión en pedidos y pagos', async () => {
    const { app, calls } = setup();
    expect((await app.request('/api/orders')).status).toBe(401);
    expect((await app.request('/api/payments/methods', { method: 'POST' })).status).toBe(401);
    expect(calls).toHaveLength(0);
    const token = await tokenFor('customer');
    const res = await app.request('/api/orders', { headers: { authorization: `Bearer ${token}` } });
    expect(res.status).toBe(200);
    expect(calls[0]!.headers.get('x-user-id')).toBe('user-1');
  });

  it('protege el backoffice: 401 sin sesión, 403 cliente, 200 admin', async () => {
    const { app, calls } = setup();
    expect((await app.request('/api/admin/orders')).status).toBe(401);
    const customer = await tokenFor('customer');
    expect((await app.request('/api/admin/orders', { headers: { cookie: `${SESSION_COOKIE}=${customer}` } })).status).toBe(403);
    expect((await app.request('/api/admin/products', { headers: { cookie: `${SESSION_COOKIE}=${customer}` } })).status).toBe(403);
    const admin = await tokenFor('admin');
    const ok = await app.request('/api/admin/orders', { headers: { cookie: `${SESSION_COOKIE}=${admin}` } });
    expect(ok.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('http://order:3004/api/admin/orders');
    expect(calls[0]!.headers.get('x-user-role')).toBe('admin');
  });

  it('no expone endpoints internos', async () => {
    const { app, calls } = setup();
    expect((await app.request('/api/internal/carts/user-1')).status).toBe(404);
    expect((await app.request('/api/internal/reservations', { method: 'POST' })).status).toBe(404);
    expect(calls).toHaveLength(0);
  });

  it('aplica rate limit más estricto en autenticación', async () => {
    let clock = 1_000_000;
    const { app, calls } = setup(undefined, { rateLimits: { authMax: 2, generalMax: 100 }, now: () => clock });
    const attempt = () =>
      app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.1' },
        body: JSON.stringify({ email: 'a@b.co', password: 'x' }),
      });
    expect((await attempt()).status).toBe(200);
    expect((await attempt()).status).toBe(200);
    const limited = await attempt();
    expect(limited.status).toBe(429);
    expect(((await limited.json()) as any).error.code).toBe('rate_limited');
    expect(limited.headers.get('retry-after')).toBeTruthy();
    expect(calls).toHaveLength(2);
    const otherIp = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.2' },
      body: '{}',
    });
    expect(otherIp.status).toBe(200);
    clock += 61_000;
    expect((await attempt()).status).toBe(200);
  });

  it('devuelve 503 JSON uniforme si el servicio está caído', async () => {
    const { app } = setup(async () => {
      throw new Error('ECONNREFUSED');
    });
    const res = await app.request('/api/products');
    expect(res.status).toBe(503);
    const body = (await res.json()) as any;
    expect(body.error.code).toBe('service_unavailable');
    expect(body.error.details.service).toBe('catalog');
    expect(body.requestId).toBeTruthy();
  });

  it('agrega el estado de todos los servicios en /health', async () => {
    const { app } = setup((req) => new Response(JSON.stringify({ status: 'ok' }), { status: req.url.includes('user') ? 200 : 500 }));
    const res = await app.request('/health');
    expect(res.status).toBe(503);
    const body = (await res.json()) as any;
    expect(body.status).toBe('degraded');
    expect(body.services.user).toBe('ok');
    expect(body.services.catalog).toBe('down');
  });

  it('responde 404 JSON para rutas desconocidas', async () => {
    const { app } = setup();
    const res = await app.request('/api/desconocido');
    expect(res.status).toBe(404);
    expect(((await res.json()) as any).error.code).toBe('not_found');
  });
});
