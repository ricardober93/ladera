import "./tracing.js";
import { serve } from "@hono/node-server";
import {
  createLogger,
  createPool,
  ensureDatabase,
  waitForDatabase,
} from "@ladera/shared";
import { createUserApp } from "./app.js";
import { hashPassword } from "./password.js";
import { PgUserRepo, migrateUserDb, seedUsers } from "./repo.js";

const logger = createLogger("user");
const port = Number(process.env.PORT ?? 3001);
const jwtSecret =
  process.env.JWT_SECRET ?? "dev-secret-cambia-esto-en-produccion";
const databaseUrl =
  process.env.DATABASE_URL ?? "postgres://ladera:ladera@localhost:5432/user_db";
const pool = createPool(databaseUrl);

async function main() {
  await ensureDatabase(databaseUrl, logger);
  await waitForDatabase(pool, logger);
  await migrateUserDb(pool);
  await seedUsers(pool, hashPassword, logger);
  const app = createUserApp({ repo: new PgUserRepo(pool), jwtSecret });
  serve({ fetch: app.fetch, port, hostname: "0.0.0.0" }, (info) => {
    logger.info({ port: info.port }, "Servicio user escuchando");
  });
}

main().catch((err) => {
  logger.error({ err }, "No se pudo iniciar user");
  process.exit(1);
});
