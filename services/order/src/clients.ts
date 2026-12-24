import { AppError, requestJson } from '@ladera/shared';

export interface CartLineItem {
  productId: string;
  qty: number;
}

export interface CartClient {
  getItems(userId: string): Promise<CartLineItem[]>;
  clear(userId: string): Promise<void>;
}

export function createHttpCartClient(baseUrl: string): CartClient {
  return {
    async getItems(userId: string): Promise<CartLineItem[]> {
      const res = await requestJson<{ items: CartLineItem[] }>(
        `${baseUrl}/api/internal/carts/${encodeURIComponent(userId)}`,
      );
      return res.items;
    },
    async clear(userId: string): Promise<void> {
      await requestJson(`${baseUrl}/api/internal/carts/${encodeURIComponent(userId)}`, { method: 'DELETE' });
    },
  };
}

export interface CatalogProduct {
  id: string;
  slug: string;
  name: string;
  priceCents: number;
  stock: number;
  active: boolean;
  imageUrl: string;
}

export interface CatalogClient {
  getProducts(ids: string[]): Promise<CatalogProduct[]>;
  reserve(orderId: string, items: CartLineItem[]): Promise<void>;
  release(orderId: string): Promise<void>;
}

export function createHttpCatalogClient(baseUrl: string): CatalogClient {
  return {
    async getProducts(ids: string[]): Promise<CatalogProduct[]> {
      const res = await requestJson<{ products: CatalogProduct[] }>(`${baseUrl}/api/internal/products/batch`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ids }),
      });
      return res.products;
    },
    async reserve(orderId: string, items: CartLineItem[]): Promise<void> {
      await requestJson(`${baseUrl}/api/internal/reservations`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ orderId, items }),
      });
    },
    async release(orderId: string): Promise<void> {
      await requestJson(`${baseUrl}/api/internal/reservations/${encodeURIComponent(orderId)}/release`, {
        method: 'POST',
      });
    },
  };
}

export function assertOrderId(value: string): string {
  if (!/^[0-9a-f-]{36}$/i.test(value)) {
    throw new AppError(400, 'invalid_order_id', 'Identificador de pedido inválido');
  }
  return value;
}
