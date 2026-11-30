import { getRuntimeConfig } from "../config";
import { MemoryCache } from "./memory-cache";
import { UpstashCache } from "./upstash-cache";
import type { CacheClient } from "./types";

const GLOBAL_CACHE_CLIENT_KEY = "__ongkirProxyCacheClient";

export function getCacheClient(): CacheClient {
  const g = globalThis as unknown as Record<string, CacheClient | undefined>;
  if (g[GLOBAL_CACHE_CLIENT_KEY]) {
    return g[GLOBAL_CACHE_CLIENT_KEY]!;
  }

  const cfg = getRuntimeConfig();
  let client: CacheClient;
  if (cfg.cacheBackend === "upstash" && cfg.upstashUrl && cfg.upstashToken) {
    client = new UpstashCache(cfg.upstashUrl, cfg.upstashToken);
  } else {
    client = new MemoryCache(false);
  }

  g[GLOBAL_CACHE_CLIENT_KEY] = client;
  return client;
}

export type { CacheClient, PipelineReadAndRateLimitResult } from "./types";
export { cacheKeys, normalizeWeightBucket } from "./keys";
export { MemoryCache } from "./memory-cache";
export { UpstashCache } from "./upstash-cache";
export {
  getCachedLocationData,
  clearWarmLocationCache,
} from "./location-cache";
