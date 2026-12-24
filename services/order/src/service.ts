import {
  AppError,
  adminTransitions,
  canTransition,
  makeEvent,
  orderTotals,
  type Logger,
  type OrderCreatedEvent,
  type OrderStatus,
  type PaymentFailedEvent,
  type PaymentSucceededEvent,
} from '@ladera/shared';
import type { CartClient, CatalogClient } from './clients.js';
import {
  DuplicateOrderError,
  type OrderItemRecord,
  type OrderRecord,
  type OrderRepository,
  type OrderWithDetails,
} from './types.js';

export interface CreateOrderInput {
  userId: string;
  contact: { name: string; email: string; phone?: string | null };
  shipping: { address: string; city: string; notes?: string | null };
  paymentMethodToken: string;
  idempotencyKey: string;
}

export interface OrderServiceDeps {
  repo: OrderRepository;
  cart: CartClient;
  catalog: CatalogClient;
  outbox: { kick: () => void };
  logger: Logger;
}

export function createOrderService(deps: OrderServiceDeps) {
  async function createOrder(input: CreateOrderInput): Promise<{ order: OrderWithDetails; created: boolean }> {
    const existing = await deps.repo.findByIdempotencyKey(input.userId, input.idempotencyKey);
    if (existing) return { order: existing, created: false };

    const cartItems = await deps.cart.getItems(input.userId);
    if (cartItems.length === 0) {
      throw new AppError(422, 'cart_empty', 'Tu carrito está vacío');
    }

    const products = await deps.catalog.getProducts(cartItems.map((item) => item.productId));
    const byId = new Map(products.map((product) => [product.id, product]));
    const items: OrderItemRecord[] = [];

    for (const cartItem of cartItems) {
      const product = byId.get(cartItem.productId);
      if (!product || !product.active) {
        throw new AppError(409, 'insufficient_stock', 'Uno de los productos de tu carrito ya no está disponible', {
          productId: cartItem.productId,
          available: 0,
        });
      }
      if (product.stock < cartItem.qty) {
        throw new AppError(409, 'insufficient_stock', `Solo quedan ${product.stock} unidades de ${product.name}`, {
          productId: product.id,
          available: product.stock,
        });
      }
      items.push({
        productId: product.id,
        slug: product.slug,
        name: product.name,
        qty: cartItem.qty,
        unitPriceCents: product.priceCents,
        lineTotalCents: product.priceCents * cartItem.qty,
        imageUrl: product.imageUrl,
      });
    }

    const subtotalCents = items.reduce((sum, item) => sum + item.lineTotalCents, 0);
    const totals = orderTotals(subtotalCents);
    const orderId = crypto.randomUUID();
    const now = new Date().toISOString();

    const order: OrderRecord = {
      id: orderId,
      userId: input.userId,
      status: 'pending_payment',
      customerName: input.contact.name,
      customerEmail: input.contact.email,
      customerPhone: input.contact.phone ?? null,
      shippingAddress: input.shipping.address,
      shippingCity: input.shipping.city,
      shippingNotes: input.shipping.notes ?? null,
      subtotalCents,
      shippingCents: totals.shippingCents,
      totalCents: totals.totalCents,
      currency: 'COP',
      idempotencyKey: input.idempotencyKey,
      createdAt: now,
      updatedAt: now,
    };

    await deps.catalog.reserve(
      orderId,
      items.map((item) => ({ productId: item.productId, qty: item.qty })),
    );

    const event = makeEvent<OrderCreatedEvent>({
      type: 'order.created',
      orderId,
      userId: input.userId,
      customerName: order.customerName,
      customerEmail: order.customerEmail,
      subtotalCents,
      shippingCents: totals.shippingCents,
      amountCents: totals.totalCents,
      currency: 'COP',
      paymentMethodToken: input.paymentMethodToken,
      idempotencyKey: input.idempotencyKey,
      lines: items.map((item) => ({
        productId: item.productId,
        slug: item.slug,
        name: item.name,
        qty: item.qty,
        unitPriceCents: item.unitPriceCents,
        lineTotalCents: item.lineTotalCents,
        imageUrl: item.imageUrl ?? undefined,
      })),
    });

    try {
      const created = await deps.repo.createOrder({ order, items, note: 'Pedido creado', event });
      deps.outbox.kick();
      return { order: created, created: true };
    } catch (err) {
      if (err instanceof DuplicateOrderError) {
        await deps.catalog
          .release(orderId)
          .catch((releaseErr) => deps.logger.error({ err: releaseErr, orderId }, 'No se pudo liberar reserva duplicada'));
        const concurrent = await deps.repo.findByIdempotencyKey(input.userId, input.idempotencyKey);
        if (concurrent) return { order: concurrent, created: false };
      } else {
        await deps.catalog
          .release(orderId)
          .catch((releaseErr) => deps.logger.error({ err: releaseErr, orderId }, 'No se pudo liberar reserva tras fallo'));
      }
      throw err;
    }
  }

  async function onPaymentSucceeded(event: PaymentSucceededEvent): Promise<void> {
    if (await deps.repo.isEventProcessed(event.eventId)) return;
    const details = await deps.repo.getById(event.orderId);
    if (!details) {
      deps.logger.warn({ orderId: event.orderId }, 'payment.succeeded para un pedido inexistente');
      return;
    }
    if (details.order.status === 'pending_payment') {
      // Si el carrito no responde, el mensaje se reintenta; vaciar es idempotente.
      await deps.cart.clear(details.order.userId);
    }
    const result = await deps.repo.applyPaymentResult({
      eventId: event.eventId,
      orderId: event.orderId,
      newStatus: 'paid',
      note: 'Pago confirmado',
    });
    deps.logger.info({ orderId: event.orderId, result }, 'Evento payment.succeeded procesado');
  }

  async function onPaymentFailed(event: PaymentFailedEvent): Promise<void> {
    if (await deps.repo.isEventProcessed(event.eventId)) return;
    const details = await deps.repo.getById(event.orderId);
    if (!details) {
      deps.logger.warn({ orderId: event.orderId }, 'payment.failed para un pedido inexistente');
      return;
    }
    if (details.order.status === 'pending_payment') {
      // Compensación: liberar la reserva de stock (idempotente). Si falla, se reintenta el mensaje.
      await deps.catalog.release(event.orderId);
    }
    const result = await deps.repo.applyPaymentResult({
      eventId: event.eventId,
      orderId: event.orderId,
      newStatus: 'payment_failed',
      note: `Pago rechazado: ${event.reason}`,
    });
    deps.logger.info({ orderId: event.orderId, result }, 'Evento payment.failed procesado');
  }

  async function changeStatus(orderId: string, to: OrderStatus, note: string): Promise<OrderWithDetails> {
    const current = await deps.repo.getById(orderId);
    if (!current) throw new AppError(404, 'order_not_found', 'Pedido no encontrado');
    if (!canTransition(current.order.status, to) || to === 'paid' || to === 'payment_failed') {
      throw new AppError(
        409,
        'invalid_transition',
        `No se puede pasar un pedido de ${current.order.status} a ${to}`,
        { from: current.order.status, to, allowed: adminTransitions(current.order.status) },
      );
    }
    if (to === 'cancelled') {
      await deps.catalog.release(orderId);
    }
    const result = await deps.repo.changeStatus({ orderId, to, note });
    if (!result.ok) {
      if (result.code === 'not_found') throw new AppError(404, 'order_not_found', 'Pedido no encontrado');
      throw new AppError(409, 'invalid_transition', 'Transición de estado inválida', {
        from: result.current,
        to,
      });
    }
    deps.outbox.kick();
    const updated = await deps.repo.getById(orderId);
    if (!updated) throw new AppError(404, 'order_not_found', 'Pedido no encontrado');
    return updated;
  }

  return { createOrder, onPaymentSucceeded, onPaymentFailed, changeStatus };
}

export type OrderService = ReturnType<typeof createOrderService>;
