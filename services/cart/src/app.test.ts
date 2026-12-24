import { describe, expect, it } from 'vitest';
import { createCartApp } from './app.js';
import type { BatchProduct, CatalogClient } from './catalogClient.js';
import type { CartStore } from './store.js';

class MemoryCartStore implements CartStore {
  data = new Map<string, Map<string, number>>();
  ttls = new Map<string, number>();

  async getAll(key: string): Promise<Record<string, number>> {
    return Object.fromEntries(this.data.get(key) ?? new Map());
  }
  async setQty(key: string, productId: string, qty: number): Promise<void> {
    if (!this.data.has(key)) this.data.set(key, new Map());
    this.data.get(key)!.set(productId, qty);
  }
  async remove(key: string, productId: string): Promise<void> {
    this.data.get(key)?.delete(productId);
  }
  async clear(key: string): Promise<void> {
    this.data.delete(key);
  }
  async merge(sourceKey: string, targetKey: string): Promise<void> {
    const source = this.data.get(sourceKey);
    if (!source) return;
    if (!this.data.has(targetKey)) this.data.set(targetKey, new Map());
    const target = this.data.get(targetKey)!;
    for (const [productId, qty] of source) {
      target.set(productId, (target.get(productId) ?? 0) + qty);
    }
    this.data.delete(sourceKey);
  }
  async expire(key: string, seconds: number): Promise<void> {
    this.ttls.set(key, seconds);
  }
}

const PRODUCTS: BatchProduct[] = [
  { id: 'casa-blend', slug: 'casa-blend', name: 'Casa Blend', priceCents: 3_800_000, stock: 10, stockState: 'disponible', active: true, imageUrl: '/images/casa-blend.jpg' },
  { id: 'microlote-geisha', slug: 'microlote-geisha', name: 'Microlote Geisha', priceCents: 9_500_000, stock: 4, stockState: 'ultimas_unidades', active: true, imageUrl: '/images/microlote-geisha.jpg' },
  { id: 'pava-cuello-de-cisne', slug: 'pava-cuello-de-cisne', name: 'Pava cuello de cisne', priceCents: 13_500_000, stock: 0, stockState: 'agotado', active: true, imageUrl: '/images/pava-cuello-de-cisne.jpg' },
  { id: 'bruselas', slug: 'bruselas', name: 'Bruselas', priceCents: 4_600_000, stock: 5, stockState: 'ultimas_unidades', active: true, imageUrl: '/images/bruselas.jpg' },
];

const catalog: CatalogClient = {
  async getProducts(ids: string[]) {
    return PRODUCTS.filter((p) => ids.includes(p.id));
  },
};

function setup() {
  const store = new MemoryCartStore();
  const app = createCartApp({ store, catalog });
  return { app, store };
}

const json = (method: string, body: unknown, headers: Record<string, string> = {}) => ({
  method,
  headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify(body),
});

