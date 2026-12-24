import {
  AppError,
  cardLast4,
  detectBrand,
  expectedOutcome,
  luhnCheck,
  makeEvent,
  normalizeCardNumber,
  type Logger,
  type OrderCreatedEvent,
  type PaymentFailedEvent,
  type PaymentSucceededEvent,
} from '@ladera/shared';
import type { PaymentProvider } from './providers.js';
import type { PaymentRecord, PaymentRepo } from './types.js';

export interface PaymentServiceDeps {
  repo: PaymentRepo;
  provider: PaymentProvider;
  outbox: { kick: () => void };
  logger: Logger;
}

export function createPaymentService(deps: PaymentServiceDeps) {
  async function tokenizeCard(input: { userId: string; cardNumber: string }) {
    const normalized = normalizeCardNumber(input.cardNumber);
    if (!luhnCheck(normalized)) {
      throw new AppError(422, 'invalid_card', 'Número de tarjeta inválido');
    }
    const token = `pm_${crypto.randomUUID().replace(/-/g, '')}`;
    const method = await deps.repo.createMethod({
      token,
      userId: input.userId,
      brand: detectBrand(normalized),
      last4: cardLast4(normalized),
      outcome: expectedOutcome(normalized),
    });
    return { token: method.token, brand: method.brand, last4: method.last4 };
  }

  async function onOrderCreated(event: OrderCreatedEvent): Promise<void> {
    if (await deps.repo.isEventProcessed(event.eventId)) return;

    const existing = await deps.repo.getPaymentByOrder(event.orderId);
    if (existing) {
      await deps.repo.markEventProcessed(event.eventId);
      return;
    }

    const method = await deps.repo.getMethod(event.paymentMethodToken);
    if (!method) {
      deps.logger.error({ orderId: event.orderId }, 'Token de pago no encontrado; se marca el pago como fallido');
      await recordResult(event, {
        status: 'failed',
        provider: deps.provider.name,
        providerRef: `missing_method_${event.orderId}`,
        failureReason: 'Método de pago no encontrado o expirado',
        methodBrand: 'desconocida',
        methodLast4: '0000',
      });
      return;
    }

    // Si el proveedor lanza un error de red, se propaga para que el broker reintente el mensaje.
    const result = await deps.provider.charge({
      token: method.token,
      amountCents: event.amountCents,
      currency: event.currency,
      orderId: event.orderId,
      idempotencyKey: event.orderId,
      outcome: method.outcome,
    });

    await recordResult(event, {
      status: result.succeeded ? 'succeeded' : 'failed',
      provider: deps.provider.name,
      providerRef: result.providerRef,
      failureReason: result.succeeded ? null : (result.failureReason ?? 'Pago rechazado'),
      methodBrand: method.brand,
      methodLast4: method.last4,
    });
  }

  async function recordResult(
    event: OrderCreatedEvent,
    result: {
      status: 'succeeded' | 'failed';
      provider: 'mock' | 'stripe';
      providerRef: string;
      failureReason: string | null;
      methodBrand: string;
      methodLast4: string;
    },
  ): Promise<void> {
    const paymentId = crypto.randomUUID();
    const payment: PaymentRecord = {
      id: paymentId,
      orderId: event.orderId,
      userId: event.userId,
      amountCents: event.amountCents,
      currency: event.currency,
      status: result.status,
      provider: result.provider,
      providerRef: result.providerRef,
      failureReason: result.failureReason,
      customerName: event.customerName,
      customerEmail: event.customerEmail,
      methodBrand: result.methodBrand,
      methodLast4: result.methodLast4,
      createdAt: new Date().toISOString(),
    };

    const outboxEvent =
      result.status === 'succeeded'
        ? makeEvent<PaymentSucceededEvent>({
            type: 'payment.succeeded',
            orderId: event.orderId,
            paymentId,
            amountCents: event.amountCents,
            currency: event.currency,
            customerName: event.customerName,
            customerEmail: event.customerEmail,
            methodBrand: result.methodBrand,
            methodLast4: result.methodLast4,
          })
        : makeEvent<PaymentFailedEvent>({
            type: 'payment.failed',
            orderId: event.orderId,
            paymentId,
            amountCents: event.amountCents,
            currency: event.currency,
            customerName: event.customerName,
            customerEmail: event.customerEmail,
            reason: result.failureReason ?? 'Pago rechazado',
          });

    const outcome = await deps.repo.recordPayment({
      processedEventId: event.eventId,
      payment,
      event: outboxEvent,
    });
    if (outcome === 'recorded') {
      deps.outbox.kick();
      deps.logger.info(
        { orderId: event.orderId, paymentId, status: result.status, provider: result.provider },
        'Pago registrado',
      );
    } else {
      deps.logger.info({ orderId: event.orderId }, 'Pago ya existente; evento ignorado');
    }
  }

  return { tokenizeCard, onOrderCreated };
}

export type PaymentService = ReturnType<typeof createPaymentService>;
