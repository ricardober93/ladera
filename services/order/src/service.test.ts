import { describe, expect, it } from 'vitest';
import {
  AppError,
  cop,
  makeEvent,
  type Logger,
  type OrderStatus,
  type OrderStatusChangedEvent,
  type PaymentFailedEvent,
  type PaymentSucceededEvent,
} from '@ladera/shared';
import { createOrderApp } from './app.js';
import type { CartClient, CartLineItem, CatalogClient, CatalogProduct } from './clients.js';
import { createOrderService } from './service.js';
import {
  DuplicateOrderError,
  toOrderDTO,
  type ApplyPaymentResult,
  type ChangeStatusResult,
  type OrderItemRecord,
  type OrderRecord,
  type OrderRepository,
  type OrderWithDetails,
  type StatusHistoryRecord,
} from './types.js';

class MemoryOrderRepo implements OrderRepository {
  orders = new Map<string, OrderRecord>();
  items = new Map<string, OrderItemRecord[]>();
  history = new Map<string, StatusHistoryRecord[]>();
  processed = new Set<string>();
  outbox: Array<{ eventId: string; type: string }> = [];

  async findByIdempotencyKey(userId: string, key: string): Promise<OrderWithDetails | null> {
    for (const order of this.orders.values()) {
      if (order.userId === userId && order.idempotencyKey === key) return this.details(order.id);
    }
    return null;
  }
  async getById(id: string): Promise<OrderWithDetails | null> {
    return this.details(id);
  }
  private details(id: string): OrderWithDetails | null {
    const order = this.orders.get(id);
    if (!order) return null;
    return {
      order: { ...order },
      items: [...(this.items.get(id) ?? [])],
      history: [...(this.history.get(id) ?? [])],
    };
  }
  async listByUser(userId: string): Promise<OrderWithDetails[]> {
    return [...this.orders.values()].filter((o) => o.userId === userId).map((o) => this.details(o.id)!);
  }
  async listAll(status?: OrderStatus): Promise<OrderWithDetails[]> {
    return [...this.orders.values()].filter((o) => !status || o.status === status).map((o) => this.details(o.id)!);
  }
  async isEventProcessed(eventId: string): Promise<boolean> {
    return this.processed.has(eventId);
  }
  async createOrder(input: {
    order: OrderRecord;
    items: OrderItemRecord[];
    note: string;
    event: { eventId: string; type: string };
  }): Promise<OrderWithDetails> {
    if (await this.findByIdempotencyKey(input.order.userId, input.order.idempotencyKey)) {
      throw new DuplicateOrderError();
    }
    this.orders.set(input.order.id, { ...input.order });
    this.items.set(input.order.id, [...input.items]);
    this.history.set(input.order.id, [
      { status: input.order.status, note: input.note, createdAt: input.order.createdAt },
    ]);
    this.outbox.push({ eventId: input.event.eventId, type: input.event.type });
    return this.details(input.order.id)!;
  }
  async applyPaymentResult(input: {
    eventId: string;
    orderId: string;
    newStatus: 'paid' | 'payment_failed';
    note: string;
  }): Promise<ApplyPaymentResult> {
    if (this.processed.has(input.eventId)) return 'already_processed';
    this.processed.add(input.eventId);
    const order = this.orders.get(input.orderId);
    if (!order || order.status !== 'pending_payment') return 'ignored';
    order.status = input.newStatus;
    order.updatedAt = new Date().toISOString();
    this.history.get(order.id)!.push({ status: input.newStatus, note: input.note, createdAt: order.updatedAt });
    return 'applied';
  }
  async changeStatus(input: { orderId: string; to: OrderStatus; note: string }): Promise<ChangeStatusResult> {
    const order = this.orders.get(input.orderId);
    if (!order) return { ok: false, code: 'not_found' };
    const from = order.status;
    const allowed: Record<OrderStatus, OrderStatus[]> = {
      pending_payment: ['paid', 'payment_failed', 'cancelled'],
      paid: ['processing', 'cancelled'],
      payment_failed: [],
      processing: ['shipped'],
      shipped: ['delivered'],
      delivered: [],
      cancelled: [],
    };
    if (!allowed[from].includes(input.to) || input.to === 'paid' || input.to === 'payment_failed') {
      return { ok: false, code: 'invalid_transition', current: from };
    }
    order.status = input.to;
    order.updatedAt = new Date().toISOString();
    this.history.get(order.id)!.push({ status: input.to, note: input.note, createdAt: order.updatedAt });
    const event: OrderStatusChangedEvent = makeEvent<OrderStatusChangedEvent>({
      type: 'order.status_changed',
      orderId: order.id,
      customerName: order.customerName,
      customerEmail: order.customerEmail,
      previousStatus: from,
      newStatus: input.to,
      totalCents: order.totalCents,
      lines: (this.items.get(order.id) ?? []).map((i) => ({ name: i.name, qty: i.qty })),
    });
    this.outbox.push({ eventId: event.eventId, type: event.type });
    return { ok: true };
  }
}

