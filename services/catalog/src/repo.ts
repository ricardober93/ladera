import type { Pool } from '@ladera/shared';
import { CATEGORIES, PRODUCTS } from './seed.js';
import {
  stockState,
  type CatalogFilter,
  type CatalogRepo,
  type CategoryWithCount,
  type ProductRecord,
  type ProductView,
  type ReservationItem,
  type ReservationResult,
} from './types.js';

interface ProductRow {
  id: string;
  slug: string;
  name: string;
  category_id: string;
  category_slug: string;
  category_name: string;
  description: string;
  origin: string | null;
  process: string | null;
  altitude_m: number | null;
  roast: string | null;
  notes: string[] | string;
  price_cents: number;
  stock: number;
  image_url: string;
  featured: boolean;
  active: boolean;
  grind_options: string[] | string;
}

function asArray(value: string[] | string): string[] {
  if (Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? (parsed as string[]) : [];
  } catch {
    return [];
  }
}

function mapProduct(row: ProductRow): ProductView {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    categoryId: row.category_id,
    category: { slug: row.category_slug, name: row.category_name },
    description: row.description,
    origin: row.origin,
    process: row.process,
    altitudeM: row.altitude_m,
    roast: row.roast,
    notes: asArray(row.notes),
    priceCents: row.price_cents,
    stock: row.stock,
    stockState: stockState(row.stock),
    imageUrl: row.image_url,
    featured: row.featured,
    active: row.active,
    grindOptions: asArray(row.grind_options),
  };
}

const PRODUCT_SELECT = `
  SELECT p.*, c.slug AS category_slug, c.name AS category_name
  FROM products p
  JOIN categories c ON c.id = p.category_id
`;

export class PgCatalogRepo implements CatalogRepo {
  constructor(private readonly pool: Pool) {}

  async listCategories(): Promise<CategoryWithCount[]> {
    const { rows } = await this.pool.query(
      `SELECT c.id, c.slug, c.name, c.description, c.sort_order,
              COUNT(p.id) FILTER (WHERE p.active)::int AS product_count
       FROM categories c
       LEFT JOIN products p ON p.category_id = c.id
       GROUP BY c.id
       ORDER BY c.sort_order ASC`,
    );
    return rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      name: row.name,
      description: row.description,
      sortOrder: row.sort_order,
      productCount: row.product_count,
    }));
  }

  async listProducts(filter: CatalogFilter): Promise<ProductView[]> {
    const { rows } = await this.pool.query<ProductRow>(
      `${PRODUCT_SELECT}
       WHERE p.active = true
         AND ($1::text IS NULL OR p.category_id = $1)
         AND ($2::text IS NULL OR p.roast = $2)
         AND ($3::text IS NULL OR p.origin ILIKE '%' || $3 || '%')
         AND ($4::boolean IS NULL OR p.featured = $4)
         AND ($5::text IS NULL OR
              p.name ILIKE '%' || $5 || '%' OR
              p.description ILIKE '%' || $5 || '%' OR
              COALESCE(p.origin, '') ILIKE '%' || $5 || '%' OR
              EXISTS (SELECT 1 FROM jsonb_array_elements_text(p.notes) AS note WHERE note ILIKE '%' || $5 || '%'))
       ORDER BY p.featured DESC, p.name ASC`,
      [
        filter.category ?? null,
        filter.roast ?? null,
        filter.origin ?? null,
        filter.featured ?? null,
        filter.q ?? null,
      ],
    );
    return rows.map(mapProduct);
  }

  async listAllProducts(): Promise<ProductView[]> {
    const { rows } = await this.pool.query<ProductRow>(
      `${PRODUCT_SELECT} ORDER BY c.sort_order ASC, p.name ASC`,
    );
    return rows.map(mapProduct);
  }

  async getProductBySlug(slug: string): Promise<ProductView | null> {
    const { rows } = await this.pool.query<ProductRow>(
      `${PRODUCT_SELECT} WHERE p.slug = $1 AND p.active = true`,
      [slug],
    );
    return rows[0] ? mapProduct(rows[0]) : null;
  }

  async getProductsByIds(ids: string[]): Promise<ProductView[]> {
    if (ids.length === 0) return [];
    const { rows } = await this.pool.query<ProductRow>(
      `${PRODUCT_SELECT} WHERE p.id = ANY($1::text[])`,
      [ids],
    );
    return rows.map(mapProduct);
  }

  async reserve(orderId: string, items: ReservationItem[]): Promise<ReservationResult> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const existing = await client.query('SELECT status FROM reservations WHERE order_id = $1 FOR UPDATE', [orderId]);
      if (existing.rows[0]) {
        await client.query('COMMIT');
        return { ok: true };
      }

      const aggregated = new Map<string, number>();
      for (const item of items) {
        aggregated.set(item.productId, (aggregated.get(item.productId) ?? 0) + item.qty);
      }
      const ids = [...aggregated.keys()].sort();
      const snapshot: ReservationItem[] = [];

      for (const productId of ids) {
        const qty = aggregated.get(productId)!;
        const updated = await client.query(
          `UPDATE products SET stock = stock - $2
           WHERE id = $1 AND active = true AND stock >= $2
           RETURNING stock`,
          [productId, qty],
        );
        if (updated.rowCount === 0) {
          const current = await client.query<{ stock: number; active: boolean }>(
            'SELECT stock, active FROM products WHERE id = $1',
            [productId],
          );
          const available = current.rows[0]?.active ? current.rows[0].stock : 0;
          await client.query('ROLLBACK');
          return { ok: false, productId, available };
        }
        snapshot.push({ productId, qty });
      }

      await client.query(
        `INSERT INTO reservations (order_id, items, status) VALUES ($1, $2, 'active')`,
        [orderId, JSON.stringify(snapshot)],
      );
      await client.query('COMMIT');
      return { ok: true };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async release(orderId: string): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const reservation = await client.query<{ items: ReservationItem[]; status: string }>(
        'SELECT items, status FROM reservations WHERE order_id = $1 FOR UPDATE',
        [orderId],
      );
      const row = reservation.rows[0];
      if (!row || row.status === 'released') {
        await client.query('COMMIT');
        return;
      }
      const items = Array.isArray(row.items) ? row.items : [];
      for (const item of items) {
        await client.query('UPDATE products SET stock = stock + $2 WHERE id = $1', [item.productId, item.qty]);
      }
      await client.query("UPDATE reservations SET status = 'released', released_at = now() WHERE order_id = $1", [orderId]);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async updateProduct(
    id: string,
    patch: { stock?: number; priceCents?: number; active?: boolean },
  ): Promise<ProductView | null> {
    const current = await this.pool.query<ProductRow>(`${PRODUCT_SELECT} WHERE p.id = $1`, [id]);
    if (!current.rows[0]) return null;
    const row = current.rows[0];
    const next = {
      stock: patch.stock ?? row.stock,
      priceCents: patch.priceCents ?? row.price_cents,
      active: patch.active ?? row.active,
    };
    const updated = await this.pool.query<ProductRow>(
      `UPDATE products p
       SET stock = $2, price_cents = $3, active = $4
       FROM categories c
       WHERE p.id = $1 AND c.id = p.category_id
       RETURNING p.*, c.slug AS category_slug, c.name AS category_name`,
      [id, next.stock, next.priceCents, next.active],
    );
    return updated.rows[0] ? mapProduct(updated.rows[0]) : null;
  }
}

