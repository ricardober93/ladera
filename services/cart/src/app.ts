import { Hono } from 'hono';
import { z } from 'zod';
import {
  AppError,
  CART_COOKIE,
  cartCookie,
  clearCookie,
  createMetrics,
  errorPayload,
  parseCookies,
  parseJsonBody,
  requestIdOf,
  type AppEnv,
} from '@ladera/shared';
import type { CatalogClient } from './catalogClient.js';
import { CART_TTL_SECONDS, USER_CART_TTL_SECONDS, cartKeyForAnon, cartKeyForUser, type CartStore } from './store.js';

export interface CartAppDeps {
  store: CartStore;
  catalog: CatalogClient;
  secureCookies?: boolean;
}

export interface CartLine {
  productId: string;
  slug: string;
  name: string;
  imageUrl: string;
  unitPriceCents: number;
  qty: number;
  lineTotalCents: number;
  stock: number;
  available: boolean;
  reason: 'agotado' | 'stock_insuficiente' | 'inactivo' | 'no_encontrado' | null;
}

export interface CartResponse {
  items: CartLine[];
  itemCount: number;
  subtotalCents: number;
  currency: 'COP';
  hasUnavailable: boolean;
}

const addItemSchema = z.object({
  productId: z.string().min(1),
  qty: z.number().int().min(1, 'La cantidad mínima es 1').max(99),
});

const updateItemSchema = z.object({
  qty: z.number().int().min(0, 'La cantidad no puede ser negativa').max(99),
});

interface CartContext {
  userId?: string;
  anonCartId?: string;
}

function cartContextFrom(c: any): CartContext {
  const userId = c.req.header('x-user-id') as string | undefined;
  const cookies = parseCookies(c.req.header('cookie'));
  return { userId, anonCartId: cookies[CART_COOKIE] };
}

function keyOf(ctx: CartContext): string | null {
  if (ctx.userId) return cartKeyForUser(ctx.userId);
  if (ctx.anonCartId) return cartKeyForAnon(ctx.anonCartId);
  return null;
}

