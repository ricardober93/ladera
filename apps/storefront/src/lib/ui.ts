import type { OrderStatus, StockState } from './types';

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  pending_payment: 'Procesando pago',
  paid: 'Pagado',
  payment_failed: 'Pago rechazado',
  processing: 'En preparación',
  shipped: 'En camino',
  delivered: 'Entregado',
  cancelled: 'Cancelado',
};

const ADMIN_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  pending_payment: ['cancelled'],
  paid: ['processing', 'cancelled'],
  payment_failed: [],
  processing: ['shipped'],
  shipped: ['delivered'],
  delivered: [],
  cancelled: [],
};

export const ORDER_STEPS: OrderStatus[] = ['paid', 'processing', 'shipped', 'delivered'];

export function adminTransitions(from: OrderStatus): OrderStatus[] {
  return ADMIN_TRANSITIONS[from] ?? [];
}

export function statusLabel(status: OrderStatus): string {
  return ORDER_STATUS_LABELS[status] ?? status;
}

export function formatCop(cents: number): string {
  const pesos = Math.round(cents / 100);
  const sign = pesos < 0 ? '-' : '';
  const formatted = Math.abs(pesos)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}$ ${formatted}`;
}

export function shippingFor(subtotalCents: number): number {
  return subtotalCents >= 120_000 * 100 ? 0 : 12_000 * 100;
}

export function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('es-CO', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function shortId(id: string): string {
  return id.slice(0, 8).toUpperCase();
}

export function stockBadge(state: StockState): string | null {
  if (state === 'agotado') return 'Agotado';
  if (state === 'ultimas_unidades') return 'Últimas unidades';
  return null;
}

export function stockHint(stock: number, state: StockState): string {
  if (state === 'agotado') return 'Agotado por ahora. Vuelve pronto.';
  if (state === 'ultimas_unidades') return `Quedan ${stock} unidades`;
  return 'Disponible para envío inmediato';
}

export function isValidNextPath(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//');
}

export function luhnCheck(input: string): boolean {
  const digits = input.replace(/[\s-]/g, '');
  if (!/^\d{12,19}$/.test(digits)) return false;
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let digit = Number(digits[i]);
    if (double) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    double = !double;
  }
  return sum % 10 === 0;
}
