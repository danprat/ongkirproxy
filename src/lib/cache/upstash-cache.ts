import { Redis } from "@upstash/redis";
import { MemoryCache } from "./memory-cache";
import type { CacheClient, PipelineReadAndRateLimitResult } from "./types";

export class UpstashCache implements CacheClient {
  readonly backendName = "upstash" as const;
  private readonly redis: Redis;
  private readonly fallback = new MemoryCache(true);
  private readonly cooldownMs: number;
  private degradedUntilMs = 0;

  constructor(
    url: string,
    token: string,
    options?: { cooldownMs?: number; redisClient?: Redis }
  ) {
    this.redis = options?.redisClient ?? new Redis({ url, token });
    this.cooldownMs = options?.cooldownMs ?? 60_000;
  }

  isDegraded(): boolean {
    return Date.now() < this.degradedUntilMs;
  }

  private async withFailOpen<T>(
    primaryOp: () => Promise<T>,
    fallbackOp: () => Promise<T>
  ): Promise<T> {
    if (Date.now() < this.degradedUntilMs) {
      return fallbackOp();
    }
    try {
      return await primaryOp();
    } catch {
      this.degradedUntilMs = Date.now() + this.cooldownMs;
      return fallbackOp();
    }
  }

  async get<T>(key: string): Promise<T | null> {
    return this.withFailOpen(
      async () => {
        const val = await this.redis.get<T>(key);
        return val ?? null;
      },
      () => this.fallback.get<T>(key)
    );
  }

  async set<T>(key: string, value: T, ttlSec: number): Promise<void> {
    return this.withFailOpen(
      async () => {
        if (ttlSec > 0) {
          await this.redis.set(key, value, { ex: ttlSec });
        } else {
          await this.redis.set(key, value);
        }
      },
      () => this.fallback.set(key, value, ttlSec)
    );
  }

  async del(key: string): Promise<void> {
    return this.withFailOpen(
      async () => {
        await this.redis.del(key);
      },
      () => this.fallback.del(key)
    );
  }

  async incr(key: string): Promise<number> {
    return this.withFailOpen(
      () => this.redis.incr(key),
      () => this.fallback.incr(key)
    );
  }

  async incrWithTtl(key: string, ttlSec: number): Promise<number> {
    return this.withFailOpen(
      async () => {
        const count = await this.redis.incr(key);
        if (count === 1 && ttlSec > 0) {
          await this.redis.expire(key, ttlSec);
        }
        return count;
      },
      () => this.fallback.incrWithTtl(key, ttlSec)
    );
  }

  async ttl(key: string): Promise<number> {
    return this.withFailOpen(
      () => this.redis.ttl(key),
      () => this.fallback.ttl(key)
    );
  }

  async mget<T>(keys: string[]): Promise<Array<T | null>> {
    if (keys.length === 0) return [];
    return this.withFailOpen(
      async () => {
        const results = await this.redis.mget<Array<T | null>>(...keys);
        return results.map((item) => item ?? null);
      },
      () => this.fallback.mget<T>(keys)
    );
  }

  async pipelineIncrAndGet(
    rateKey: string,
    rateTtlSec: number,
    getKeys: string[]
  ): Promise<PipelineReadAndRateLimitResult> {
    return this.withFailOpen(
      async () => {
        const p = this.redis.pipeline();
        p.incr(rateKey);
        if (rateTtlSec > 0) {
          // NX avoids resetting expiry on every request inside the same minute window
          p.expire(rateKey, rateTtlSec, "NX");
        }
        for (const k of getKeys) {
          p.get(k);
        }
        const results = await p.exec<unknown[]>();
        const rateCount = Number(results[0] ?? 1);
        const offset = rateTtlSec > 0 ? 2 : 1;
        const values = getKeys.map((_, idx) => results[offset + idx] ?? null);
        return { rateCount, values };
      },
      () => this.fallback.pipelineIncrAndGet(rateKey, rateTtlSec, getKeys)
    );
  }

  async ping(): Promise<boolean> {
    if (Date.now() < this.degradedUntilMs) {
      return false;
    }
    try {
      const pong = await this.redis.ping();
      return pong === "PONG" || pong === "pong" || Boolean(pong);
    } catch {
      this.degradedUntilMs = Date.now() + this.cooldownMs;
      return false;
    }
  }
}