export function createCartApp(deps: CartAppDeps) {
  const app = new Hono<AppEnv>();
  const metrics = createMetrics('cart');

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

  app.get('/health', (c) => c.json({ status: 'ok', service: 'cart' }));
  app.get('/metrics', metrics.handler);

  function setAnonCookie(c: any, cartId: string) {
    const secure = deps.secureCookies ?? c.req.header('x-forwarded-proto') === 'https';
    c.header('Set-Cookie', cartCookie(cartId, secure), { append: true });
  }

  function clearAnonCookie(c: any) {
    c.header('Set-Cookie', clearCookie(CART_COOKIE), { append: true });
  }

  async function hydrate(items: Record<string, number>): Promise<CartResponse> {
    const ids = Object.keys(items);
    if (ids.length === 0) {
      return { items: [], itemCount: 0, subtotalCents: 0, currency: 'COP', hasUnavailable: false };
    }
    const products = await deps.catalog.getProducts(ids);
    const byId = new Map(products.map((p) => [p.id, p]));
    const lines: CartLine[] = ids
      .map((productId) => {
        const qty = items[productId]!;
        const product = byId.get(productId);
        if (!product) {
          return {
            productId,
            slug: productId,
            name: 'Producto no disponible',
            imageUrl: '',
            unitPriceCents: 0,
            qty,
            lineTotalCents: 0,
            stock: 0,
            available: false,
            reason: 'no_encontrado' as const,
          };
        }
        let reason: CartLine['reason'] = null;
        if (!product.active) reason = 'inactivo';
        else if (product.stock <= 0) reason = 'agotado';
        else if (qty > product.stock) reason = 'stock_insuficiente';
        return {
          productId,
          slug: product.slug,
          name: product.name,
          imageUrl: product.imageUrl,
          unitPriceCents: product.priceCents,
          qty,
          lineTotalCents: product.priceCents * qty,
          stock: product.stock,
          available: reason === null,
          reason,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));

    const availableLines = lines.filter((line) => line.available);
    return {
      items: lines,
      itemCount: lines.reduce((sum, line) => sum + line.qty, 0),
      subtotalCents: availableLines.reduce((sum, line) => sum + line.lineTotalCents, 0),
      currency: 'COP',
      hasUnavailable: lines.some((line) => !line.available),
    };
  }

  async function readCart(ctx: CartContext): Promise<CartResponse> {
    const key = keyOf(ctx);
    if (!key) return hydrate({});
    return hydrate(await deps.store.getAll(key));
  }

  async function writeKey(ctx: CartContext, c: any): Promise<{ key: string; isAnon: boolean }> {
    if (ctx.userId) return { key: cartKeyForUser(ctx.userId), isAnon: false };
    let cartId = ctx.anonCartId;
    if (!cartId) {
      cartId = crypto.randomUUID();
      setAnonCookie(c, cartId);
    }
    return { key: cartKeyForAnon(cartId), isAnon: true };
  }

  async function requireProduct(productId: string, qty: number) {
    const [product] = await deps.catalog.getProducts([productId]);
    if (!product) throw new AppError(404, 'product_not_found', 'El producto no existe');
    if (!product.active) throw new AppError(409, 'product_inactive', 'El producto no está disponible');
    if (product.stock <= 0) throw new AppError(409, 'out_of_stock', 'El producto está agotado');
    if (qty > product.stock) {
      throw new AppError(409, 'insufficient_stock', `Solo quedan ${product.stock} unidades disponibles`, {
        available: product.stock,
      });
    }
    return product;
  }

  app.get('/api/cart', async (c) => {
    const ctx = cartContextFrom(c);
    return c.json(await readCart(ctx));
  });

  app.post('/api/cart/items', async (c) => {
    const input = await parseJsonBody(c, addItemSchema);
    const ctx = cartContextFrom(c);
    const { key, isAnon } = await writeKey(ctx, c);
    const current = (await deps.store.getAll(key))[input.productId] ?? 0;
    const nextQty = current + input.qty;
    await requireProduct(input.productId, nextQty);
    await deps.store.setQty(key, input.productId, nextQty);
    await deps.store.expire(key, isAnon ? CART_TTL_SECONDS : USER_CART_TTL_SECONDS);
    return c.json(await hydrate(await deps.store.getAll(key)), 201);
  });

  app.patch('/api/cart/items/:productId', async (c) => {
    const input = await parseJsonBody(c, updateItemSchema);
    const ctx = cartContextFrom(c);
    const key = keyOf(ctx);
    if (!key) return c.json(await hydrate({}));
    const productId = c.req.param('productId');
    if (input.qty === 0) {
      await deps.store.remove(key, productId);
    } else {
      await requireProduct(productId, input.qty);
      await deps.store.setQty(key, productId, input.qty);
      await deps.store.expire(key, ctx.userId ? USER_CART_TTL_SECONDS : CART_TTL_SECONDS);
    }
    return c.json(await hydrate(await deps.store.getAll(key)));
  });

  app.delete('/api/cart/items/:productId', async (c) => {
    const ctx = cartContextFrom(c);
    const key = keyOf(ctx);
    if (key) await deps.store.remove(key, c.req.param('productId'));
    return c.json(key ? await hydrate(await deps.store.getAll(key)) : await hydrate({}));
  });

  app.delete('/api/cart', async (c) => {
    const ctx = cartContextFrom(c);
    const key = keyOf(ctx);
    if (key) await deps.store.clear(key);
    return c.json(await hydrate({}));
  });

  app.post('/api/cart/merge', async (c) => {
    const ctx = cartContextFrom(c);
    if (!ctx.userId) throw new AppError(401, 'unauthenticated', 'Inicia sesión para fusionar tu carrito');
    const userKey = cartKeyForUser(ctx.userId);
    if (ctx.anonCartId) {
      const anonKey = cartKeyForAnon(ctx.anonCartId);
      await deps.store.merge(anonKey, userKey);
      await deps.store.expire(userKey, USER_CART_TTL_SECONDS);
      clearAnonCookie(c);
    }
    return c.json(await hydrate(await deps.store.getAll(userKey)));
  });

  app.get('/api/internal/carts/:userId', async (c) => {
    const items = await deps.store.getAll(cartKeyForUser(c.req.param('userId')));
    return c.json({
      items: Object.entries(items).map(([productId, qty]) => ({ productId, qty })),
    });
  });

  app.delete('/api/internal/carts/:userId', async (c) => {
    await deps.store.clear(cartKeyForUser(c.req.param('userId')));
    return c.json({ ok: true });
  });

  return app;
}
