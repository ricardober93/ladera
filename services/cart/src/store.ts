import { Redis } from 'ioredis';

export const CART_TTL_SECONDS = 60 * 60 * 24 * 30;
export const USER_CART_TTL_SECONDS = 60 * 60 * 24 * 90;

export interface CartStore {
  getAll(key: string): Promise<Record<string, number>>;
  setQty(key: string, productId: string, qty: number): Promise<void>;
  remove(key: string, productId: string): Promise<void>;
  clear(key: string): Promise<void>;
  merge(sourceKey: string, targetKey: string): Promise<void>;
  expire(key: string, seconds: number): Promise<void>;
}

export function cartKeyForUser(userId: string): string {
  return `cart:user:${userId}`;
}

export function cartKeyForAnon(cartId: string): string {
  return `cart:anon:${cartId}`;
}

export class RedisCartStore implements CartStore {
  constructor(private readonly redis: Redis) {}

  async getAll(key: string): Promise<Record<string, number>> {
    const raw = await this.redis.hgetall(key);
    const out: Record<string, number> = {};
    for (const [productId, qty] of Object.entries(raw)) {
      const parsed = Number(qty);
      if (Number.isFinite(parsed) && parsed > 0) out[productId] = parsed;
    }
    return out;
  }

  async setQty(key: string, productId: string, qty: number): Promise<void> {
    await this.redis.hset(key, productId, String(qty));
  }

  async remove(key: string, productId: string): Promise<void> {
    await this.redis.hdel(key, productId);
  }

  async clear(key: string): Promise<void> {
    await this.redis.del(key);
  }

  async merge(sourceKey: string, targetKey: string): Promise<void> {
    const source = await this.getAll(sourceKey);
    const entries = Object.entries(source);
    if (entries.length > 0) {
      const pipeline = this.redis.pipeline();
      for (const [productId, qty] of entries) {
        pipeline.hincrby(targetKey, productId, qty);
      }
      pipeline.del(sourceKey);
      await pipeline.exec();
    } else {
      await this.redis.del(sourceKey);
    }
  }

  async expire(key: string, seconds: number): Promise<void> {
    await this.redis.expire(key, seconds);
  }
}
