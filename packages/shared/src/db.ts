import pg from 'pg';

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

export async function waitForDatabase(
  pool: pg.Pool,
  logger: { info: (obj: unknown, msg?: string) => void; error: (obj: unknown, msg?: string) => void },
  attempts = 30,
  delayMs = 2000,
): Promise<void> {
  for (let i = 1; i <= attempts; i++) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (err) {
      logger.error({ err, attempt: i }, 'Base de datos no disponible todavía');
      if (i === attempts) throw err;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

export async function withTransaction<T>(pool: pg.Pool, fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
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
