import { AppError } from '@ladera/shared';

export interface BatchProduct {
  id: string;
  slug: string;
  name: string;
  priceCents: number;
  stock: number;
  stockState: 'agotado' | 'ultimas_unidades' | 'disponible';
  active: boolean;
  imageUrl: string;
}

export interface CatalogClient {
  getProducts(ids: string[]): Promise<BatchProduct[]>;
}

export function createHttpCatalogClient(baseUrl: string, fetchImpl: typeof fetch = fetch): CatalogClient {
  return {
    async getProducts(ids: string[]): Promise<BatchProduct[]> {
      if (ids.length === 0) return [];
      let res: Response;
      try {
        res = await fetchImpl(`${baseUrl}/api/internal/products/batch`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ids }),
          signal: AbortSignal.timeout(3000),
        });
      } catch {
        throw new AppError(503, 'upstream_unavailable', 'El catálogo no está disponible en este momento');
      }
      if (!res.ok) {
        throw new AppError(502, 'upstream_error', 'Error al consultar el catálogo');
      }
      const body = (await res.json()) as { products: BatchProduct[] };
      return body.products;
    },
  };
}
