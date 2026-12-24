import type { OrderCreatedEvent, OrderStatus, OrderStatusChangedEvent } from '@ladera/shared';

export class DuplicateOrderError extends Error {
  constructor() {
    super('duplicate_order');
    this.name = 'DuplicateOrderError';
  }
}

export interface OrderRecord {
  id: string;
  userId: string;
  status: OrderStatus;
  customerName: string;
  customerEmail: string;
  customerPhone: string | null;
  shippingAddress: string;
  shippingCity: string;
  shippingNotes: string | null;
  subtotalCents: number;
  shippingCents: number;
  totalCents: number;
  currency: 'COP';
  idempotencyKey: string;
  createdAt: string;
  updatedAt: string;
}

export interface OrderItemRecord {
  productId: string;
  slug: string;
  name: string;
  qty: number;
  unitPriceCents: number;
  lineTotalCents: number;
  imageUrl: string | null;
}

export interface StatusHistoryRecord {
  status: OrderStatus;
  note: string | null;
  createdAt: string;
}

export interface OrderWithDetails {
  order: OrderRecord;
  items: OrderItemRecord[];
  history: StatusHistoryRecord[];
}

export type ApplyPaymentResult = 'applied' | 'already_processed' | 'ignored';

export type ChangeStatusResult =
  | { ok: true }
  | { ok: false; code: 'not_found' }
  | { ok: false; code: 'invalid_transition'; current: OrderStatus };

export interface OrderRepository {
  findByIdempotencyKey(userId: string, key: string): Promise<OrderWithDetails | null>;
  getById(id: string): Promise<OrderWithDetails | null>;
  listByUser(userId: string): Promise<OrderWithDetails[]>;
  listAll(status?: OrderStatus): Promise<OrderWithDetails[]>;
  createOrder(input: {
    order: OrderRecord;
    items: OrderItemRecord[];
    note: string;
    event: OrderCreatedEvent;
  }): Promise<OrderWithDetails>;
  isEventProcessed(eventId: string): Promise<boolean>;
  applyPaymentResult(input: {
    eventId: string;
    orderId: string;
    newStatus: 'paid' | 'payment_failed';
    note: string;
  }): Promise<ApplyPaymentResult>;
  changeStatus(input: { orderId: string; to: OrderStatus; note: string }): Promise<ChangeStatusResult>;
}

export interface OrderDTO {
  id: string;
  userId: string;
  status: OrderStatus;
  customer: { name: string; email: string; phone: string | null };
  shipping: { address: string; city: string; notes: string | null };
  subtotalCents: number;
  shippingCents: number;
  totalCents: number;
  currency: 'COP';
  items: OrderItemRecord[];
  history: StatusHistoryRecord[];
  createdAt: string;
  updatedAt: string;
}

export function toOrderDTO(details: OrderWithDetails): OrderDTO {
  const { order, items, history } = details;
  return {
    id: order.id,
    userId: order.userId,
    status: order.status,
    customer: { name: order.customerName, email: order.customerEmail, phone: order.customerPhone },
    shipping: { address: order.shippingAddress, city: order.shippingCity, notes: order.shippingNotes },
    subtotalCents: order.subtotalCents,
    shippingCents: order.shippingCents,
    totalCents: order.totalCents,
    currency: order.currency,
    items,
    history,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

export type StatusChangedEventBuilder = (
  order: OrderRecord,
  items: Pick<OrderItemRecord, 'name' | 'qty'>[],
  from: OrderStatus,
  to: OrderStatus,
) => OrderStatusChangedEvent;
