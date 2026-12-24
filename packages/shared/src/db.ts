import pg from "pg";

const { Pool } = pg;

export type Pool = pg.Pool;
export type PoolClient = pg.PoolClient;

export function createPool(connectionString: string): pg.Pool {
  return new Pool({
    connectionString,
    max: Number(process.env.DB_POOL_MAX ?? 10),
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
  });
}

/**
 * Crea la base de datos del servicio si no existe, conectándose a la base `postgres`
 * de la misma instancia. Evita depender de scripts de inicialización montados.
 */
export async function ensureDatabase(
  databaseUrl: string,
  logger: {
    info: (obj: unknown, msg?: string) => void;
    error: (obj: unknown, msg?: string) => void;
  },
  attempts = 30,
  delayMs = 2000,
): Promise<void> {
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    return;
  }
  const dbName = decodeURIComponent(url.pathname.replace(/^\//, ""));
  if (!dbName || dbName === "postgres") return;
  if (!/^[a-zA-Z0-9_]+$/.test(dbName))
    throw new Error(`Nombre de base de datos inválido: ${dbName}`);

  const adminUrl = new URL(databaseUrl);
  adminUrl.pathname = "/postgres";

  for (let attempt = 1; attempt <= attempts; attempt++) {
    const client = new pg.Client({
      connectionString: adminUrl.toString(),
      connectionTimeoutMillis: 5000,
    });
    try {
      await client.connect();
      const existing = await client.query(
        "SELECT 1 FROM pg_database WHERE datname = $1",
        [dbName],
      );
      if ((existing.rowCount ?? 0) === 0) {
        await client.query(`CREATE DATABASE "${dbName}"`);
        logger.info({ database: dbName }, "Base de datos creada");
      }
      await client.end();
      return;
    } catch (err) {
      try {
        await client.end();
      } catch {
        // ignore
      }
      if ((err as { code?: string }).code === "42P04") return; // duplicate_database (carrera entre réplicas)
      logger.error(
        { err, attempt, database: dbName },
        "No se pudo asegurar la base de datos",
      );
      if (attempt === attempts) throw err;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

export async function waitForDatabase(
  pool: pg.Pool,
  logger: {
    info: (obj: unknown, msg?: string) => void;
    error: (obj: unknown, msg?: string) => void;
  },
  attempts = 30,
  delayMs = 2000,
): Promise<void> {
  for (let i = 1; i <= attempts; i++) {
    try {
      await pool.query("SELECT 1");
      return;
    } catch (err) {
      logger.error({ err, attempt: i }, "Base de datos no disponible todavía");
      if (i === attempts) throw err;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

export async function withTransaction<T>(
  pool: pg.Pool,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // rollback best-effort
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function closePool(pool: pg.Pool): Promise<void> {
  await pool.end().catch(() => undefined);
}
