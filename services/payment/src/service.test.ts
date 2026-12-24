import { describe, expect, it } from 'vitest';
import {
  cop,
  makeEvent,
  type CardOutcome,
  type Logger,
  type OrderCreatedEvent,
} from '@ladera/shared';
import { createPaymentApp } from './app.js';
import { createMockProvider, createProviderFromEnv, createStripeProvider } from './providers.js';
import { createPaymentService } from './service.js';
import type { PaymentMethodRecord, PaymentOutboxEvent, PaymentRecord, PaymentRepo } from './types.js';

class MemoryPaymentRepo implements PaymentRepo {
  methods = new Map<string, PaymentMethodRecord>();
  payments = new Map<string, PaymentRecord>();
  processed = new Set<string>();
  outbox: PaymentOutboxEvent[] = [];

  async createMethod(input: { token: string; userId: string; brand: string; last4: string; outcome: CardOutcome }) {
    const record: PaymentMethodRecord = { ...input, createdAt: new Date().toISOString() };
    this.methods.set(record.token, record);
    return record;
  }
  async getMethod(token: string) {
    return this.methods.get(token) ?? null;
  }
  async getPaymentByOrder(orderId: string) {
    for (const payment of this.payments.values()) if (payment.orderId === orderId) return payment;
    return null;
  }
  async isEventProcessed(eventId: string) {
    return this.processed.has(eventId);
  }
  async markEventProcessed(eventId: string) {
    this.processed.add(eventId);
  }
  async recordPayment(input: { processedEventId: string; payment: PaymentRecord; event: PaymentOutboxEvent }) {
    if (this.processed.has(input.processedEventId)) return 'already_processed' as const;
    this.processed.add(input.processedEventId);
    if (await this.getPaymentByOrder(input.payment.orderId)) return 'already_processed' as const;
    this.payments.set(input.payment.id, input.payment);
    this.outbox.push(input.event);
    return 'recorded' as const;
  }
}

const logger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
} as unknown as Logger;

function setup(provider = createMockProvider()) {
  const repo = new MemoryPaymentRepo();
  const kicks: number[] = [];
  const service = createPaymentService({ repo, provider, outbox: { kick: () => kicks.push(1) }, logger });
  const app = createPaymentApp({ repo, service });
  return { repo, service, app, kicks };
}

const headers = { 'content-type': 'application/json', 'x-user-id': 'user-1', 'x-user-role': 'customer' };

function orderEvent(token: string, overrides: Partial<OrderCreatedEvent> = {}): OrderCreatedEvent {
  return makeEvent<OrderCreatedEvent>({
    type: 'order.created',
    orderId: crypto.randomUUID(),
    userId: 'user-1',
    customerName: 'Cliente Demo',
    customerEmail: 'cliente@ladera.coffee',
    subtotalCents: cop(42_000),
    shippingCents: cop(12_000),
    amountCents: cop(54_000),
    currency: 'COP',
    paymentMethodToken: token,
    idempotencyKey: crypto.randomUUID(),
    lines: [
      {
        productId: 'finca-la-esperanza',
        slug: 'finca-la-esperanza',
        name: 'Finca La Esperanza',
        qty: 1,
        unitPriceCents: cop(42_000),
        lineTotalCents: cop(42_000),
      },
    ],
    ...overrides,
  });
}

