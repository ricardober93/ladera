export type StockState = 'agotado' | 'ultimas_unidades' | 'disponible';

export interface Product {
  id: string;
  slug: string;
  name: string;
  categoryId: string;
  category: { slug: string; name: string };
  description: string;
  origin: string | null;
  process: string | null;
  altitudeM: number | null;
  roast: string | null;
  notes: string[];
  priceCents: number;
  stock: number;
  stockState: StockState;
  imageUrl: string;
  featured: boolean;
  active: boolean;
  grindOptions: string[];
}

export interface Category {
  id: string;
  slug: string;
  name: string;
  description: string;
  sortOrder: number;
  productCount: number;
}

export interface CartLine {
  productId: string;
  slug: string;
  name: string;
  imageUrl: string;
  unitPriceCents: number;
  qty: number;
  lineTotalCents: number;
  stock: number;
  available: boolean;
  reason: 'agotado' | 'stock_insuficiente' | 'inactivo' | 'no_encontrado' | null;
}

export interface CartResponse {
  items: CartLine[];
  itemCount: number;
  subtotalCents: number;
  currency: 'COP';
  hasUnavailable: boolean;
}

export type Role = 'customer' | 'admin';

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  phone: string | null;
  address: string | null;
  createdAt?: string;
}

export type OrderStatus =
  | 'pending_payment'
  | 'paid'
  | 'payment_failed'
  | 'processing'
  | 'shipped'
  | 'delivered'
  | 'cancelled';

export interface OrderItem {
  productId: string;
  slug: string;
  name: string;
  qty: number;
  unitPriceCents: number;
  lineTotalCents: number;
  imageUrl: string | null;
}

export interface OrderHistoryEntry {
  status: OrderStatus;
  note: string | null;
  createdAt: string;
}

export interface Order {
  id: string;
  userId: string;
  status: OrderStatus;
  customer: { name: string; email: string; phone: string | null };
  shipping: { address: string; city: string; notes: string | null };
  subtotalCents: number;
  shippingCents: number;
  totalCents: number;
  currency: 'COP';
  items: OrderItem[];
  history: OrderHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}
