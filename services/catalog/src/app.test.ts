import { describe, expect, it } from 'vitest';
import { createCatalogApp } from './app.js';
import { CATEGORIES, PRODUCTS } from './seed.js';
import {
  stockState,
  type CatalogFilter,
  type CatalogRepo,
  type CategoryWithCount,
  type ProductRecord,
  type ProductView,
  type ReservationItem,
  type ReservationResult,
} from './types.js';

class MemoryCatalogRepo implements CatalogRepo {
  products = new Map<string, ProductRecord>(PRODUCTS.map((p) => [p.id, structuredClone(p)]));
  reservations = new Map<string, { items: ReservationItem[]; status: 'active' | 'released' }>();

  private view(record: ProductRecord): ProductView {
    const category = CATEGORIES.find((c) => c.id === record.categoryId)!;
    return {
      ...record,
      stockState: stockState(record.stock),
      category: { slug: category.slug, name: category.name },
    };
  }

  async listCategories(): Promise<CategoryWithCount[]> {
    return CATEGORIES.map((c) => ({
      ...c,
      productCount: [...this.products.values()].filter((p) => p.categoryId === c.id && p.active).length,
    }));
  }

  async listProducts(filter: CatalogFilter): Promise<ProductView[]> {
    const q = filter.q?.toLowerCase();
    return [...this.products.values()]
      .filter((p) => p.active)
      .filter((p) => !filter.category || p.categoryId === filter.category)
      .filter((p) => !filter.roast || p.roast === filter.roast)
      .filter((p) => !filter.origin || (p.origin ?? '').toLowerCase().includes(filter.origin!.toLowerCase()))
      .filter((p) => filter.featured === undefined || p.featured === filter.featured)
      .filter(
        (p) =>
          !q ||
          p.name.toLowerCase().includes(q) ||
          p.description.toLowerCase().includes(q) ||
          (p.origin ?? '').toLowerCase().includes(q) ||
          p.notes.some((note) => note.toLowerCase().includes(q)),
      )
      .map((p) => this.view(p));
  }

  async listAllProducts(): Promise<ProductView[]> {
    return [...this.products.values()].map((p) => this.view(p));
  }

  async getProductBySlug(slug: string): Promise<ProductView | null> {
    const product = [...this.products.values()].find((p) => p.slug === slug && p.active);
    return product ? this.view(product) : null;
  }

  async getProductsByIds(ids: string[]): Promise<ProductView[]> {
    return ids.map((id) => this.products.get(id)).filter(Boolean).map((p) => this.view(p!));
  }

  async reserve(orderId: string, items: ReservationItem[]): Promise<ReservationResult> {
    if (this.reservations.has(orderId)) return { ok: true };
    const aggregated = new Map<string, number>();
    for (const item of items) aggregated.set(item.productId, (aggregated.get(item.productId) ?? 0) + item.qty);
    for (const [productId, qty] of aggregated) {
      const product = this.products.get(productId);
      if (!product || !product.active || product.stock < qty) {
        return { ok: false, productId, available: product?.active ? product.stock : 0 };
      }
    }
    for (const [productId, qty] of aggregated) {
      this.products.get(productId)!.stock -= qty;
    }
    this.reservations.set(orderId, {
      items: [...aggregated].map(([productId, qty]) => ({ productId, qty })),
      status: 'active',
    });
    return { ok: true };
  }

  async release(orderId: string): Promise<void> {
    const reservation = this.reservations.get(orderId);
    if (!reservation || reservation.status === 'released') return;
    for (const item of reservation.items) {
      this.products.get(item.productId)!.stock += item.qty;
    }
    reservation.status = 'released';
  }

  async updateProduct(
    id: string,
    patch: { stock?: number; priceCents?: number; active?: boolean },
  ): Promise<ProductView | null> {
    const product = this.products.get(id);
    if (!product) return null;
    Object.assign(product, patch);
    return this.view(product);
  }
}

function setup() {
  const repo = new MemoryCatalogRepo();
  const app = createCatalogApp({ repo });
  return { app, repo };
}

const adminHeaders = { 'content-type': 'application/json', 'x-user-id': 'u-admin', 'x-user-role': 'admin' };

