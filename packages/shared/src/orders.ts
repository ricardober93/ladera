export const ORDER_STATUSES = [
  'pending_payment',
  'paid',
  'payment_failed',
  'processing',
  'shipped',
  'delivered',
  'cancelled',
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** Transiciones permitidas. Las que nacen de eventos de pago las aplica el consumidor de Order. */
export const ORDER_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  pending_payment: ['paid', 'payment_failed', 'cancelled'],
  paid: ['processing', 'cancelled'],
  payment_failed: [],
  processing: ['shipped'],
  shipped: ['delivered'],
  delivered: [],
  cancelled: [],
};

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_TRANSITIONS[from]?.includes(to) ?? false;
}

/** Transiciones que un administrador puede ejecutar desde el backoffice. */
export function adminTransitions(from: OrderStatus): OrderStatus[] {
  return ORDER_TRANSITIONS[from].filter((to) => to !== 'paid' && to !== 'payment_failed');
}

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  pending_payment: 'Procesando pago',
  paid: 'Pagado',
  payment_failed: 'Pago rechazado',
  processing: 'En preparación',
  shipped: 'En camino',
  delivered: 'Entregado',
  cancelled: 'Cancelado',
};

export function isOrderStatus(value: unknown): value is OrderStatus {
  return typeof value === 'string' && (ORDER_STATUSES as readonly string[]).includes(value);
}
