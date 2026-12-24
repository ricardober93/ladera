import type { CardOutcome, Pool } from '@ladera/shared';
import type { PaymentMethodRecord, PaymentOutboxEvent, PaymentRecord, PaymentRepo } from './types.js';

interface MethodRow {
  token: string;
  user_id: string;
  brand: string;
  last4: string;
  outcome: CardOutcome;
  created_at: Date | string;
}

interface PaymentRow {
  id: string;
  order_id: string;
  user_id: string;
  amount_cents: number;
  currency: 'COP';
  status: 'succeeded' | 'failed';
  provider: 'mock' | 'stripe';
  provider_ref: string;
  failure_reason: string | null;
  customer_name: string;
  customer_email: string;
  method_brand: string;
  method_last4: string;
  created_at: Date | string;
}

function mapMethod(row: MethodRow): PaymentMethodRecord {
  return {
    token: row.token,
    userId: row.user_id,
    brand: row.brand,
    last4: row.last4,
    outcome: row.outcome,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

function mapPayment(row: PaymentRow): PaymentRecord {
  return {
    id: row.id,
    orderId: row.order_id,
    userId: row.user_id,
    amountCents: row.amount_cents,
    currency: row.currency,
    status: row.status,
    provider: row.provider,
    providerRef: row.provider_ref,
    failureReason: row.failure_reason,
    customerName: row.customer_name,
    customerEmail: row.customer_email,
    methodBrand: row.method_brand,
    methodLast4: row.method_last4,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export class PgPaymentRepo implements PaymentRepo {
  constructor(private readonly pool: Pool) {}

  async createMethod(input: {
    token: string;
    userId: string;
    brand: string;
    last4: string;
    outcome: CardOutcome;
  }): Promise<PaymentMethodRecord> {
    const { rows } = await this.pool.query<MethodRow>(
      `INSERT INTO payment_methods (token, user_id, brand, last4, outcome)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [input.token, input.userId, input.brand, input.last4, input.outcome],
    );
    return mapMethod(rows[0]!);
  }

  async getMethod(token: string): Promise<PaymentMethodRecord | null> {
    const { rows } = await this.pool.query<MethodRow>('SELECT * FROM payment_methods WHERE token = $1', [token]);
    return rows[0] ? mapMethod(rows[0]) : null;
  }

  async getPaymentByOrder(orderId: string): Promise<PaymentRecord | null> {
    const { rows } = await this.pool.query<PaymentRow>('SELECT * FROM payments WHERE order_id = $1', [orderId]);
    return rows[0] ? mapPayment(rows[0]) : null;
  }

  async isEventProcessed(eventId: string): Promise<boolean> {
    const { rowCount } = await this.pool.query('SELECT 1 FROM processed_events WHERE event_id = $1', [eventId]);
    return (rowCount ?? 0) > 0;
  }

  async markEventProcessed(eventId: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO processed_events (event_id, consumer) VALUES ($1, 'payment')
       ON CONFLICT (event_id) DO NOTHING`,
      [eventId],
    );
  }

  async recordPayment(input: {
    processedEventId: string;
    payment: PaymentRecord;
    event: PaymentOutboxEvent;
  }): Promise<'recorded' | 'already_processed'> {
    const { payment, event, processedEventId } = input;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const processed = await client.query(
        `INSERT INTO processed_events (event_id, consumer) VALUES ($1, 'payment')
         ON CONFLICT (event_id) DO NOTHING RETURNING event_id`,
        [processedEventId],
      );
      if ((processed.rowCount ?? 0) === 0) {
        await client.query('COMMIT');
        return 'already_processed';
      }
      const inserted = await client.query(
        `INSERT INTO payments
           (id, order_id, user_id, amount_cents, currency, status, provider, provider_ref, failure_reason,
            customer_name, customer_email, method_brand, method_last4)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         ON CONFLICT (order_id) DO NOTHING
         RETURNING id`,
        [
          payment.id,
          payment.orderId,
          payment.userId,
          payment.amountCents,
          payment.currency,
          payment.status,
          payment.provider,
          payment.providerRef,
          payment.failureReason,
          payment.customerName,
          payment.customerEmail,
          payment.methodBrand,
          payment.methodLast4,
        ],
      );
      if ((inserted.rowCount ?? 0) === 0) {
        await client.query('COMMIT');
        return 'already_processed';
      }
      await client.query('INSERT INTO outbox (event_id, payload) VALUES ($1, $2)', [
        event.eventId,
        JSON.stringify(event),
      ]);
      await client.query('COMMIT');
      return 'recorded';
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }
}

export async function migratePaymentDb(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS payment_methods (
      token text PRIMARY KEY,
      user_id uuid NOT NULL,
      brand text NOT NULL,
      last4 text NOT NULL,
      outcome text NOT NULL CHECK (outcome IN ('approved', 'declined')),
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS payments (
      id uuid PRIMARY KEY,
      order_id uuid UNIQUE NOT NULL,
      user_id uuid NOT NULL,
      amount_cents integer NOT NULL,
      currency text NOT NULL DEFAULT 'COP',
      status text NOT NULL CHECK (status IN ('succeeded', 'failed')),
      provider text NOT NULL,
      provider_ref text NOT NULL,
      failure_reason text,
      customer_name text NOT NULL,
      customer_email text NOT NULL,
      method_brand text NOT NULL,
      method_last4 text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS processed_events (
      event_id uuid PRIMARY KEY,
      consumer text NOT NULL,
      processed_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS outbox (
      event_id uuid PRIMARY KEY,
      payload jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      published_at timestamptz
    );
    CREATE INDEX IF NOT EXISTS outbox_unpublished_idx ON outbox (published_at) WHERE published_at IS NULL;
  `);
}
