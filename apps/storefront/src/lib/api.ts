import type { Category, Order, Product, User } from './types';

const GATEWAY_URL = process.env.GATEWAY_URL ?? 'http://localhost:8080';

export interface ApiFailure {
  ok: false;
  status: number;
  code: string;
  message: string;
}

export type ApiResult<T> = { ok: true; data: T } | ApiFailure;

export async function gatewayFetch<T>(
  path: string,
  opts: { cookie?: string; method?: string; body?: unknown } = {},
): Promise<ApiResult<T>> {
  const headers: Record<string, string> = {};
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  try {
    const res = await fetch(`${GATEWAY_URL}${path}`, {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(6000),
    });
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      // sin cuerpo JSON
    }
    if (!res.ok) {
      const error = (data as { error?: { code?: string; message?: string } } | null)?.error;
      return {
        ok: false,
        status: res.status,
        code: error?.code ?? 'error',
        message: error?.message ?? 'Ocurrió un error inesperado',
      };
    }
    return { ok: true, data: data as T };
  } catch {
    return {
      ok: false,
      status: 503,
      code: 'gateway_unavailable',
      message: 'No pudimos conectar con la tienda. Intenta de nuevo en un momento.',
    };
  }
}

export async function getMe(cookie: string): Promise<User | null> {
  if (!cookie) return null;
  const res = await gatewayFetch<{ user: User }>('/api/auth/me', { cookie });
  return res.ok ? res.data.user : null;
}

export async function getProducts(query = ''): Promise<Product[]> {
  const res = await gatewayFetch<{ products: Product[] }>(`/api/products${query}`);
  return res.ok ? res.data.products : [];
}

export async function getFeatured(): Promise<Product[]> {
  return getProducts('?featured=true');
}

export async function getCategories(): Promise<Category[]> {
  const res = await gatewayFetch<{ categories: Category[] }>('/api/categories');
  return res.ok ? res.data.categories : [];
}

export async function getProduct(slug: string): Promise<Product | null> {
  const res = await gatewayFetch<{ product: Product }>(`/api/products/${encodeURIComponent(slug)}`);
  return res.ok ? res.data.product : null;
}

export async function getOrder(id: string, cookie: string): Promise<Order | null> {
  const res = await gatewayFetch<{ order: Order }>(`/api/orders/${encodeURIComponent(id)}`, { cookie });
  return res.ok ? res.data.order : null;
}
