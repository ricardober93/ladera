import "./tracing.js";
import { serve } from "@hono/node-server";
import {
  createLogger,
  createPool,
  ensureDatabase,
  waitForDatabase,
} from "@ladera/shared";
import { createCatalogApp } from "./app.js";
import { PgCatalogRepo, migrateCatalogDb, seedCatalogDb } from "./repo.js";

const logger = createLogger("catalog");
const port = Number(process.env.PORT ?? 3002);
const databaseUrl =
  process.env.DATABASE_URL ??
  "postgres://ladera:ladera@localhost:5432/catalog_db";
const pool = createPool(databaseUrl);

async function main() {
  await ensureDatabase(databaseUrl, logger);
  await waitForDatabase(pool, logger);
  await migrateCatalogDb(pool);
  await seedCatalogDb(pool, logger);
  const app = createCatalogApp({ repo: new PgCatalogRepo(pool) });
  serve({ fetch: app.fetch, port, hostname: "0.0.0.0" }, (info) => {
    logger.info({ port: info.port }, "Servicio catalog escuchando");
  });
}

main().catch((err) => {
  logger.error({ err }, "No se pudo iniciar catalog");
  process.exit(1);
});
