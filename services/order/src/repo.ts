import {
  canTransition,
  makeEvent,
  type OrderCreatedEvent,
  type OrderStatus,
  type OrderStatusChangedEvent,
  type Pool,
} from '@ladera/shared';
import {
  DuplicateOrderError,
  type ApplyPaymentResult,
  type ChangeStatusResult,
  type OrderItemRecord,
  type OrderRecord,
  type OrderRepository,
  type OrderWithDetails,
  type StatusHistoryRecord,
} from './types.js';

interface OrderRow {
  id: string;
  user_id: string;
  status: OrderStatus;
  customer_name: string;
  customer_email: string;
  customer_phone: string | null;
  shipping_address: string;
  shipping_city: string;
  shipping_notes: string | null;
  subtotal_cents: number;
  shipping_cents: number;
  total_cents: number;
  currency: 'COP';
  idempotency_key: string;
  created_at: Date | string;
  updated_at: Date | string;
}

interface ItemRow {
  order_id: string;
  product_id: string;
  slug: string;
  name: string;
  qty: number;
  unit_price_cents: number;
  line_total_cents: number;
  image_url: string | null;
}

interface HistoryRow {
  order_id: string;
  status: OrderStatus;
  note: string | null;
  created_at: Date | string;
}

function mapOrder(row: OrderRow): OrderRecord {
  return {
    id: row.id,
    userId: row.user_id,
    status: row.status,
    customerName: row.customer_name,
    customerEmail: row.customer_email,
    customerPhone: row.customer_phone,
    shippingAddress: row.shipping_address,
    shippingCity: row.shipping_city,
    shippingNotes: row.shipping_notes,
    subtotalCents: row.subtotal_cents,
    shippingCents: row.shipping_cents,
    totalCents: row.total_cents,
    currency: row.currency,
    idempotencyKey: row.idempotency_key,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function mapItem(row: ItemRow): OrderItemRecord {
  return {
    productId: row.product_id,
    slug: row.slug,
    name: row.name,
    qty: row.qty,
    unitPriceCents: row.unit_price_cents,
    lineTotalCents: row.line_total_cents,
    imageUrl: row.image_url,
  };
}

function mapHistory(row: HistoryRow): StatusHistoryRecord {
  return {
    status: row.status,
    note: row.note,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export class PgOrderRepository implements OrderRepository {
  constructor(private readonly pool: Pool) {}

  private async hydrate(orders: OrderRow[]): Promise<OrderWithDetails[]> {
    if (orders.length === 0) return [];
    const ids = orders.map((o) => o.id);
    const [itemsRes, historyRes] = await Promise.all([
      this.pool.query<ItemRow>('SELECT * FROM order_items WHERE order_id = ANY($1::uuid[]) ORDER BY id ASC', [ids]),
      this.pool.query<HistoryRow>(
        'SELECT * FROM order_status_history WHERE order_id = ANY($1::uuid[]) ORDER BY created_at ASC, id ASC',
        [ids],
      ),
    ]);
    const itemsByOrder = new Map<string, OrderItemRecord[]>();
    for (const row of itemsRes.rows) {
      const list = itemsByOrder.get(row.order_id) ?? [];
      list.push(mapItem(row));
      itemsByOrder.set(row.order_id, list);
    }
    const historyByOrder = new Map<string, StatusHistoryRecord[]>();
    for (const row of historyRes.rows) {
      const list = historyByOrder.get(row.order_id) ?? [];
      list.push(mapHistory(row));
      historyByOrder.set(row.order_id, list);
    }
    return orders.map((row) => ({
      order: mapOrder(row),
      items: itemsByOrder.get(row.id) ?? [],
      history: historyByOrder.get(row.id) ?? [],
    }));
  }

  async findByIdempotencyKey(userId: string, key: string): Promise<OrderWithDetails | null> {
    const { rows } = await this.pool.query<OrderRow>(
      'SELECT * FROM orders WHERE user_id = $1 AND idempotency_key = $2',
      [userId, key],
    );
    if (!rows[0]) return null;
    return (await this.hydrate([rows[0]]))[0] ?? null;
  }

  async getById(id: string): Promise<OrderWithDetails | null> {
    const { rows } = await this.pool.query<OrderRow>('SELECT * FROM orders WHERE id = $1', [id]);
    if (!rows[0]) return null;
    return (await this.hydrate([rows[0]]))[0] ?? null;
  }

  async listByUser(userId: string): Promise<OrderWithDetails[]> {
    const { rows } = await this.pool.query<OrderRow>(
      'SELECT * FROM orders WHERE user_id = $1 ORDER BY created_at DESC',
      [userId],
    );
    return this.hydrate(rows);
  }

  async listAll(status?: OrderStatus): Promise<OrderWithDetails[]> {
    const { rows } = await this.pool.query<OrderRow>(
      `SELECT * FROM orders WHERE ($1::text IS NULL OR status = $1) ORDER BY created_at DESC`,
      [status ?? null],
    );
    return this.hydrate(rows);
  }

  async createOrder(input: {
    order: OrderRecord;
    items: OrderItemRecord[];
    note: string;
    event: OrderCreatedEvent;
  }): Promise<OrderWithDetails> {
    const { order, items, note, event } = input;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO orders
           (id, user_id, status, customer_name, customer_email, customer_phone,
            shipping_address, shipping_city, shipping_notes,
            subtotal_cents, shipping_cents, total_cents, currency, idempotency_key)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [
          order.id,
          order.userId,
          order.status,
          order.customerName,
          order.customerEmail,
          order.customerPhone,
          order.shippingAddress,
          order.shippingCity,
          order.shippingNotes,
          order.subtotalCents,
          order.shippingCents,
          order.totalCents,
          order.currency,
          order.idempotencyKey,
        ],
      );
      for (const item of items) {
        await client.query(
          `INSERT INTO order_items (order_id, product_id, slug, name, qty, unit_price_cents, line_total_cents, image_url)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [
            order.id,
            item.productId,
            item.slug,
            item.name,
            item.qty,
            item.unitPriceCents,
            item.lineTotalCents,
            item.imageUrl,
          ],
        );
      }
      await client.query(
        `INSERT INTO order_status_history (order_id, status, note) VALUES ($1, $2, $3)`,
        [order.id, order.status, note],
      );
      await client.query('INSERT INTO outbox (event_id, payload) VALUES ($1, $2)', [
        event.eventId,
        JSON.stringify(event),
      ]);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      if ((err as { code?: string }).code === '23505') throw new DuplicateOrderError();
      throw err;
    } finally {
      client.release();
    }
    const created = await this.getById(order.id);
    if (!created) throw new Error('Pedido recién creado no encontrado');
    return created;
  }

  async isEventProcessed(eventId: string): Promise<boolean> {
    const { rowCount } = await this.pool.query('SELECT 1 FROM processed_events WHERE event_id = $1', [eventId]);
    return (rowCount ?? 0) > 0;
  }

  async applyPaymentResult(input: {
    eventId: string;
    orderId: string;
    newStatus: 'paid' | 'payment_failed';
    note: string;
  }): Promise<ApplyPaymentResult> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const processed = await client.query(
        `INSERT INTO processed_events (event_id, consumer) VALUES ($1, 'order')
         ON CONFLICT (event_id) DO NOTHING RETURNING event_id`,
        [input.eventId],
      );
      if ((processed.rowCount ?? 0) === 0) {
        await client.query('COMMIT');
        return 'already_processed';
      }
      const orderRes = await client.query<OrderRow>('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [input.orderId]);
      const order = orderRes.rows[0];
      if (!order || order.status !== 'pending_payment') {
        await client.query('COMMIT');
        return 'ignored';
      }
      await client.query('UPDATE orders SET status = $2, updated_at = now() WHERE id = $1', [
        input.orderId,
        input.newStatus,
      ]);
      await client.query('INSERT INTO order_status_history (order_id, status, note) VALUES ($1, $2, $3)', [
        input.orderId,
        input.newStatus,
        input.note,
      ]);
      await client.query('COMMIT');
      return 'applied';
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async changeStatus(input: { orderId: string; to: OrderStatus; note: string }): Promise<ChangeStatusResult> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const orderRes = await client.query<OrderRow>('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [input.orderId]);
      const orderRow = orderRes.rows[0];
      if (!orderRow) {
        await client.query('ROLLBACK');
        return { ok: false, code: 'not_found' };
      }
      const from = orderRow.status;
      if (!canTransition(from, input.to) || input.to === 'paid' || input.to === 'payment_failed') {
        await client.query('ROLLBACK');
        return { ok: false, code: 'invalid_transition', current: from };
      }
      const itemsRes = await client.query<{ name: string; qty: number }>(
        'SELECT name, qty FROM order_items WHERE order_id = $1 ORDER BY id ASC',
        [input.orderId],
      );
      await client.query('UPDATE orders SET status = $2, updated_at = now() WHERE id = $1', [
        input.orderId,
        input.to,
      ]);
      await client.query('INSERT INTO order_status_history (order_id, status, note) VALUES ($1, $2, $3)', [
        input.orderId,
        input.to,
        input.note,
      ]);
      const order = mapOrder(orderRow);
      const event: OrderStatusChangedEvent = makeEvent<OrderStatusChangedEvent>({
        type: 'order.status_changed',
        orderId: order.id,
        customerName: order.customerName,
        customerEmail: order.customerEmail,
        previousStatus: from,
        newStatus: input.to,
        totalCents: order.totalCents,
        lines: itemsRes.rows,
      });
      await client.query('INSERT INTO outbox (event_id, payload) VALUES ($1, $2)', [
        event.eventId,
        JSON.stringify(event),
      ]);
      await client.query('COMMIT');
      return { ok: true };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }
}

export async function migrateOrderDb(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS orders (
      id uuid PRIMARY KEY,
      user_id uuid NOT NULL,
      status text NOT NULL,
      customer_name text NOT NULL,
      customer_email text NOT NULL,
      customer_phone text,
      shipping_address text NOT NULL,
      shipping_city text NOT NULL,
      shipping_notes text,
      subtotal_cents integer NOT NULL,
      shipping_cents integer NOT NULL,
      total_cents integer NOT NULL,
      currency text NOT NULL DEFAULT 'COP',
      idempotency_key text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (user_id, idempotency_key)
    );
    CREATE TABLE IF NOT EXISTS order_items (
      id serial PRIMARY KEY,
      order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      product_id text NOT NULL,
      slug text NOT NULL,
      name text NOT NULL,
      qty integer NOT NULL,
      unit_price_cents integer NOT NULL,
      line_total_cents integer NOT NULL,
      image_url text
    );
    CREATE TABLE IF NOT EXISTS order_status_history (
      id serial PRIMARY KEY,
      order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      status text NOT NULL,
      note text,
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
    CREATE INDEX IF NOT EXISTS order_items_order_id_idx ON order_items (order_id);
    CREATE INDEX IF NOT EXISTS order_history_order_id_idx ON order_status_history (order_id);
    CREATE INDEX IF NOT EXISTS outbox_unpublished_idx ON outbox (published_at) WHERE published_at IS NULL;
  `);
}
