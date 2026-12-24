import type { Pool } from '@ladera/shared';
import type { NotificationRecord, NotificationRepo } from './types.js';

interface NotificationRow {
  id: string;
  event_id: string;
  type: string;
  order_id: string | null;
  recipient: string;
  subject: string;
  status: 'sent' | 'failed';
  error: string | null;
  created_at: Date | string;
  sent_at: Date | string | null;
}

function mapRow(row: NotificationRow): NotificationRecord {
  return {
    id: row.id,
    eventId: row.event_id,
    type: row.type,
    orderId: row.order_id,
    recipient: row.recipient,
    subject: row.subject,
    status: row.status,
    error: row.error,
    createdAt: new Date(row.created_at).toISOString(),
    sentAt: row.sent_at ? new Date(row.sent_at).toISOString() : null,
  };
}

export class PgNotificationRepo implements NotificationRepo {
  constructor(private readonly pool: Pool) {}

  async findByEvent(eventId: string, type: string): Promise<NotificationRecord | null> {
    const { rows } = await this.pool.query<NotificationRow>(
      'SELECT * FROM notifications WHERE event_id = $1 AND type = $2',
      [eventId, type],
    );
    return rows[0] ? mapRow(rows[0]) : null;
  }

  async upsert(record: NotificationRecord): Promise<NotificationRecord> {
    const { rows } = await this.pool.query<NotificationRow>(
      `INSERT INTO notifications (id, event_id, type, order_id, recipient, subject, status, error, sent_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (event_id, type) DO UPDATE
         SET status = EXCLUDED.status,
             error = EXCLUDED.error,
             sent_at = EXCLUDED.sent_at,
             subject = EXCLUDED.subject,
             recipient = EXCLUDED.recipient
       RETURNING *`,
      [
        record.id,
        record.eventId,
        record.type,
        record.orderId,
        record.recipient,
        record.subject,
        record.status,
        record.error,
        record.sentAt,
      ],
    );
    return mapRow(rows[0]!);
  }
}

export async function migrateNotificationDb(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS notifications (
      id uuid PRIMARY KEY,
      event_id uuid NOT NULL,
      type text NOT NULL,
      order_id uuid,
      recipient text NOT NULL,
      subject text NOT NULL,
      status text NOT NULL CHECK (status IN ('sent', 'failed')),
      error text,
      created_at timestamptz NOT NULL DEFAULT now(),
      sent_at timestamptz,
      UNIQUE (event_id, type)
    );
  `);
}
