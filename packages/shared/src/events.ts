import { z } from 'zod';
import { ORDER_STATUSES } from './orders.js';

export const EXCHANGE = 'ladera.events';
export const DLX = 'ladera.dlx';
export const DLQ = 'ladera.dlq';

export const ROUTING_KEYS = {
  orderCreated: 'order.created',
  paymentSucceeded: 'payment.succeeded',
  paymentFailed: 'payment.failed',
  orderStatusChanged: 'order.status_changed',
} as const;

export const QUEUES = {
  paymentOrderCreated: 'payment.order-created',
  orderPaymentEvents: 'order.payment-events',
  notifications: 'notifications.events',
} as const;

const baseFields = {
  eventId: z.string().min(1),
  occurredAt: z.string().min(1),
};

export const orderLineSchema = z.object({
  productId: z.string().min(1),
  slug: z.string().min(1),
  name: z.string().min(1),
  qty: z.number().int().positive(),
  unitPriceCents: z.number().int().nonnegative(),
  lineTotalCents: z.number().int().nonnegative(),
  imageUrl: z.string().optional(),
});

export const orderCreatedSchema = z.object({
  ...baseFields,
  type: z.literal('order.created'),
  orderId: z.string().min(1),
  userId: z.string().min(1),
  customerName: z.string().min(1),
  customerEmail: z.string().min(3),
  subtotalCents: z.number().int().nonnegative(),
  shippingCents: z.number().int().nonnegative(),
  amountCents: z.number().int().positive(),
  currency: z.literal('COP'),
  paymentMethodToken: z.string().min(1),
  idempotencyKey: z.string().min(1),
  lines: z.array(orderLineSchema).min(1),
});

export const paymentSucceededSchema = z.object({
  ...baseFields,
  type: z.literal('payment.succeeded'),
  orderId: z.string().min(1),
  paymentId: z.string().min(1),
  amountCents: z.number().int().positive(),
  currency: z.literal('COP'),
  customerName: z.string().min(1),
  customerEmail: z.string().min(3),
  methodBrand: z.string(),
  methodLast4: z.string(),
});

export const paymentFailedSchema = z.object({
  ...baseFields,
  type: z.literal('payment.failed'),
  orderId: z.string().min(1),
  paymentId: z.string().min(1),
  amountCents: z.number().int().positive(),
  currency: z.literal('COP'),
  customerName: z.string().min(1),
  customerEmail: z.string().min(3),
  reason: z.string().min(1),
});

export const statusLineSchema = z.object({
  name: z.string().min(1),
  qty: z.number().int().positive(),
});

export const orderStatusChangedSchema = z.object({
  ...baseFields,
  type: z.literal('order.status_changed'),
  orderId: z.string().min(1),
  customerName: z.string().min(1),
  customerEmail: z.string().min(3),
  previousStatus: z.enum(ORDER_STATUSES),
  newStatus: z.enum(ORDER_STATUSES),
  totalCents: z.number().int().nonnegative(),
  lines: z.array(statusLineSchema),
});

export const eventSchema = z.discriminatedUnion('type', [
  orderCreatedSchema,
  paymentSucceededSchema,
  paymentFailedSchema,
  orderStatusChangedSchema,
]);

export type OrderLine = z.infer<typeof orderLineSchema>;
export type OrderCreatedEvent = z.infer<typeof orderCreatedSchema>;
export type PaymentSucceededEvent = z.infer<typeof paymentSucceededSchema>;
export type PaymentFailedEvent = z.infer<typeof paymentFailedSchema>;
export type OrderStatusChangedEvent = z.infer<typeof orderStatusChangedSchema>;
export type DomainEvent = z.infer<typeof eventSchema>;

export function parseEvent(raw: unknown): DomainEvent {
  return eventSchema.parse(raw);
}

export function makeEvent<T extends DomainEvent>(event: Omit<T, 'eventId' | 'occurredAt'>): T {
  return {
    ...event,
    eventId: crypto.randomUUID(),
    occurredAt: new Date().toISOString(),
  } as T;
}
