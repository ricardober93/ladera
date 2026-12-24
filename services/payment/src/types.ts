import type { CardOutcome, PaymentFailedEvent, PaymentSucceededEvent } from '@ladera/shared';

export interface PaymentMethodRecord {
  token: string;
  userId: string;
  brand: string;
  last4: string;
  outcome: CardOutcome;
  createdAt: string;
}

export interface PaymentRecord {
  id: string;
  orderId: string;
  userId: string;
  amountCents: number;
  currency: 'COP';
  status: 'succeeded' | 'failed';
  provider: 'mock' | 'stripe';
  providerRef: string;
  failureReason: string | null;
  customerName: string;
  customerEmail: string;
  methodBrand: string;
  methodLast4: string;
  createdAt: string;
}

export type PaymentOutboxEvent = PaymentSucceededEvent | PaymentFailedEvent;

export interface PaymentRepo {
  createMethod(input: {
    token: string;
    userId: string;
    brand: string;
    last4: string;
    outcome: CardOutcome;
  }): Promise<PaymentMethodRecord>;
  getMethod(token: string): Promise<PaymentMethodRecord | null>;
  getPaymentByOrder(orderId: string): Promise<PaymentRecord | null>;
  isEventProcessed(eventId: string): Promise<boolean>;
  markEventProcessed(eventId: string): Promise<void>;
  recordPayment(input: {
    processedEventId: string;
    payment: PaymentRecord;
    event: PaymentOutboxEvent;
  }): Promise<'recorded' | 'already_processed'>;
}
