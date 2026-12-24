export type StockState = 'agotado' | 'ultimas_unidades' | 'disponible';

export interface Category {
  id: string;
  slug: string;
  name: string;
  description: string;
  sortOrder: number;
}

export interface CategoryWithCount extends Category {
  productCount: number;
}

export interface ProductRecord {
  id: string;
  slug: string;
  name: string;
  categoryId: string;
  description: string;
  origin: string | null;
  process: string | null;
  altitudeM: number | null;
  roast: string | null;
  notes: string[];
  priceCents: number;
  stock: number;
  imageUrl: string;
  featured: boolean;
  active: boolean;
  grindOptions: string[];
}

export interface ProductView extends ProductRecord {
  stockState: StockState;
  category: { slug: string; name: string };
}

export interface CatalogFilter {
  category?: string;
  q?: string;
  roast?: string;
  origin?: string;
  featured?: boolean;
}

export interface ReservationItem {
  productId: string;
  qty: number;
}

export type ReservationResult =
  | { ok: true }
  | { ok: false; productId: string; available: number };

export interface CatalogRepo {
  listCategories(): Promise<CategoryWithCount[]>;
  listProducts(filter: CatalogFilter): Promise<ProductView[]>;
  listAllProducts(): Promise<ProductView[]>;
  getProductBySlug(slug: string): Promise<ProductView | null>;
  getProductsByIds(ids: string[]): Promise<ProductView[]>;
  reserve(orderId: string, items: ReservationItem[]): Promise<ReservationResult>;
  release(orderId: string): Promise<void>;
  updateProduct(
    id: string,
    patch: { stock?: number; priceCents?: number; active?: boolean },
  ): Promise<ProductView | null>;
}

export function stockState(stock: number): StockState {
  if (stock <= 0) return 'agotado';
  if (stock <= 5) return 'ultimas_unidades';
  return 'disponible';
}
