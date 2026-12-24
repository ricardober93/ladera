import "./tracing.js";
import { serve } from "@hono/node-server";
import {
  QUEUES,
  ROUTING_KEYS,
  connectBroker,
  createLogger,
  createOutboxPublisher,
  createPool,
  ensureDatabase,
  parseEvent,
  setupTopology,
  startConsumer,
  waitForDatabase,
  type DomainEvent,
} from "@ladera/shared";
import { createOrderApp } from "./app.js";
import { createHttpCartClient, createHttpCatalogClient } from "./clients.js";
import { PgOrderRepository, migrateOrderDb } from "./repo.js";
import { createOrderService } from "./service.js";

const logger = createLogger("order");
const port = Number(process.env.PORT ?? 3004);
const databaseUrl =
  process.env.DATABASE_URL ??
  "postgres://ladera:ladera@localhost:5432/order_db";
const pool = createPool(databaseUrl);
const cartUrl = process.env.CART_URL ?? "http://localhost:3003";
const catalogUrl = process.env.CATALOG_URL ?? "http://localhost:3002";
const brokerUrl =
  process.env.RABBITMQ_URL ?? "amqp://ladera:ladera@localhost:5672";

async function main() {
  await ensureDatabase(databaseUrl, logger);
  await waitForDatabase(pool, logger);
  await migrateOrderDb(pool);

  const connection = await connectBroker(brokerUrl, logger);
  const channel = await connection.createConfirmChannel();
  await setupTopology(channel);

  const outbox = createOutboxPublisher({
    pool,
    channel,
    logger,
    intervalMs: 1000,
  });
  outbox.start();

  const repo = new PgOrderRepository(pool);
  const service = createOrderService({
    repo,
    cart: createHttpCartClient(cartUrl),
    catalog: createHttpCatalogClient(catalogUrl),
    outbox,
    logger,
  });

  await startConsumer<DomainEvent>({
    url: brokerUrl,
    queue: QUEUES.orderPaymentEvents,
    routingKeys: [ROUTING_KEYS.paymentSucceeded, ROUTING_KEYS.paymentFailed],
    logger,
    parse: parseEvent,
    handler: async (event) => {
      if (event.type === "payment.succeeded")
        await service.onPaymentSucceeded(event);
      else if (event.type === "payment.failed")
        await service.onPaymentFailed(event);
    },
  });
  logger.info(
    { queue: QUEUES.orderPaymentEvents },
    "Consumidor de eventos de pago iniciado",
  );

  const app = createOrderApp({ repo, service });
  serve({ fetch: app.fetch, port, hostname: "0.0.0.0" }, (info) => {
    logger.info({ port: info.port }, "Servicio order escuchando");
  });

  const shutdown = async () => {
    outbox.stop();
    await connection.close().catch(() => undefined);
    await pool.end().catch(() => undefined);
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

main().catch((err) => {
  logger.error({ err }, "No se pudo iniciar order");
  process.exit(1);
});