const logger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
} as unknown as Logger;

function setup() {
  const repo = new MemoryOrderRepo();
  const carts = new Map<string, CartLineItem[]>();
  const clearedCarts: string[] = [];
  const cart: CartClient = {
    async getItems(userId) {
      return [...(carts.get(userId) ?? [])];
    },
    async clear(userId) {
      clearedCarts.push(userId);
      carts.set(userId, []);
    },
  };

  const products = new Map<string, CatalogProduct>([
    ['casa-blend', { id: 'casa-blend', slug: 'casa-blend', name: 'Casa Blend', priceCents: cop(38_000), stock: 10, active: true, imageUrl: '/images/casa-blend.jpg' }],
    ['finca-la-esperanza', { id: 'finca-la-esperanza', slug: 'finca-la-esperanza', name: 'Finca La Esperanza', priceCents: cop(42_000), stock: 10, active: true, imageUrl: '/images/finca-la-esperanza.jpg' }],
    ['microlote-geisha', { id: 'microlote-geisha', slug: 'microlote-geisha', name: 'Microlote Geisha', priceCents: cop(95_000), stock: 2, active: true, imageUrl: '/images/microlote-geisha.jpg' }],
  ]);
  const reservations = new Map<string, { items: CartLineItem[]; status: 'active' | 'released' }>();
  const catalog: CatalogClient = {
    async getProducts(ids) {
      return ids.map((id) => products.get(id)).filter(Boolean) as CatalogProduct[];
    },
    async reserve(orderId, items) {
      if (reservations.has(orderId)) return;
      for (const item of items) {
        const product = products.get(item.productId);
        if (!product || product.stock < item.qty) {
          throw new AppError(409, 'insufficient_stock', 'Sin stock', { productId: item.productId });
        }
      }
      for (const item of items) products.get(item.productId)!.stock -= item.qty;
      reservations.set(orderId, { items: items.map((i) => ({ ...i })), status: 'active' });
    },
    async release(orderId) {
      const reservation = reservations.get(orderId);
      if (!reservation || reservation.status === 'released') return;
      for (const item of reservation.items) products.get(item.productId)!.stock += item.qty;
      reservation.status = 'released';
    },
  };

  const kicks: number[] = [];
  const outbox = { kick: () => kicks.push(Date.now()) };
  const service = createOrderService({ repo, cart, catalog, outbox, logger });
  const app = createOrderApp({ repo, service });
  return { repo, carts, clearedCarts, products, reservations, service, app, kicks };
}

const customerHeaders = { 'content-type': 'application/json', 'x-user-id': 'user-1', 'x-user-role': 'customer' };
const adminHeaders = { 'content-type': 'application/json', 'x-user-id': 'admin-1', 'x-user-role': 'admin' };

function orderBody(idempotencyKey = 'idem-0001') {
  return {
    contact: { name: 'Cliente Demo', email: 'cliente@ladera.coffee', phone: '3001234567' },
    shipping: { address: 'Cra 10 # 20-30', city: 'Medellín', notes: 'Dejar en portería' },
    paymentMethodToken: 'pm_test_visa',
    idempotencyKey,
  };
}