describe('catalog service', () => {
  it('siembra 16 productos, 3 categorías y un agotado', async () => {
    const { app } = setup();
    const products = (await (await app.request('/api/products')).json()) as any;
    expect(products.products).toHaveLength(16);
    expect(products.products.filter((p: any) => p.stockState === 'agotado')).toHaveLength(1);
    const categories = (await (await app.request('/api/categories')).json()) as any;
    expect(categories.categories).toHaveLength(3);
    expect(categories.categories.find((c: any) => c.slug === 'cafe').productCount).toBe(6);
  });

  it('filtra por categoría y busca por notas', async () => {
    const { app } = setup();
    const cafe = (await (await app.request('/api/products?category=cafe')).json()) as any;
    expect(cafe.products).toHaveLength(6);
    const chocolate = (await (await app.request('/api/products?q=chocolate')).json()) as any;
    expect(chocolate.products.map((p: any) => p.id)).toEqual(expect.arrayContaining(['casa-blend', 'el-roble', 'chocolate-de-origen']));
  });

  it('expone detalle y 404 para slug inexistente', async () => {
    const { app } = setup();
    const detail = await app.request('/api/products/el-roble');
    expect(detail.status).toBe(200);
    expect(((await detail.json()) as any).product.origin).toBe('Nariño');
    expect((await app.request('/api/products/no-existe')).status).toBe(404);
  });

  it('consulta productos por lotes', async () => {
    const { app } = setup();
    const res = await app.request('/api/internal/products/batch', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ids: ['casa-blend', 'no-existe'] }),
    });
    const body = (await res.json()) as any;
    expect(body.products).toHaveLength(1);
    expect(body.products[0].priceCents).toBe(3_800_000);
  });

  it('reserva stock de forma atómica e idempotente', async () => {
    const { app, repo } = setup();
    const orderId = crypto.randomUUID();
    const before = repo.products.get('finca-la-esperanza')!.stock;
    const req = () =>
      app.request('/api/internal/reservations', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ orderId, items: [{ productId: 'finca-la-esperanza', qty: 2 }] }),
      });
    expect((await req()).status).toBe(200);
    expect((await req()).status).toBe(200);
    expect(repo.products.get('finca-la-esperanza')!.stock).toBe(before - 2);
  });

  it('rechaza reserva sin stock y no descuenta otros productos', async () => {
    const { app, repo } = setup();
    const before = repo.products.get('casa-blend')!.stock;
    const res = await app.request('/api/internal/reservations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        orderId: crypto.randomUUID(),
        items: [
          { productId: 'casa-blend', qty: 1 },
          { productId: 'pava-cuello-de-cisne', qty: 1 },
        ],
      }),
    });
    expect(res.status).toBe(409);
    expect(((await res.json()) as any).error.code).toBe('insufficient_stock');
    expect(repo.products.get('casa-blend')!.stock).toBe(before);
  });

  it('libera stock una sola vez', async () => {
    const { app, repo } = setup();
    const orderId = crypto.randomUUID();
    const before = repo.products.get('casa-blend')!.stock;
    await app.request('/api/internal/reservations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ orderId, items: [{ productId: 'casa-blend', qty: 3 }] }),
    });
    expect(repo.products.get('casa-blend')!.stock).toBe(before - 3);
    await app.request(`/api/internal/reservations/${orderId}/release`, { method: 'POST' });
    await app.request(`/api/internal/reservations/${orderId}/release`, { method: 'POST' });
    expect(repo.products.get('casa-blend')!.stock).toBe(before);
  });

  it('protege la administración y actualiza inventario', async () => {
    const { app } = setup();
    const forbidden = await app.request('/api/admin/products', { headers: { 'x-user-id': 'u1', 'x-user-role': 'customer' } });
    expect(forbidden.status).toBe(403);
    const anonymous = await app.request('/api/admin/products');
    expect(anonymous.status).toBe(401);

    const list = await app.request('/api/admin/products', { headers: adminHeaders });
    expect(list.status).toBe(200);
    expect(((await list.json()) as any).products).toHaveLength(16);

    const patch = await app.request('/api/admin/products/casa-blend', {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ stock: 20, priceCents: 4_000_000 }),
    });
    expect(patch.status).toBe(200);
    expect(((await patch.json()) as any).product.stock).toBe(20);

    const invalid = await app.request('/api/admin/products/casa-blend', {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ stock: -1 }),
    });
    expect(invalid.status).toBe(422);

    const deactivate = await app.request('/api/admin/products/bruselas', {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ active: false }),
    });
    expect(deactivate.status).toBe(200);
    expect((await app.request('/api/products/bruselas')).status).toBe(404);
    const adminList = (await (await app.request('/api/admin/products', { headers: adminHeaders })).json()) as any;
    expect(adminList.products.find((p: any) => p.id === 'bruselas').active).toBe(false);
  });
});
