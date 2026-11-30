import type { CacheClient } from "./types";

interface WarmEntry {
  value: unknown;
  expiresAt: number;
}

const DEFAULT_MEM_TTL_MS = 3_600_000; // 1 hour
const DEFAULT_L1_TTL_SEC = 86_400; // 24 hours
const EMPTY_L1_TTL_SEC = 600; // 10 min for empty results
const MAX_WARM_ENTRIES = 300;

const warmLocationMap = new Map<string, WarmEntry>();

function isWarmCacheEnabled(): boolean {
  return process.env.VITEST !== "true";
}

export function clearWarmLocationCache(): void {
  warmLocationMap.clear();
}

function setWarmEntry(key: string, value: unknown, ttlMs: number): void {
  if (!isWarmCacheEnabled() || ttlMs <= 0) return;
  if (warmLocationMap.has(key)) {
    warmLocationMap.delete(key);
  } else if (warmLocationMap.size >= MAX_WARM_ENTRIES) {
    const oldestKey = warmLocationMap.keys().next().value;
    if (oldestKey !== undefined) {
      warmLocationMap.delete(oldestKey);
    }
  }
  warmLocationMap.set(key, {
    value,
    expiresAt: Date.now() + ttlMs,
  });
}

function getWarmEntry<T>(key: string): T | null {
  if (!isWarmCacheEnabled()) return null;
  const entry = warmLocationMap.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    warmLocationMap.delete(key);
    return null;
  }
  return entry.value as T;
}

/**
 * Two-layer static location cache:
 * 1. Bounded process-local warm Map (1h, 0 Turso reads & 0 Upstash commands; skipped in Vitest)
 * 2. Upstash Redis / L1 CacheClient (24h, 0 Turso reads)
 */
export async function getCachedLocationData<T>(
  key: string,
  cache: CacheClient,
  loader: () => Promise<T>,
  options?: {
    memTtlMs?: number | (() => number);
    l1TtlSec?: number | (() => number);
    cacheEmpty?: boolean;
  }
): Promise<T> {
  const resolveNum = (
    v: number | (() => number) | undefined,
    fallback: number
  ) => (typeof v === "function" ? v() : v ?? fallback);
  const cacheEmpty = options?.cacheEmpty ?? true;

  const warm = getWarmEntry<T>(key);
  if (warm !== null) {
    return warm;
  }

  const l1 = await cache.get<T>(key);
  if (l1 !== null) {
    setWarmEntry(key, l1, resolveNum(options?.memTtlMs, DEFAULT_MEM_TTL_MS));
    return l1;
  }

  const loaded = await loader();
  const isEmptyArray = Array.isArray(loaded) && loaded.length === 0;
  const memTtlMs = resolveNum(options?.memTtlMs, DEFAULT_MEM_TTL_MS);
  const l1TtlSec = resolveNum(options?.l1TtlSec, DEFAULT_L1_TTL_SEC);

  if (!isEmptyArray || cacheEmpty) {
    const effectiveL1Ttl = isEmptyArray
      ? Math.min(l1TtlSec, EMPTY_L1_TTL_SEC)
      : l1TtlSec;
    const effectiveMemTtl = isEmptyArray
      ? Math.min(memTtlMs, EMPTY_L1_TTL_SEC * 1000)
      : memTtlMs;
    setWarmEntry(key, loaded, effectiveMemTtl);
    await cache.set(key, loaded, effectiveL1Ttl);
  }

  return loaded;
}
