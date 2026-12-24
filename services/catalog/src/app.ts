import { Hono } from 'hono';
import { z } from 'zod';
import {
  AppError,
  createMetrics,
  errorPayload,
  parseJsonBody,
  requestIdOf,
  type AppEnv,
} from '@ladera/shared';
import type { CatalogFilter, CatalogRepo } from './types.js';

export interface CatalogAppDeps {
  repo: CatalogRepo;
}

const batchSchema = z.object({
  ids: z.array(z.string().min(1)).max(100),
});

const reservationSchema = z.object({
  orderId: z.string().min(1),
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        qty: z.number().int().positive(),
      }),
    )
    .min(1),
});

const updateProductSchema = z.object({
  stock: z.number().int().min(0, 'El stock no puede ser negativo').optional(),
  priceCents: z.number().int().min(0, 'El precio no puede ser negativo').optional(),
  active: z.boolean().optional(),
});

export function createCatalogApp(deps: CatalogAppDeps) {
  const app = new Hono<AppEnv>();
  const metrics = createMetrics('catalog');

  app.use('*', async (c, next) => {
    const requestId = c.req.header('x-request-id') ?? crypto.randomUUID();
    c.set('requestId', requestId);
    c.header('x-request-id', requestId);
    await next();
  });
  app.use('*', metrics.middleware);

  app.onError((err, c) => {
    const { status, body } = errorPayload(err, requestIdOf(c));
    if (status >= 500) console.error(err);
    return c.json(body, status as 500);
  });

  app.get('/health', (c) => c.json({ status: 'ok', service: 'catalog' }));
  app.get('/metrics', metrics.handler);

  const requireAdmin = async (c: any, next: () => Promise<void>) => {
    const userId = c.req.header('x-user-id');
    const role = c.req.header('x-user-role');
    if (!userId) throw new AppError(401, 'unauthenticated', 'Inicia sesión para continuar');
    if (role !== 'admin') throw new AppError(403, 'forbidden', 'Se requiere rol de administrador');
    await next();
  };

  app.get('/api/products', async (c) => {
    const filter: CatalogFilter = {
      category: c.req.query('category') || undefined,
      q: c.req.query('q')?.trim() || undefined,
      roast: c.req.query('roast') || undefined,
      origin: c.req.query('origin') || undefined,
      featured: c.req.query('featured') === 'true' ? true : undefined,
    };
    const products = await deps.repo.listProducts(filter);
    return c.json({ products });
  });

  app.get('/api/products/:slug', async (c) => {
    const product = await deps.repo.getProductBySlug(c.req.param('slug'));
    if (!product) throw new AppError(404, 'product_not_found', 'Producto no encontrado');
    return c.json({ product });
  });

  app.get('/api/categories', async (c) => {
    const categories = await deps.repo.listCategories();
    return c.json({ categories });
  });

  app.post('/api/internal/products/batch', async (c) => {
    const { ids } = await parseJsonBody(c, batchSchema);
    const products = await deps.repo.getProductsByIds(ids);
    return c.json({
      products: products.map((p) => ({
        id: p.id,
        slug: p.slug,
        name: p.name,
        priceCents: p.priceCents,
        stock: p.stock,
        stockState: p.stockState,
        active: p.active,
        imageUrl: p.imageUrl,
      })),
    });
  });

  app.post('/api/internal/reservations', async (c) => {
    const input = await parseJsonBody(c, reservationSchema);
    const result = await deps.repo.reserve(input.orderId, input.items);
    if (!result.ok) {
      throw new AppError(409, 'insufficient_stock', 'No hay stock suficiente para completar el pedido', {
        productId: result.productId,
        available: result.available,
      });
    }
    return c.json({ ok: true });
  });

  app.post('/api/internal/reservations/:orderId/release', async (c) => {
    await deps.repo.release(c.req.param('orderId'));
    return c.json({ ok: true });
  });

  app.get('/api/admin/products', requireAdmin, async (c) => {
    const products = await deps.repo.listAllProducts();
    return c.json({ products });
  });

  app.patch('/api/admin/products/:id', requireAdmin, async (c) => {
    const patch = await parseJsonBody(c, updateProductSchema);
    const product = await deps.repo.updateProduct(c.req.param('id'), patch);
    if (!product) throw new AppError(404, 'product_not_found', 'Producto no encontrado');
    return c.json({ product });
  });

  return app;
}
