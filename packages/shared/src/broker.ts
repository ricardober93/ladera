import amqplib from 'amqplib';
import type { Channel, ChannelModel, ConfirmChannel, ConsumeMessage } from 'amqplib';
import { DLQ, DLX, EXCHANGE } from './events.js';
import { sleep } from './http.js';
import type { Logger } from './logger.js';

export type { Channel, ChannelModel, ConfirmChannel, ConsumeMessage };

export async function connectBroker(
  url: string,
  logger: Logger,
  attempts = 30,
  delayMs = 2000,
): Promise<ChannelModel> {
  for (let i = 1; i <= attempts; i++) {
    try {
      const conn = await amqplib.connect(url);
      conn.on('error', (err: unknown) => logger.error({ err }, 'Error en la conexión al broker'));
      conn.on('close', () => logger.warn('Conexión al broker cerrada'));
      return conn;
    } catch (err) {
      logger.error({ err, attempt: i }, 'Broker no disponible todavía');
      if (i === attempts) throw err;
      await sleep(delayMs);
    }
  }
  throw new Error('No se pudo conectar al broker');
}

export async function setupTopology(channel: Channel): Promise<void> {
  await channel.assertExchange(EXCHANGE, 'topic', { durable: true });
  await channel.assertExchange(DLX, 'topic', { durable: true });
  await channel.assertQueue(DLQ, { durable: true });
  await channel.bindQueue(DLQ, DLX, '#');
}

export interface PublishableEvent {
  eventId: string;
  type: string;
  [key: string]: unknown;
}

export async function publishEvent(channel: ConfirmChannel, event: PublishableEvent): Promise<void> {
  const payload = Buffer.from(JSON.stringify(event));
  const ok = channel.publish(EXCHANGE, event.type, payload, {
    persistent: true,
    contentType: 'application/json',
    messageId: event.eventId,
    type: event.type,
  });
  if (!ok) {
    await new Promise<void>((resolve) => channel.once('drain', () => resolve()));
  }
  await channel.waitForConfirms();
}

export interface ConsumerOptions<T> {
  url: string;
  queue: string;
  routingKeys: string[];
  logger: Logger;
  handler: (event: T) => Promise<void>;
  parse: (raw: unknown) => T;
  maxRetries?: number;
  retryDelayMs?: number;
  prefetch?: number;
}

export interface ConsumerHandle {
  channel: Channel;
  close: () => Promise<void>;
}

export async function startConsumer<T>(opts: ConsumerOptions<T>): Promise<ConsumerHandle> {
  const { url, queue, routingKeys, logger, handler, parse } = opts;
  const maxRetries = opts.maxRetries ?? 3;
  const retryDelayMs = opts.retryDelayMs ?? 3000;

  const conn = await connectBroker(url, logger);
  const channel = await conn.createChannel();
  await setupTopology(channel);
  await channel.prefetch(opts.prefetch ?? 10);

  await channel.assertQueue(queue, {
    durable: true,
    deadLetterExchange: DLX,
    deadLetterRoutingKey: `dead.${queue}`,
  });
  for (const key of routingKeys) {
    await channel.bindQueue(queue, EXCHANGE, key);
  }

  const retryQueue = `${queue}.retry`;
  await channel.assertQueue(retryQueue, {
    durable: true,
    messageTtl: retryDelayMs,
    deadLetterExchange: '',
    deadLetterRoutingKey: queue,
  });

  await channel.consume(
    queue,
    (msg: ConsumeMessage | null) => {
      if (!msg) return;
      void (async () => {
        try {
          const raw = JSON.parse(msg.content.toString('utf8')) as unknown;
          const event = parse(raw);
          await handler(event);
          channel.ack(msg);
        } catch (err) {
          const headers = (msg.properties.headers ?? {}) as Record<string, unknown>;
          const retries = Number(headers['x-retry'] ?? 0);
          logger.error({ err, queue, retries, messageId: msg.properties.messageId }, 'Fallo al procesar mensaje');
          try {
            if (retries < maxRetries) {
              channel.publish('', retryQueue, msg.content, {
                persistent: true,
                contentType: 'application/json',
                messageId: msg.properties.messageId,
                type: msg.properties.type,
                headers: { ...headers, 'x-retry': retries + 1 },
              });
              channel.ack(msg);
            } else {
              logger.error({ queue, messageId: msg.properties.messageId }, 'Mensaje enviado a la cola de muertos');
              channel.nack(msg, false, false);
            }
          } catch (routeErr) {
            logger.error({ err: routeErr, queue }, 'No se pudo enrutar el mensaje fallido');
            channel.nack(msg, false, false);
          }
        }
      })();
    },
    { noAck: false },
  );

  return {
    channel,
    close: async () => {
      try {
        await channel.close();
      } catch {
        // ignore
      }
      try {
        await conn.close();
      } catch {
        // ignore
      }
    },
  };
}