describe('payment service', () => {
  it('tokeniza tarjeta aprobada y rechazada sin guardar el PAN', async () => {
    const { app, repo } = setup();
    const ok = await app.request('/api/payments/methods', {
      method: 'POST',
      headers,
      body: JSON.stringify({ cardNumber: '4242 4242 4242 4242' }),
    });
    expect(ok.status).toBe(201);
    const okBody = (await ok.json()) as any;
    expect(okBody.method).toMatchObject({ brand: 'visa', last4: '4242' });
    expect(JSON.stringify([...repo.methods.values()])).not.toContain('4242424242424242');

    const declined = await app.request('/api/payments/methods', {
      method: 'POST',
      headers,
      body: JSON.stringify({ cardNumber: '4000 0000 0000 0002' }),
    });
    expect(declined.status).toBe(201);
    const declinedToken = ((await declined.json()) as any).method.token;
    expect(repo.methods.get(declinedToken)!.outcome).toBe('declined');
  });

  it('rechaza tarjeta con Luhn inválido y exige sesión', async () => {
    const { app } = setup();
    const invalid = await app.request('/api/payments/methods', {
      method: 'POST',
      headers,
      body: JSON.stringify({ cardNumber: '4242 4242 4242 4241' }),
    });
    expect(invalid.status).toBe(422);
    expect(((await invalid.json()) as any).error.code).toBe('invalid_card');
    const anonymous = await app.request('/api/payments/methods', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cardNumber: '4242 4242 4242 4242' }),
    });
    expect(anonymous.status).toBe(401);
  });

  it('cobra un pedido aprobado y publica payment.succeeded', async () => {
    const { repo, service, kicks } = setup();
    const method = await repo.createMethod({ token: 'pm_ok', userId: 'user-1', brand: 'visa', last4: '4242', outcome: 'approved' });
    const event = orderEvent(method.token);
    await service.onOrderCreated(event);
    const payment = await repo.getPaymentByOrder(event.orderId);
    expect(payment?.status).toBe('succeeded');
    expect(payment?.provider).toBe('mock');
    expect(repo.outbox).toHaveLength(1);
    expect(repo.outbox[0]!.type).toBe('payment.succeeded');
    expect(JSON.stringify(repo.outbox[0])).not.toContain('pm_ok');
    expect(kicks.length).toBe(1);
  });

  it('rechaza un pedido con tarjeta de rechazo y publica payment.failed', async () => {
    const { repo, service } = setup();
    const method = await repo.createMethod({ token: 'pm_ko', userId: 'user-1', brand: 'visa', last4: '0002', outcome: 'declined' });
    const event = orderEvent(method.token);
    await service.onOrderCreated(event);
    const payment = await repo.getPaymentByOrder(event.orderId);
    expect(payment?.status).toBe('failed');
    expect(payment?.failureReason).toBeTruthy();
    expect(repo.outbox[0]!.type).toBe('payment.failed');
  });

  it('no cobra dos veces si el evento se redelivera', async () => {
    let charges = 0;
    const base = createMockProvider();
    const provider = { ...base, charge: async (input: any) => { charges++; return base.charge(input); } };
    const { repo, service } = setup(provider);
    const method = await repo.createMethod({ token: 'pm_ok', userId: 'user-1', brand: 'visa', last4: '4242', outcome: 'approved' });
    const event = orderEvent(method.token);
    await service.onOrderCreated(event);
    await service.onOrderCreated(event);
    expect(charges).toBe(1);
    expect(repo.outbox).toHaveLength(1);
  });

  it('marca fallido si el token de pago no existe', async () => {
    const { repo, service } = setup();
    const event = orderEvent('pm_inexistente');
    await service.onOrderCreated(event);
    const payment = await repo.getPaymentByOrder(event.orderId);
    expect(payment?.status).toBe('failed');
    expect(repo.outbox[0]!.type).toBe('payment.failed');
  });

  it('consulta el pago solo para su dueño o un administrador', async () => {
    const { app, repo, service } = setup();
    const method = await repo.createMethod({ token: 'pm_ok', userId: 'user-1', brand: 'visa', last4: '4242', outcome: 'approved' });
    const event = orderEvent(method.token);
    await service.onOrderCreated(event);
    const own = await app.request(`/api/payments/order/${event.orderId}`, { headers });
    expect(own.status).toBe(200);
    const body = (await own.json()) as any;
    expect(body.payment).toMatchObject({ status: 'succeeded', last4: '4242', amountCents: cop(54_000) });
    const other = await app.request(`/api/payments/order/${event.orderId}`, {
      headers: { ...headers, 'x-user-id': 'user-2' },
    });
    expect(other.status).toBe(404);
    const admin = await app.request(`/api/payments/order/${event.orderId}`, {
      headers: { ...headers, 'x-user-id': 'admin-1', 'x-user-role': 'admin' },
    });
    expect(admin.status).toBe(200);
    expect((await app.request('/api/payments/order/no-existe', { headers })).status).toBe(404);
  });

  it('elige proveedor mock por defecto y stripe si hay clave', () => {
    expect(createProviderFromEnv({} as NodeJS.ProcessEnv).name).toBe('mock');
    expect(createProviderFromEnv({ STRIPE_SECRET_KEY: 'sk_test_123' } as NodeJS.ProcessEnv).name).toBe('stripe');
  });

  it('Stripe provider llama PaymentIntents con idempotencia y mapea el resultado', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = (async (url: any, init: any) => {
      calls.push({ url: String(url), init });
      const body = JSON.parse(String(init.body).includes('pm_card_visa_chargeDeclined') ? '{"error":{"message":"declined"}}' : '{"id":"pi_123","status":"succeeded"}');
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    const stripe = createStripeProvider('sk_test_123', fetchImpl);
    const ok = await stripe.charge({ token: 'pm_x', amountCents: cop(50_000), currency: 'COP', orderId: 'order-1', idempotencyKey: 'order-1', outcome: 'approved' });
    expect(ok).toEqual({ succeeded: true, providerRef: 'pi_123' });
    expect(calls[0]!.url).toContain('/v1/payment_intents');
    expect((calls[0]!.init.headers as Record<string, string>)['Idempotency-Key']).toBe('ladera-order-1');
    const declined = await stripe.charge({ token: 'pm_x', amountCents: cop(50_000), currency: 'COP', orderId: 'order-2', idempotencyKey: 'order-2', outcome: 'declined' });
    expect(declined.succeeded).toBe(false);
  });
});
