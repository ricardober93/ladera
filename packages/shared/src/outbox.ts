import { publishEvent, type ConfirmChannel, type PublishableEvent } from './broker.js';
import type { Pool } from './db.js';
import type { Logger } from './logger.js';

export interface OutboxPublisherOptions {
  pool: Pool;
  channel: ConfirmChannel;
  logger: Logger;
  intervalMs?: number;
  batchSize?: number;
}

export interface OutboxPublisher {
  runOnce: () => Promise<number>;
  kick: () => void;
  start: () => void;
  stop: () => void;
}

/**
 * Publicador outbox: lee filas no publicadas con FOR UPDATE SKIP LOCKED, publica con confirmación
 * del broker y marca published_at en la misma transacción. Si la publicación falla se hace rollback
 * y los eventos se reintentan (entrega at-least-once; los consumidores son idempotentes).
 */
export function createOutboxPublisher(opts: OutboxPublisherOptions): OutboxPublisher {
  const { pool, channel, logger } = opts;
  const intervalMs = opts.intervalMs ?? 1000;
  const batchSize = opts.batchSize ?? 50;
  let timer: NodeJS.Timeout | null = null;
  let kickTimer: NodeJS.Timeout | null = null;
  let running = false;

  async function runOnce(): Promise<number> {
    if (running) return 0;
    running = true;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<{ event_id: string; payload: PublishableEvent }>(
        `SELECT event_id, payload FROM outbox
         WHERE published_at IS NULL
         ORDER BY created_at
         LIMIT $1
         FOR UPDATE SKIP LOCKED`,
        [batchSize],
      );
      for (const row of rows) {
        await publishEvent(channel, row.payload);
        await client.query('UPDATE outbox SET published_at = now() WHERE event_id = $1', [row.event_id]);
      }
      await client.query('COMMIT');
      if (rows.length > 0) logger.info({ count: rows.length }, 'Eventos publicados desde outbox');
      return rows.length;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // ignore
      }
      logger.error({ err }, 'Fallo al publicar outbox; se reintentará');
      return 0;
    } finally {
      client.release();
      running = false;
    }
  }

  function kick(): void {
    if (kickTimer) return;
    kickTimer = setTimeout(() => {
      kickTimer = null;
      void runOnce();
    }, 50);
  }

  function start(): void {
    if (timer) return;
    timer = setInterval(() => {
      void runOnce();
    }, intervalMs);
  }

  function stop(): void {
    if (timer) clearInterval(timer);
    if (kickTimer) clearTimeout(kickTimer);
    timer = null;
    kickTimer = null;
  }

  return { runOnce, kick, start, stop };
}

export interface OutboxEventInput {
  eventId: string;
  type: string;
  [key: string]: unknown;
}