export async function migrateCatalogDb(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS categories (
      id text PRIMARY KEY,
      slug text UNIQUE NOT NULL,
      name text NOT NULL,
      description text NOT NULL,
      sort_order integer NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS products (
      id text PRIMARY KEY,
      slug text UNIQUE NOT NULL,
      name text NOT NULL,
      category_id text NOT NULL REFERENCES categories(id),
      description text NOT NULL,
      origin text,
      process text,
      altitude_m integer,
      roast text,
      notes jsonb NOT NULL DEFAULT '[]'::jsonb,
      price_cents integer NOT NULL CHECK (price_cents >= 0),
      stock integer NOT NULL DEFAULT 0 CHECK (stock >= 0),
      image_url text NOT NULL,
      featured boolean NOT NULL DEFAULT false,
      active boolean NOT NULL DEFAULT true,
      grind_options jsonb NOT NULL DEFAULT '[]'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS reservations (
      order_id uuid PRIMARY KEY,
      items jsonb NOT NULL,
      status text NOT NULL CHECK (status IN ('active', 'released')),
      created_at timestamptz NOT NULL DEFAULT now(),
      released_at timestamptz
    );
  `);
}

export async function seedCatalogDb(
  pool: Pool,
  logger: { info: (obj: unknown, msg?: string) => void },
): Promise<void> {
  for (const category of CATEGORIES) {
    await pool.query(
      `INSERT INTO categories (id, slug, name, description, sort_order)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (id) DO NOTHING`,
      [category.id, category.slug, category.name, category.description, category.sortOrder],
    );
  }
  for (const product of PRODUCTS) {
    await pool.query(
      `INSERT INTO products
         (id, slug, name, category_id, description, origin, process, altitude_m, roast, notes,
          price_cents, stock, image_url, featured, active, grind_options)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
       ON CONFLICT (id) DO NOTHING`,
      [
        product.id,
        product.slug,
        product.name,
        product.categoryId,
        product.description,
        product.origin,
        product.process,
        product.altitudeM,
        product.roast,
        JSON.stringify(product.notes),
        product.priceCents,
        product.stock,
        product.imageUrl,
        product.featured,
        product.active,
        JSON.stringify(product.grindOptions),
      ],
    );
  }
  logger.info({ products: PRODUCTS.length, categories: CATEGORIES.length }, 'Catálogo LADERA listo');
}