describe('cart service', () => {
  it('crea carrito anónimo con cookie y TTL de 30 días', async () => {
    const { app, store } = setup();
    const res = await app.request('/api/cart/items', json('POST', { productId: 'casa-blend', qty: 2 }));
    expect(res.status).toBe(201);
    const cookie = res.headers.get('set-cookie')!;
    expect(cookie).toContain('ladera_cart=');
    const cartId = cookie.split(';')[0]!.split('=')[1]!;
    expect(store.ttls.get(`cart:anon:${cartId}`)).toBe(60 * 60 * 24 * 30);
    const body = (await res.json()) as any;
    expect(body.items).toHaveLength(1);
    expect(body.subtotalCents).toBe(7_600_000);
    expect(body.itemCount).toBe(2);
  });

  it('reutiliza el carrito anónimo de la cookie', async () => {
    const { app } = setup();
    const first = await app.request('/api/cart/items', json('POST', { productId: 'casa-blend', qty: 1 }));
    const cookie = first.headers.get('set-cookie')!.split(';')[0]!;
    const second = await app.request('/api/cart/items', json('POST', { productId: 'bruselas', qty: 1 }, { cookie }));
    expect(second.status).toBe(201);
    const body = (await second.json()) as any;
    expect(body.items).toHaveLength(2);
    expect(body.itemCount).toBe(2);
  });

  it('rechaza producto agotado y cantidad mayor al stock', async () => {
    const { app } = setup();
    const out = await app.request('/api/cart/items', json('POST', { productId: 'pava-cuello-de-cisne', qty: 1 }));
    expect(out.status).toBe(409);
    expect(((await out.json()) as any).error.code).toBe('out_of_stock');
    const exceed = await app.request('/api/cart/items', json('POST', { productId: 'microlote-geisha', qty: 5 }));
    expect(exceed.status).toBe(409);
    expect(((await exceed.json()) as any).error.details.available).toBe(4);
  });

  it('actualiza cantidad, elimina con cero y vacía el carrito', async () => {
    const { app } = setup();
    const headers = { 'x-user-id': 'user-1' };
    await app.request('/api/cart/items', json('POST', { productId: 'casa-blend', qty: 1 }, headers));
    const updated = await app.request('/api/cart/items/casa-blend', json('PATCH', { qty: 3 }, headers));
    expect(((await updated.json()) as any).items[0].qty).toBe(3);
    const removed = await app.request('/api/cart/items/casa-blend', json('PATCH', { qty: 0 }, headers));
    expect(((await removed.json()) as any).items).toHaveLength(0);
    await app.request('/api/cart/items', json('POST', { productId: 'casa-blend', qty: 1 }, headers));
    const cleared = await app.request('/api/cart', { method: 'DELETE', headers });
    expect(((await cleared.json()) as any).items).toHaveLength(0);
  });

  it('fusiona carrito anónimo con el del usuario al iniciar sesión', async () => {
    const { app } = setup();
    const anon = await app.request('/api/cart/items', json('POST', { productId: 'casa-blend', qty: 2 }));
    const anonCookie = anon.headers.get('set-cookie')!.split(';')[0]!;
    const userHeaders = { 'x-user-id': 'user-1' };
    await app.request('/api/cart/items', json('POST', { productId: 'casa-blend', qty: 1 }, userHeaders));
    const merged = await app.request('/api/cart/merge', {
      method: 'POST',
      headers: { ...userHeaders, cookie: anonCookie },
    });
    expect(merged.status).toBe(200);
    const body = (await merged.json()) as any;
    expect(body.items).toHaveLength(1);
    expect(body.items[0].qty).toBe(3);
    expect(merged.headers.get('set-cookie')).toContain('Max-Age=0');

    const again = await app.request('/api/cart/merge', { method: 'POST', headers: userHeaders });
    expect(again.status).toBe(200);
    expect(((await again.json()) as any).items[0].qty).toBe(3);
  });

  it('comparte el carrito del usuario entre dispositivos', async () => {
    const { app } = setup();
    const headers = { 'x-user-id': 'user-9' };
    await app.request('/api/cart/items', json('POST', { productId: 'casa-blend', qty: 2 }, headers));
    const fromOtherDevice = await app.request('/api/cart', { headers: { 'x-user-id': 'user-9', cookie: 'ladera_cart=otro' } });
    expect(((await fromOtherDevice.json()) as any).items[0].qty).toBe(2);
  });

  it('hidrata con precio actual y marca líneas no disponibles', async () => {
    const { app, store } = setup();
    await store.setQty('cart:user:u1', 'casa-blend', 2);
    await store.setQty('cart:user:u1', 'pava-cuello-de-cisne', 1);
    const res = await app.request('/api/cart', { headers: { 'x-user-id': 'u1' } });
    const body = (await res.json()) as any;
    expect(body.hasUnavailable).toBe(true);
    const pava = body.items.find((i: any) => i.productId === 'pava-cuello-de-cisne');
    expect(pava.available).toBe(false);
    expect(pava.reason).toBe('agotado');
    expect(body.subtotalCents).toBe(7_600_000);
  });

  it('expone endpoints internos de lectura y vaciado', async () => {
    const { app } = setup();
    await app.request('/api/cart/items', json('POST', { productId: 'casa-blend', qty: 2 }, { 'x-user-id': 'u7' }));
    const read = await app.request('/api/internal/carts/u7');
    expect(((await read.json()) as any).items).toEqual([{ productId: 'casa-blend', qty: 2 }]);
    const cleared = await app.request('/api/internal/carts/u7', { method: 'DELETE' });
    expect(cleared.status).toBe(200);
    const after = await app.request('/api/internal/carts/u7');
    expect(((await after.json()) as any).items).toEqual([]);
  });
});
