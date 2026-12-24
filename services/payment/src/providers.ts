import type { CardOutcome } from '@ladera/shared';

export interface ChargeInput {
  token: string;
  amountCents: number;
  currency: 'COP';
  orderId: string;
  idempotencyKey: string;
  outcome: CardOutcome;
}

export interface ChargeResult {
  succeeded: boolean;
  providerRef: string;
  failureReason?: string;
}

export interface PaymentProvider {
  name: 'mock' | 'stripe';
  charge(input: ChargeInput): Promise<ChargeResult>;
}

export function createMockProvider(): PaymentProvider {
  return {
    name: 'mock',
    async charge(input: ChargeInput): Promise<ChargeResult> {
      if (input.outcome === 'declined') {
        return {
          succeeded: false,
          providerRef: `mock_${input.orderId}`,
          failureReason: 'Tarjeta rechazada por el emisor (tarjeta de prueba)',
        };
      }
      return { succeeded: true, providerRef: `mock_${input.orderId}` };
    },
  };
}

/**
 * Stripe en modo test usando PaymentIntents con payment methods de prueba.
 * No requiere webhook: el cobro se confirma en servidor con pm_card_visa o pm_card_visa_chargeDeclined.
 */
export function createStripeProvider(secretKey: string, fetchImpl: typeof fetch = fetch): PaymentProvider {
  return {
    name: 'stripe',
    async charge(input: ChargeInput): Promise<ChargeResult> {
      const form = new URLSearchParams();
      form.set('amount', String(input.amountCents));
      form.set('currency', 'cop');
      form.set('payment_method', input.outcome === 'declined' ? 'pm_card_visa_chargeDeclined' : 'pm_card_visa');
      form.set('confirm', 'true');
      form.set('description', `LADERA pedido ${input.orderId}`);
      form.set('metadata[order_id]', input.orderId);

      const res = await fetchImpl('https://api.stripe.com/v1/payment_intents', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secretKey}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          'Idempotency-Key': `ladera-${input.idempotencyKey}`,
        },
        body: form,
        signal: AbortSignal.timeout(10000),
      });
      const body = (await res.json().catch(() => ({}))) as {
        id?: string;
        status?: string;
        error?: { message?: string };
      };
      if (res.ok && body.status === 'succeeded') {
        return { succeeded: true, providerRef: body.id ?? `stripe_${input.orderId}` };
      }
      return {
        succeeded: false,
        providerRef: body.id ?? `stripe_${input.orderId}`,
        failureReason: body.error?.message ?? 'Pago rechazado por Stripe (modo test)',
      };
    },
  };
}

export function createProviderFromEnv(env: NodeJS.ProcessEnv = process.env): PaymentProvider {
  const stripeKey = env.STRIPE_SECRET_KEY?.trim();
  if (stripeKey) return createStripeProvider(stripeKey);
  return createMockProvider();
}
