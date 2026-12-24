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
import { createPaymentApp } from "./app.js";
import { createProviderFromEnv } from "./providers.js";
import { PgPaymentRepo, migratePaymentDb } from "./repo.js";
import { createPaymentService } from "./service.js";

const logger = createLogger("payment");
const port = Number(process.env.PORT ?? 3005);
const databaseUrl =
  process.env.DATABASE_URL ??
  "postgres://ladera:ladera@localhost:5432/payment_db";
const pool = createPool(databaseUrl);
const brokerUrl =
  process.env.RABBITMQ_URL ?? "amqp://ladera:ladera@localhost:5672";

async function main() {
  await ensureDatabase(databaseUrl, logger);
  await waitForDatabase(pool, logger);
  await migratePaymentDb(pool);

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

  const provider = createProviderFromEnv();
  logger.info({ provider: provider.name }, "Proveedor de pagos configurado");

  const repo = new PgPaymentRepo(pool);
  const service = createPaymentService({ repo, provider, outbox, logger });

  await startConsumer<DomainEvent>({
    url: brokerUrl,
    queue: QUEUES.paymentOrderCreated,
    routingKeys: [ROUTING_KEYS.orderCreated],
    logger,
    parse: parseEvent,
    handler: async (event) => {
      if (event.type === "order.created") await service.onOrderCreated(event);
    },
  });
  logger.info(
    { queue: QUEUES.paymentOrderCreated },
    "Consumidor de pedidos iniciado",
  );

  const app = createPaymentApp({ repo, service });
  serve({ fetch: app.fetch, port, hostname: "0.0.0.0" }, (info) => {
    logger.info({ port: info.port }, "Servicio payment escuchando");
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
  logger.error({ err }, "No se pudo iniciar payment");
  process.exit(1);
});
