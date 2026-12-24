import { describe, expect, it } from 'vitest';
import {
  ORDER_STATUSES,
  adminTransitions,
  canTransition,
  cardLast4,
  cartCookie,
  clearCookie,
  cop,
  detectBrand,
  expectedOutcome,
  formatCop,
  luhnCheck,
  makeEvent,
  orderTotals,
  parseCookies,
  parseEvent,
  shippingCentsFor,
  signSession,
  verifySession,
  type OrderCreatedEvent,
} from './index.js';

describe('dinero y envío', () => {
  it('convierte pesos a centavos y formatea en COP', () => {
    expect(cop(42_000)).toBe(4_200_000);
    expect(formatCop(cop(42_000))).toContain('42.000');
  });

  it('cobra envío bajo el umbral y lo hace gratis desde $120.000', () => {
    expect(shippingCentsFor(cop(80_000))).toBe(cop(12_000));
    expect(shippingCentsFor(cop(120_000))).toBe(0);
    expect(orderTotals(cop(80_000))).toEqual({
      subtotalCents: cop(80_000),
      shippingCents: cop(12_000),
      totalCents: cop(92_000),
    });
    expect(orderTotals(cop(150_000))).toEqual({
      subtotalCents: cop(150_000),
      shippingCents: 0,
      totalCents: cop(150_000),
    });
  });
});

describe('máquina de estados de pedidos', () => {
  it('permite el avance normal del pedido', () => {
    expect(canTransition('pending_payment', 'paid')).toBe(true);
    expect(canTransition('paid', 'processing')).toBe(true);
    expect(canTransition('processing', 'shipped')).toBe(true);
    expect(canTransition('shipped', 'delivered')).toBe(true);
  });

  it('rechaza saltos y transiciones desde estados terminales', () => {
    expect(canTransition('pending_payment', 'delivered')).toBe(false);
    expect(canTransition('delivered', 'cancelled')).toBe(false);
    expect(canTransition('payment_failed', 'paid')).toBe(false);
  });

  it('expone solo transiciones de administrador', () => {
    expect(adminTransitions('paid')).toEqual(['processing', 'cancelled']);
    expect(adminTransitions('pending_payment')).toEqual(['cancelled']);
    expect(adminTransitions('delivered')).toEqual([]);
    expect(ORDER_STATUSES).toContain('payment_failed');
  });
});

describe('tarjetas de prueba', () => {
  it('valida Luhn y detecta marca', () => {
    expect(luhnCheck('4242 4242 4242 4242')).toBe(true);
    expect(luhnCheck('4000 0000 0000 0002')).toBe(true);
    expect(luhnCheck('4242 4242 4242 4241')).toBe(false);
    expect(detectBrand('4242424242424242')).toBe('visa');
    expect(detectBrand('5555555555554444')).toBe('mastercard');
    expect(detectBrand('378282246310005')).toBe('amex');
    expect(cardLast4('4242 4242 4242 4242')).toBe('4242');
  });

  it('define el resultado esperado de las tarjetas demo', () => {
    expect(expectedOutcome('4242 4242 4242 4242')).toBe('approved');
    expect(expectedOutcome('4000 0000 0000 0002')).toBe('declined');
    expect(expectedOutcome('4000 0000 0000 9995')).toBe('declined');
  });
});

describe('eventos de dominio', () => {
  const orderEvent: OrderCreatedEvent = makeEvent<OrderCreatedEvent>({
    type: 'order.created',
    orderId: 'order-1',
    userId: 'user-1',
    customerName: 'Cliente Demo',
    customerEmail: 'cliente@ladera.coffee',
    subtotalCents: cop(42_000),
    shippingCents: cop(12_000),
    amountCents: cop(54_000),
    currency: 'COP',
    paymentMethodToken: 'pm_test',
    idempotencyKey: 'idem-1',
    lines: [
      {
        productId: 'casa-blend',
        slug: 'casa-blend',
        name: 'Casa Blend',
        qty: 1,
        unitPriceCents: cop(42_000),
        lineTotalCents: cop(42_000),
      },
    ],
  });

  it('genera eventId y occurredAt y valida el esquema', () => {
    expect(orderEvent.eventId).toBeTruthy();
    expect(orderEvent.occurredAt).toBeTruthy();
    expect(parseEvent(orderEvent).type).toBe('order.created');
  });

  it('rechaza eventos incompletos', () => {
    expect(() => parseEvent({ type: 'order.created', orderId: 'x' })).toThrow();
  });
});

describe('sesión y cookies', () => {
  it('firma y verifica un JWT de sesión', async () => {
    const user = { id: 'u1', email: 'cliente@ladera.coffee', name: 'Cliente', role: 'customer' as const };
    const token = await signSession(user, 'secreto-de-prueba');
    const verified = await verifySession(token, 'secreto-de-prueba');
    expect(verified).toEqual(user);
    expect(await verifySession(token, 'otro-secreto')).toBeNull();
  });

  it('serializa cookies httpOnly y parsea cabeceras', () => {
    expect(cartCookie('abc')).toContain('HttpOnly');
    expect(cartCookie('abc')).toContain('ladera_cart=abc');
    expect(clearCookie('ladera_cart')).toContain('Max-Age=0');
    expect(parseCookies('ladera_cart=abc; ladera_session=xyz')).toEqual({
      ladera_cart: 'abc',
      ladera_session: 'xyz',
    });
  });
});