const post = (body: unknown, headers: Record<string, string> = customerHeaders) => ({
  method: 'POST',
  headers,
  body: JSON.stringify(body),
});

describe('order service', () => {
  it('crea el pedido con snapshot, envío y evento outbox', async () => {
    const { app, carts, products, repo, kicks } = setup();
    carts.set('user-1', [{ productId: 'casa-blend', qty: 2 }]);
    const res = await app.request('/api/orders', post(orderBody()));
    expect(res.status).toBe(201);
    const body = (await res.json()) as any;
    expect(body.order.status).toBe('pending_payment');
    expect(body.order.subtotalCents).toBe(cop(76_000));
    expect(body.order.shippingCents).toBe(cop(12_000));
    expect(body.order.totalCents).toBe(cop(88_000));
    expect(body.order.items[0]).toMatchObject({ productId: 'casa-blend', qty: 2, unitPriceCents: cop(38_000) });
    expect(products.get('casa-blend')!.stock).toBe(8);
    expect(repo.outbox[0]!.type).toBe('order.created');
    expect(kicks.length).toBe(1);
  });

  it('aplica envío gratis desde $120.000', async () => {
    const { app, carts } = setup();
    carts.set('user-1', [{ productId: 'microlote-geisha', qty: 2 }]);
    const res = await app.request('/api/orders', post(orderBody()));
    const body = (await res.json()) as any;
    expect(body.order.subtotalCents).toBe(cop(190_000));
    expect(body.order.shippingCents).toBe(0);
    expect(body.order.totalCents).toBe(cop(190_000));
  });

  it('rechaza carrito vacío', async () => {
    const { app } = setup();
    const res = await app.request('/api/orders', post(orderBody()));
    expect(res.status).toBe(422);
    expect(((await res.json()) as any).error.code).toBe('cart_empty');
  });

  it('rechaza stock insuficiente sin crear pedido ni descontar stock', async () => {
    const { app, carts, products, repo } = setup();
    carts.set('user-1', [{ productId: 'microlote-geisha', qty: 3 }]);
    const res = await app.request('/api/orders', post(orderBody()));
    expect(res.status).toBe(409);
    expect(((await res.json()) as any).error.code).toBe('insufficient_stock');
    expect(products.get('microlote-geisha')!.stock).toBe(2);
    expect(repo.orders.size).toBe(0);
  });

  it('es idempotente con la misma clave', async () => {
    const { app, carts, repo } = setup();
    carts.set('user-1', [{ productId: 'casa-blend', qty: 1 }]);
    const first = await app.request('/api/orders', post(orderBody('idem-abc-123')));
    const second = await app.request('/api/orders', post(orderBody('idem-abc-123')));
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    const a = (await first.json()) as any;
    const b = (await second.json()) as any;
    expect(b.order.id).toBe(a.order.id);
    expect(repo.orders.size).toBe(1);
  });

  it('confirma el pago, vacía el carrito y es idempotente', async () => {
    const { app, carts, clearedCarts, repo, service } = setup();
    carts.set('user-1', [{ productId: 'casa-blend', qty: 1 }]);
    const created = (await (await app.request('/api/orders', post(orderBody()))).json()) as any;
    const orderId = created.order.id;
    const event: PaymentSucceededEvent = makeEvent<PaymentSucceededEvent>({
      type: 'payment.succeeded',
      orderId,
      paymentId: 'pay-1',
      amountCents: created.order.totalCents,
      currency: 'COP',
      customerName: 'Cliente Demo',
      customerEmail: 'cliente@ladera.coffee',
      methodBrand: 'visa',
      methodLast4: '4242',
    });
    await service.onPaymentSucceeded(event);
    await service.onPaymentSucceeded(event);
    const detail = (await (await app.request(`/api/orders/${orderId}`, { headers: customerHeaders })).json()) as any;
    expect(detail.order.status).toBe('paid');
    expect(detail.order.history.map((h: any) => h.status)).toEqual(['pending_payment', 'paid']);
    expect(clearedCarts).toEqual(['user-1']);
    expect(repo.processed.size).toBe(1);
  });

  it('rechaza el pago y devuelve el stock una sola vez', async () => {
    const { app, carts, products, service } = setup();
    carts.set('user-1', [{ productId: 'casa-blend', qty: 2 }]);
    const created = (await (await app.request('/api/orders', post(orderBody()))).json()) as any;
    expect(products.get('casa-blend')!.stock).toBe(8);
    const event: PaymentFailedEvent = makeEvent<PaymentFailedEvent>({
      type: 'payment.failed',
      orderId: created.order.id,
      paymentId: 'pay-2',
      amountCents: created.order.totalCents,
      currency: 'COP',
      customerName: 'Cliente Demo',
      customerEmail: 'cliente@ladera.coffee',
      reason: 'Tarjeta rechazada',
    });
    await service.onPaymentFailed(event);
    await service.onPaymentFailed(event);
    expect(products.get('casa-blend')!.stock).toBe(10);
    const detail = (await (await app.request(`/api/orders/${created.order.id}`, { headers: customerHeaders })).json()) as any;
    expect(detail.order.status).toBe('payment_failed');
  });

  it('aplica la máquina de estados y emite order.status_changed', async () => {
    const { app, carts, repo } = setup();
    carts.set('user-1', [{ productId: 'casa-blend', qty: 1 }]);
    const created = (await (await app.request('/api/orders', post(orderBody()))).json()) as any;
    const id = created.order.id;
    // pagar directamente por el repositorio para enfocar la prueba en el admin
    repo.orders.get(id)!.status = 'paid';
    const toProcessing = await app.request(`/api/admin/orders/${id}/status`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ status: 'processing' }),
    });
    expect(toProcessing.status).toBe(200);
    const toShipped = await app.request(`/api/admin/orders/${id}/status`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ status: 'shipped' }),
    });
    expect(toShipped.status).toBe(200);
    const invalid = await app.request(`/api/admin/orders/${id}/status`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ status: 'processing' }),
    });
    expect(invalid.status).toBe(409);
    expect(((await invalid.json()) as any).error.code).toBe('invalid_transition');
    expect(repo.outbox.filter((e) => e.type === 'order.status_changed')).toHaveLength(2);
  });

  it('cancela un pedido pagado y libera el stock', async () => {
    const { app, carts, products, repo } = setup();
    carts.set('user-1', [{ productId: 'casa-blend', qty: 2 }]);
    const created = (await (await app.request('/api/orders', post(orderBody()))).json()) as any;
    repo.orders.get(created.order.id)!.status = 'paid';
    const res = await app.request(`/api/admin/orders/${created.order.id}/status`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ status: 'cancelled' }),
    });
    expect(res.status).toBe(200);
    expect(products.get('casa-blend')!.stock).toBe(10);
  });

  it('protege consultas y endpoints de administración', async () => {
    const { app, carts } = setup();
    carts.set('user-1', [{ productId: 'casa-blend', qty: 1 }]);
    const created = (await (await app.request('/api/orders', post(orderBody()))).json()) as any;
    const list = await app.request('/api/orders', { headers: customerHeaders });
    expect(((await list.json()) as any).orders).toHaveLength(1);
    const other = await app.request(`/api/orders/${created.order.id}`, {
      headers: { ...customerHeaders, 'x-user-id': 'user-2' },
    });
    expect(other.status).toBe(404);
    const forbidden = await app.request(`/api/admin/orders/${created.order.id}/status`, {
      method: 'PATCH',
      headers: customerHeaders,
      body: JSON.stringify({ status: 'cancelled' }),
    });
    expect(forbidden.status).toBe(403);
    const anonymous = await app.request('/api/orders', { headers: { 'content-type': 'application/json' } });
    expect(anonymous.status).toBe(401);
    const adminList = await app.request('/api/admin/orders?status=pending_payment', { headers: adminHeaders });
    expect(((await adminList.json()) as any).orders).toHaveLength(1);
    expect((await app.request('/api/admin/orders?status=invalido', { headers: adminHeaders })).status).toBe(422);
  });
});
