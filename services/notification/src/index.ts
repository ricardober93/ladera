import "./tracing.js";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import {
  QUEUES,
  ROUTING_KEYS,
  createLogger,
  createMetrics,
  createPool,
  ensureDatabase,
  parseEvent,
  startConsumer,
  waitForDatabase,
  type DomainEvent,
} from "@ladera/shared";
import { createSmtpMailer } from "./mailer.js";
import { PgNotificationRepo, migrateNotificationDb } from "./repo.js";
import { createNotificationService } from "./service.js";

const logger = createLogger("notification");
const port = Number(process.env.PORT ?? 3006);
const databaseUrl =
  process.env.DATABASE_URL ??
  "postgres://ladera:ladera@localhost:5432/notification_db";
const pool = createPool(databaseUrl);
const brokerUrl =
  process.env.RABBITMQ_URL ?? "amqp://ladera:ladera@localhost:5672";
const appUrl = process.env.APP_URL ?? "http://localhost:4321";

async function main() {
  await ensureDatabase(databaseUrl, logger);
  await waitForDatabase(pool, logger);
  await migrateNotificationDb(pool);

  const mailer = createSmtpMailer({
    host: process.env.SMTP_HOST ?? "localhost",
    port: Number(process.env.SMTP_PORT ?? 1025),
    from: process.env.SMTP_FROM ?? "LADERA <hola@ladera.coffee>",
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  });

  const repo = new PgNotificationRepo(pool);
  const service = createNotificationService({ repo, mailer, appUrl, logger });

  await startConsumer<DomainEvent>({
    url: brokerUrl,
    queue: QUEUES.notifications,
    routingKeys: [
      ROUTING_KEYS.paymentSucceeded,
      ROUTING_KEYS.paymentFailed,
      ROUTING_KEYS.orderStatusChanged,
    ],
    logger,
    parse: parseEvent,
    handler: (event) => service.handleEvent(event),
  });
  logger.info(
    { queue: QUEUES.notifications },
    "Consumidor de notificaciones iniciado",
  );

  const app = new Hono();
  const metrics = createMetrics("notification");
  app.use("*", metrics.middleware);
  app.get("/health", (c) => c.json({ status: "ok", service: "notification" }));
  app.get("/metrics", metrics.handler);

  serve({ fetch: app.fetch, port, hostname: "0.0.0.0" }, (info) => {
    logger.info({ port: info.port }, "Servicio notification escuchando");
  });

  const shutdown = async () => {
    await pool.end().catch(() => undefined);
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

main().catch((err) => {
  logger.error({ err }, "No se pudo iniciar notification");
  process.exit(1);
});
