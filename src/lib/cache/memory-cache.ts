import type { CacheClient, PipelineReadAndRateLimitResult } from "./types";

interface CacheEntry {
  value: unknown;
  expiresAt: number | null;
}

const GLOBAL_CACHE_KEY = "__ongkirProxyMemoryCacheMap";

function getSharedStore(): Map<string, CacheEntry> {
  const g = globalThis as unknown as Record<string, Map<string, CacheEntry>>;
  if (!g[GLOBAL_CACHE_KEY]) {
    g[GLOBAL_CACHE_KEY] = new Map<string, CacheEntry>();
  }
  return g[GLOBAL_CACHE_KEY];
}

export class MemoryCache implements CacheClient {
  readonly backendName = "memory" as const;
  private readonly store: Map<string, CacheEntry>;

  constructor(isolated = false) {
    this.store = isolated ? new Map<string, CacheEntry>() : getSharedStore();
  }

  private readValid(key: string): CacheEntry | null {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== null && Date.now() >= entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    return entry;
  }

  async get<T>(key: string): Promise<T | null> {
    const entry = this.readValid(key);
    if (!entry) return null;
    return entry.value as T;
  }

  async set<T>(key: string, value: T, ttlSec: number): Promise<void> {
    const expiresAt = ttlSec > 0 ? Date.now() + ttlSec * 1000 : null;
    this.store.set(key, { value, expiresAt });
  }

  async del(key: string): Promise<void> {
    this.store.delete(key);
  }

  async incr(key: string): Promise<number> {
    const existing = this.readValid(key);
    const current =
      existing && typeof existing.value === "number" ? existing.value : 0;
    const next = current + 1;
    this.store.set(key, {
      value: next,
      expiresAt: existing?.expiresAt ?? null,
    });
    return next;
  }

  async incrWithTtl(key: string, ttlSec: number): Promise<number> {
    const existing = this.readValid(key);
    const current =
      existing && typeof existing.value === "number" ? existing.value : 0;
    const next = current + 1;
    const expiresAt =
      existing?.expiresAt ?? (ttlSec > 0 ? Date.now() + ttlSec * 1000 : null);
    this.store.set(key, { value: next, expiresAt });
    return next;
  }

  async ttl(key: string): Promise<number> {
    const existing = this.readValid(key);
    if (!existing) return -2;
    if (existing.expiresAt === null) return -1;
    return Math.max(0, Math.ceil((existing.expiresAt - Date.now()) / 1000));
  }

  async mget<T>(keys: string[]): Promise<Array<T | null>> {
    return Promise.all(keys.map((k) => this.get<T>(k)));
  }

  async pipelineIncrAndGet(
    rateKey: string,
    rateTtlSec: number,
    getKeys: string[]
  ): Promise<PipelineReadAndRateLimitResult> {
    const rateCount = await this.incrWithTtl(rateKey, rateTtlSec);
    const values = await this.mget<unknown>(getKeys);
    return { rateCount, values };
  }

  async ping(): Promise<boolean> {
    return true;
  }

  clearAll(): void {
    this.store.clear();
  }
}
