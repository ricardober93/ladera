import './tracing.js';
import { serve } from '@hono/node-server';
import { Redis } from 'ioredis';
import { createLogger, sleep } from '@ladera/shared';
import { createCartApp } from './app.js';
import { createHttpCatalogClient } from './catalogClient.js';
import { RedisCartStore } from './store.js';

const logger = createLogger('cart');
const port = Number(process.env.PORT ?? 3003);
const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
const catalogUrl = process.env.CATALOG_URL ?? 'http://localhost:3002';

async function connectRedis(): Promise<Redis> {
  for (let attempt = 1; attempt <= 30; attempt++) {
    const redis = new Redis(redisUrl, { maxRetriesPerRequest: 3, lazyConnect: true });
    try {
      await redis.connect();
      await redis.ping();
      redis.on('error', (err) => logger.error({ err }, 'Error de Redis'));
      return redis;
    } catch (err) {
      logger.error({ err, attempt }, 'Redis no disponible todavía');
      redis.disconnect();
      if (attempt === 30) throw err;
      await sleep(2000);
    }
  }
  throw new Error('No se pudo conectar a Redis');
}

async function main() {
  const redis = await connectRedis();
  const app = createCartApp({
    store: new RedisCartStore(redis),
    catalog: createHttpCatalogClient(catalogUrl),
  });
  serve({ fetch: app.fetch, port, hostname: '0.0.0.0' }, (info) => {
    logger.info({ port: info.port }, 'Servicio cart escuchando');
  });
}

main().catch((err) => {
  logger.error({ err }, 'No se pudo iniciar cart');
  process.exit(1);
});
