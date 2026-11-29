import { Redis } from "@upstash/redis";
import type { CacheClient, PipelineReadAndRateLimitResult } from "./types";

export class UpstashCache implements CacheClient {
  readonly backendName = "upstash" as const;
  private readonly redis: Redis;

  constructor(url: string, token: string) {
    this.redis = new Redis({ url, token });
  }

  async get<T>(key: string): Promise<T | null> {
    const val = await this.redis.get<T>(key);
    return val ?? null;
  }

  async set<T>(key: string, value: T, ttlSec: number): Promise<void> {
    if (ttlSec > 0) {
      await this.redis.set(key, value, { ex: ttlSec });
    } else {
      await this.redis.set(key, value);
    }
  }

  async del(key: string): Promise<void> {
    await this.redis.del(key);
  }

  async incr(key: string): Promise<number> {
    return await this.redis.incr(key);
  }

  async incrWithTtl(key: string, ttlSec: number): Promise<number> {
    const count = await this.redis.incr(key);
    if (count === 1 && ttlSec > 0) {
      await this.redis.expire(key, ttlSec);
    }
    return count;
  }

  async ttl(key: string): Promise<number> {
    return await this.redis.ttl(key);
  }

  async mget<T>(keys: string[]): Promise<Array<T | null>> {
    if (keys.length === 0) return [];
    const results = await this.redis.mget<Array<T | null>>(...keys);
    return results.map((item) => item ?? null);
  }

  async pipelineIncrAndGet(
    rateKey: string,
    rateTtlSec: number,
    getKeys: string[]
  ): Promise<PipelineReadAndRateLimitResult> {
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
  }

  async ping(): Promise<boolean> {
    try {
      const pong = await this.redis.ping();
      return pong === "PONG" || pong === "pong" || Boolean(pong);
    } catch {
      return false;
    }
  }
}
